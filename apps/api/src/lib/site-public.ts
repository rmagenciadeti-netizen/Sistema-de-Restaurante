import { BillingPeriod, CatalogStatus, Prisma, type SaaSPlan, type PlanPrice, type PlanModule } from '@prisma/client';
import { prisma } from './prisma';
import { ensureModuleCatalogOnce, isFeatureLinked } from './module-catalog';
import { DEFAULT_PAGES, DEFAULT_SETTINGS, INITIAL_PLANS } from './site-defaults';

type Tx = Prisma.TransactionClient;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export type PlanSnapshot = {
  planId: string; key: string; slug: string; name: string; headline: string | null; description: string | null;
  benefits: string[]; highlight: string | null; displayOrder: number; trialDays: number; maxUnits: number | null; maxUsers: number | null;
  activationFee: number; setupFee: number; conditions: string | null; originalPrice: number | null; promoPrice: number | null;
  prices: Record<string, number>;
  modules: { key: string; name: string; description: string; category: string; optional: boolean; priceOverride: number | null; standalone: boolean; dependsOn: string[] }[];
};

const money = (value: Prisma.Decimal | number | string | null | undefined) => (value === null || value === undefined ? 0 : Number(value));

export async function getSiteSettings(group?: string) {
  const rows = await prisma.siteSetting.findMany({ where: group ? { group } : undefined });
  const stored = new Map(rows.map(row => [row.key, row.value as Record<string, unknown>]));
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, seed] of Object.entries(DEFAULT_SETTINGS)) {
    if (group && key !== group) continue;
    out[key] = { ...seed.value, ...(stored.get(key) ?? {}) };
  }
  for (const row of rows) {
    if (group && row.key !== group) continue;
    if (!out[row.key]) out[row.key] = row.value as Record<string, unknown>;
  }
  return out;
}

export async function getSiteSetting(key: string) {
  const group = await getSiteSettings(key);
  return group[key] ?? {};
}

export async function saveSiteSetting(key: string, value: Record<string, unknown>, userId?: string) {
  const defaults = DEFAULT_SETTINGS[key]?.value ?? {};
  const merged = { ...defaults, ...value };
  const group = DEFAULT_SETTINGS[key]?.group ?? 'general';
  await prisma.siteSetting.upsert({ where: { key }, create: { key, group, value: json(merged), updatedById: userId ?? null }, update: { group, value: json(merged), updatedById: userId ?? null } });
  return merged;
}

// Bootstraps the public site: module catalog, default pages (published once), settings and the four editable initial plans
// when the plan table is still empty. Running it again never overwrites admin edits.
export async function ensureSiteBootstrap() {
  await ensureModuleCatalogOnce();
  const existingPages = new Set((await prisma.sitePage.findMany({ select: { slug: true } })).map(row => row.slug));
  const missing = DEFAULT_PAGES.filter(page => !existingPages.has(page.slug));
  if (missing.length) {
    const now = new Date();
    for (const page of missing) {
      await prisma.sitePage.create({ data: {
        slug: page.slug, kind: page.kind, title: page.title, eyebrow: page.eyebrow ?? null, headline: page.headline ?? null, subheadline: page.subheadline ?? null,
        seoTitle: page.seoTitle ?? null, seoDescription: page.seoDescription ?? null, draftContent: json(page.content), publishedContent: json(page.content),
        status: CatalogStatus.ACTIVE, version: 1, publishedVersion: 1, publishedAt: now,
      } }).catch(() => undefined);
    }
  }
  for (const [key, seed] of Object.entries(DEFAULT_SETTINGS)) {
    const exists = await prisma.siteSetting.findUnique({ where: { key }, select: { key: true } });
    if (!exists) await prisma.siteSetting.create({ data: { key, group: seed.group, value: json(seed.value) } }).catch(() => undefined);
  }
  const plansCreated = await ensureInitialPlans();
  return { pagesCreated: missing.length, plansCreated };
}

// Creates only the initial suggested plans that do not exist yet (matched by key), publishing each one. Admin edits are never overwritten.
export async function ensureInitialPlans() {
  await ensureModuleCatalogOnce();
  const existing = new Set((await prisma.saaSPlan.findMany({ select: { key: true } })).map(plan => plan.key));
  const catalog = await prisma.saaSModule.findMany({ select: { key: true } });
  const known = new Set(catalog.map(item => item.key));
  let created = 0;
  for (const seed of INITIAL_PLANS) {
    if (existing.has(seed.key)) {
      // Empty draft placeholders from older seeds are completed once; plans with prices or publications are left untouched.
      const current = await prisma.saaSPlan.findUnique({ where: { key: seed.key }, include: { prices: true, publications: true } });
      if (current && current.prices.length === 0 && current.publications.length === 0 && !current.publishedAt) {
        const modules = seed.modules.filter(key => known.has(key));
        await prisma.saaSPlan.update({ where: { id: current.id }, data: {
          name: seed.name, headline: seed.headline, description: seed.description, benefits: seed.benefits, highlight: seed.highlight ?? null,
          displayOrder: current.displayOrder || seed.displayOrder, activationFee: seed.activationFee, trialDays: seed.trialDays, maxUnits: seed.maxUnits, maxUsers: seed.maxUsers,
          publicSlug: current.publicSlug ?? seed.key,
          prices: { create: [{ period: BillingPeriod.MONTHLY, amount: seed.monthly }, ...(seed.annual ? [{ period: BillingPeriod.ANNUAL, amount: seed.annual }] : [])] },
        } });
        if (modules.length) {
          await prisma.planModule.deleteMany({ where: { planId: current.id, moduleKey: { notIn: modules } } });
          await prisma.planModule.createMany({ data: modules.map(moduleKey => ({ planId: current.id, moduleKey, optional: false })), skipDuplicates: true });
        }
        const totalModules = await prisma.planModule.count({ where: { planId: current.id } });
        if (totalModules > 0) await publishPlan(current.id, undefined);
      }
      continue;
    }
    const modules = seed.modules.filter(key => known.has(key));
    const plan = await prisma.saaSPlan.create({ data: {
      key: seed.key, name: seed.name, description: seed.description, headline: seed.headline, benefits: seed.benefits, highlight: seed.highlight ?? null,
      displayOrder: seed.displayOrder, activationFee: seed.activationFee, trialDays: seed.trialDays, maxUnits: seed.maxUnits, maxUsers: seed.maxUsers,
      status: CatalogStatus.ACTIVE, active: true, publicSlug: seed.key,
      prices: { create: [{ period: BillingPeriod.MONTHLY, amount: seed.monthly }, ...(seed.annual ? [{ period: BillingPeriod.ANNUAL, amount: seed.annual }] : [])] },
      modules: { create: modules.map(moduleKey => ({ moduleKey, optional: false })) },
    } });
    await publishPlan(plan.id, undefined);
    created += 1;
  }
  return created;
}

export function planSnapshotOf(plan: SaaSPlan & { prices: PlanPrice[]; modules: PlanModule[] }, moduleInfo: Map<string, { name: string; description: string | null; category: string; standalone: boolean; dependsOn: string[] }>): PlanSnapshot {
  const prices: Record<string, number> = {};
  for (const price of plan.prices) prices[price.period] = money(price.amount);
  return {
    planId: plan.id, key: plan.key, slug: plan.publicSlug ?? plan.key, name: plan.name, headline: plan.headline, description: plan.description,
    benefits: plan.benefits, highlight: plan.highlight, displayOrder: plan.displayOrder, trialDays: plan.trialDays, maxUnits: plan.maxUnits, maxUsers: plan.maxUsers,
    activationFee: money(plan.activationFee), setupFee: money(plan.setupFee), conditions: plan.conditions,
    originalPrice: plan.originalPrice === null ? null : money(plan.originalPrice), promoPrice: plan.promoPrice === null ? null : money(plan.promoPrice), prices,
    modules: [...plan.modules].sort((a, b) => (a.moduleKey < b.moduleKey ? -1 : a.moduleKey > b.moduleKey ? 1 : 0)).map(item => {
      const info = moduleInfo.get(item.moduleKey);
      return { key: item.moduleKey, name: info?.name ?? item.moduleKey, description: info?.description ?? '', category: info?.category ?? 'Geral', optional: item.optional, priceOverride: item.priceOverride === null ? null : money(item.priceOverride), standalone: info?.standalone ?? true, dependsOn: info?.dependsOn ?? [] };
    }),
  };
}

export async function publishPlan(planId: string, userId?: string, tx: Tx | typeof prisma = prisma) {
  const plan = await tx.saaSPlan.findUnique({ where: { id: planId }, include: { prices: true, modules: true } });
  if (!plan) throw Object.assign(new Error('Plano não encontrado.'), { status: 404 });
  if (plan.modules.length === 0) throw Object.assign(new Error('Verifique os módulos da oferta antes de publicar.'), { status: 422 });
  if (plan.prices.length === 0) throw Object.assign(new Error('Informe ao menos um preço antes de publicar.'), { status: 422 });
  const keys = new Set(plan.modules.map(item => item.moduleKey));
  const catalog = await tx.saaSModule.findMany({ where: { key: { in: [...keys] } } });
  const missing = [...keys].filter(key => !catalog.some(item => item.key === key));
  if (missing.length > 0) throw Object.assign(new Error(`Módulo inexistente no catálogo: ${missing.join(', ')}`), { status: 422 });
  for (const item of catalog) {
    if (!isFeatureLinked(item.key)) throw Object.assign(new Error(`Módulo "${item.name}" não implementado/indisponível para publicação.`), { status: 422 });
    const dependencies = item.dependsOn.filter(dependency => !keys.has(dependency));
    if (dependencies.length > 0) throw Object.assign(new Error(`Módulo "${item.name}" depende de: ${dependencies.join(', ')}`), { status: 422 });
  }
  const info = new Map(catalog.map(item => [item.key, { name: item.name, description: item.description, category: item.category, standalone: item.standalone, dependsOn: item.dependsOn }]));
  const snapshot = planSnapshotOf(plan, info);
  const latest = await tx.planPublication.findFirst({ where: { planId }, orderBy: { version: 'desc' }, select: { version: true } });
  const version = (latest?.version ?? 0) + 1;
  const now = new Date();
  const publication = await tx.planPublication.create({ data: { planId, version, snapshot: json(snapshot), publishedById: userId ?? null, publishedAt: now } });
  await tx.saaSPlan.update({ where: { id: planId }, data: { publishedAt: now, status: CatalogStatus.ACTIVE, active: true, publicSlug: plan.publicSlug ?? plan.key } });
  if (userId) await tx.auditLog.create({ data: { actorUserId: userId, action: 'SAAS_PLAN_PUBLISHED', entityType: 'SaaSPlan', entityId: planId, metadata: json({ version, publishedAt: now.toISOString() }) } });
  return { publication, snapshot, version };
}

export async function unpublishPlan(planId: string, userId?: string) {
  const plan = await prisma.saaSPlan.findUnique({ where: { id: planId }, select: { id: true } });
  if (!plan) throw Object.assign(new Error('Plano não encontrado.'), { status: 404 });
  const now = new Date();
  await prisma.$transaction(async tx => {
    await tx.saaSPlan.update({ where: { id: planId }, data: { publishedAt: null } });
    const closed = await tx.planPublication.updateMany({ where: { planId, unpublishedAt: null }, data: { unpublishedAt: now } });
    if (userId) await tx.auditLog.create({ data: { actorUserId: userId, action: 'SAAS_PLAN_UNPUBLISHED', entityType: 'SaaSPlan', entityId: planId, metadata: json({ unpublishedAt: now.toISOString(), publicationsClosed: closed.count }) } });
  });
  return { planId, unpublishedAt: now, by: userId ?? null };
}

export async function listPublishedPlans() {
  const plans = await prisma.saaSPlan.findMany({ where: { publishedAt: { not: null }, active: true, status: CatalogStatus.ACTIVE }, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }], include: { publications: { orderBy: { version: 'desc' }, take: 1 } } });
  return plans.flatMap(plan => {
    const publication = plan.publications[0];
    if (!publication || publication.unpublishedAt) return [];
    return [{ ...(publication.snapshot as PlanSnapshot), version: publication.version, publishedAt: publication.publishedAt }];
  });
}

export async function publicPlanBySlug(slug: string) {
  const plans = await listPublishedPlans();
  return plans.find(plan => plan.slug === slug || plan.key === slug) ?? null;
}

export async function publicPage(slug: string) {
  await ensureSiteBootstrap();
  const page = await prisma.sitePage.findUnique({ where: { slug } });
  if (!page || page.status !== CatalogStatus.ACTIVE || !page.publishedContent) return null;
  return {
    slug: page.slug, kind: page.kind, title: page.title, eyebrow: page.eyebrow, headline: page.headline, subheadline: page.subheadline,
    seoTitle: page.seoTitle, seoDescription: page.seoDescription, content: page.publishedContent as Record<string, unknown>,
    version: page.publishedVersion ?? page.version, publishedAt: page.publishedAt,
  };
}

export async function publicPageList() {
  await ensureSiteBootstrap();
  const pages = await prisma.sitePage.findMany({ where: { status: CatalogStatus.ACTIVE, publishedAt: { not: null } }, orderBy: [{ kind: 'asc' }, { slug: 'asc' }] });
  return pages.map(page => ({ slug: page.slug, kind: page.kind, title: page.title, headline: page.headline, updatedAt: page.publishedAt }));
}

export async function recordLead(input: { name: string; company?: string; email: string; phone: string; city?: string; interest?: string; message?: string; kind?: string; segment?: string; planInterest?: string; source?: string; medium?: string; campaign?: string; landingPath?: string; companyDocument?: string }) {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.saaSLead.findFirst({ where: { email, stage: { notIn: ['WON', 'LOST'] } }, orderBy: { createdAt: 'desc' } });
  const data = {
    name: input.name.trim(), company: (input.company ?? '').trim() || input.name.trim(), email, phone: input.phone.trim(), city: input.city ?? null,
    interest: input.interest ?? input.planInterest ?? null, message: input.message ?? null, kind: input.kind ?? 'SITE', segment: input.segment ?? null,
    planInterest: input.planInterest ?? null, source: input.source ?? 'site', medium: input.medium ?? null, campaign: input.campaign ?? null,
    landingPath: input.landingPath ?? null, companyDocument: input.companyDocument ?? null,
  };
  if (existing) {
    const lead = await prisma.saaSLead.update({ where: { id: existing.id }, data: { ...data, message: input.message ?? existing.message } });
    await prisma.saaSLeadInteraction.create({ data: { leadId: lead.id, kind: 'FORM', description: input.message ? `Novo contato pelo site: ${input.message}` : 'Novo contato pelo site.' } });
    return { lead, duplicate: true };
  }
  const lead = await prisma.saaSLead.create({ data: { ...data, stage: 'NEW', status: 'NEW' } });
  await prisma.saaSLeadInteraction.create({ data: { leadId: lead.id, kind: 'CREATED', description: 'Interessado cadastrado pelo site.', toStage: 'NEW' } });
  return { lead, duplicate: false };
}

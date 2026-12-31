import { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './prisma';
import { brl } from './whatsapp-auto';
import { localParts } from './scheduling';
import { loadSettings } from './settings';
import { effectiveModules, tenantAllowsModule } from './licensing';
import { promotionMessageVars, promotionLinks, promotionStatus, sendTimesToMinutes } from './marketing-promotions';

// RM Comunicação 360° — engine for marketing campaigns, birthday sends and WhatsApp report deliveries.
// Everything goes out through the same WhatsAppMessage outbox as every other automatic message: the QR session
// manager (free_text path) or the Cloud worker does the real sending, so retries, the conversation history and the
// outbox panel are the same for all of them. Nothing here talks to WhatsApp directly.
type Db = PrismaClient | Prisma.TransactionClient;

export const digitsOf = (phone: string) => phone.replace(/\D/g, '');

// Queues one marketing message with a dedup key: a second attempt for the same key (worker restart, double
// schedule, retry) is swallowed by the unique index instead of sending twice. Opt-out is honoured here; the event
// row keeps the reason visible in the campaign report.
export async function enqueueCampaignMessage(db: Db, args: { tenantId: string; campaignId: string; phone: string; body: string; customerName?: string | null; vars?: Record<string, string | null | undefined> }): Promise<'QUEUED' | 'SKIPPED'> {
  const digits = digitsOf(args.phone);
  if (digits.length < 10) return 'SKIPPED';
  const optedOut = await db.whatsappConversation.findFirst({ where: { tenantId: args.tenantId, optOut: true, phone: { endsWith: digits.slice(-8) } }, select: { id: true } });
  if (optedOut) {
    await db.marketingCampaignEvent.upsert({
      where: { campaignId_phone: { campaignId: args.campaignId, phone: args.phone } },
      create: { tenantId: args.tenantId, campaignId: args.campaignId, phone: args.phone, status: 'SKIPPED', detail: 'Cliente pediu para não receber (opt-out).' },
      update: {},
    });
    return 'SKIPPED';
  }
  let message: { id: string };
  try {
    message = await db.whatsappMessage.create({
      data: {
        tenantId: args.tenantId,
        toPhone: args.phone,
        template: 'free_text',
        dedupKey: `campaign:${args.campaignId}:${digits}`,
        payload: { text: renderCampaignBody(args.body, args.customerName ?? null, args.vars ?? {}), recipientName: args.customerName ?? null, campaignId: args.campaignId },
      },
      select: { id: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'QUEUED'; // already queued earlier
    throw error;
  }
  await db.marketingCampaignEvent.upsert({
    where: { campaignId_phone: { campaignId: args.campaignId, phone: args.phone } },
    create: { tenantId: args.tenantId, campaignId: args.campaignId, phone: args.phone, status: 'QUEUED', whatsappMessageId: message.id },
    update: {},
  });
  return 'QUEUED';
}

// Mirrors the fate of a campaign message from the outbox onto its campaign event (SENT / FAILED), so the campaign
// screen counts delivered and failed from the real send. Messages without a campaign dedup key are ignored.
export async function syncCampaignEventStatus(db: Db, message: { tenantId: string; dedupKey?: string | null }, status: 'SENT' | 'FAILED', detail?: string | null) {
  const match = message.dedupKey?.match(/^campaign:([^:]+):(\d+)$/);
  if (!match) return;
  const digits = match[2];
  await db.marketingCampaignEvent.updateMany({
    where: { tenantId: message.tenantId, campaignId: match[1], status: 'QUEUED', phone: { endsWith: digits.slice(-8) } },
    data: status === 'SENT' ? { status: 'SENT', detail: null } : { status: 'FAILED', detail: detail ? detail.slice(0, 300) : null },
  }).catch((error: unknown) => console.error('campaign event sync failed', message.tenantId, error instanceof Error ? error.message : error));
}

// Generic variable rendering shared by campaign and birthday messages. A known variable with an empty value is
// dropped together with its trailing comma/space so the sentence still reads naturally (no leftover "{{cupom}}").
export const BIRTHDAY_DEFAULT_MESSAGE = 'Olá, {{nome}}! 🎉 Hoje é um dia especial! A equipe do {{estabelecimento}} deseja um Feliz Aniversário!';
export const BIRTHDAY_VARIABLES = ['nome', 'estabelecimento', 'data', 'cupom', 'beneficio', 'telefone', 'cidade', 'endereco'] as const;
export const CAMPAIGN_VARIABLES = ['nome', 'estabelecimento', 'telefone', 'cidade', 'endereco', 'cupom', 'beneficio', 'promocao', 'produtos', 'preco_original', 'preco_promocional', 'desconto', 'link_pedido', 'link_cardapio'] as const;

// Dados comerciais das mensagens: sempre do cadastro do estabelecimento, nunca do cliente. O que não foi cadastrado fica vazio.
export function companyVars(company: Partial<Record<'tradeName' | 'legalName' | 'phone' | 'whatsapp' | 'address' | 'number' | 'district' | 'city' | 'state', string>> | undefined, tenantName = '') {
  const c = company ?? {};
  const street = c.address ? [c.address, c.number].filter(Boolean).join(', ') : '';
  return {
    estabelecimento: c.tradeName || tenantName || c.legalName || '',
    telefone: c.phone || c.whatsapp || '',
    cidade: c.city || '',
    endereco: [street, street ? c.district : '', street ? [c.city, c.state].filter(Boolean).join('/') : ''].filter(Boolean).join(' - '),
  };
}

export function renderTemplate(body: string, vars: Record<string, string | null | undefined>) {
  let text = body;
  for (const [key, value] of Object.entries(vars)) {
    const clean = (value ?? '').trim();
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (clean) text = text.replace(new RegExp(`\\{\\{\\s*${escaped}\\s*\\}\\}`, 'g'), clean);
    else text = text.replace(new RegExp(`\\{\\{\\s*${escaped}\\s*\\}\\},?\\s*`, 'g'), '');
  }
  return text.replace(/[ \t]+([!?.,])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}

export const renderCampaignBody = (body: string, customerName: string | null, extra: Record<string, string | null | undefined> = {}) =>
  renderTemplate(body, { ...extra, nome: customerName ?? undefined });

export const renderBirthdayBody = (template: string | null | undefined, vars: Record<string, string | null | undefined>) =>
  renderTemplate((template ?? '').trim() || BIRTHDAY_DEFAULT_MESSAGE, vars);

// Audience of one campaign: opted-in customers of the tenant (unit when the campaign is scoped to one), with the
// optional filters (orders range, days since the last order, amount spent range and products already ordered).
type CampaignAudienceSource = {
  tenantId: string; unitId: string | null; onlyOptedIn: boolean; audienceMinOrders: number | null; audienceDaysSince: number | null;
  audienceMaxOrders?: number | null; audienceMinSpent?: Prisma.Decimal | number | string | null; audienceMaxSpent?: Prisma.Decimal | number | string | null;
  audienceProductIds?: string[];
  audienceCustomerIds?: string[];
};

export async function campaignAudience(db: Db, campaign: CampaignAudienceSource) {
  const customers = await db.customer.findMany({
    where: {
      tenantId: campaign.tenantId,
      ...(campaign.unitId ? { unitId: campaign.unitId } : {}),
      ...(campaign.onlyOptedIn ? { marketingConsent: true } : {}),
      phone: { not: '' },
    },
    select: { id: true, name: true, phone: true, city: true, _count: { select: { orders: { where: { status: 'COMPLETED' } } } } },
    take: 5000,
  });
  const cutoff = campaign.audienceDaysSince === null ? null : new Date(Date.now() - campaign.audienceDaysSince * 86_400_000);
  const recent = new Set<string>();
  if (cutoff !== null) {
    const lastOrders = await db.order.findMany({ where: { tenantId: campaign.tenantId, status: 'COMPLETED', createdAt: { gte: cutoff } }, select: { customerId: true }, distinct: ['customerId'] });
    for (const row of lastOrders) if (row.customerId) recent.add(row.customerId);
  }
  const maxOrders = campaign.audienceMaxOrders ?? null;
  const minSpent = campaign.audienceMinSpent === null || campaign.audienceMinSpent === undefined ? null : Number(campaign.audienceMinSpent);
  const maxSpent = campaign.audienceMaxSpent === null || campaign.audienceMaxSpent === undefined ? null : Number(campaign.audienceMaxSpent);
  const spendByCustomer = new Map<string, number>();
  if (minSpent !== null || maxSpent !== null) {
    const orders = await db.order.findMany({ where: { tenantId: campaign.tenantId, status: 'COMPLETED', customerId: { not: null } }, select: { customerId: true, total: true }, take: 50000 });
    for (const row of orders) if (row.customerId) spendByCustomer.set(row.customerId, (spendByCustomer.get(row.customerId) ?? 0) + Number(row.total ?? 0));
  }
  const productIds = (campaign.audienceProductIds ?? []).filter(Boolean);
  const boughtProducts = new Set<string>();
  if (productIds.length > 0) {
    const orders = await db.order.findMany({ where: { tenantId: campaign.tenantId, status: 'COMPLETED', items: { some: { productId: { in: productIds } } } }, select: { customerId: true }, distinct: ['customerId'] });
    for (const row of orders) if (row.customerId) boughtProducts.add(row.customerId);
  }
  const selectedCustomers = new Set((campaign.audienceCustomerIds ?? []).filter(Boolean));
  return customers.filter(customer => {
    if (selectedCustomers.size > 0 && !selectedCustomers.has(customer.id)) return false;
    if (campaign.audienceMinOrders !== null && customer._count.orders < campaign.audienceMinOrders) return false;
    if (maxOrders !== null && customer._count.orders > maxOrders) return false;
    if (cutoff !== null && !recent.has(customer.id)) return false;
    if (minSpent !== null && (spendByCustomer.get(customer.id) ?? 0) < minSpent) return false;
    if (maxSpent !== null && (spendByCustomer.get(customer.id) ?? 0) > maxSpent) return false;
    if (productIds.length > 0 && !boughtProducts.has(customer.id)) return false;
    return true;
  });
}

// Next run of a recurring campaign after `from`. ONCE campaigns and runs past endsAt return null, so the caller
// finishes the campaign instead of scheduling another pass.
export function nextScheduledRun(campaign: { frequency?: string | null; scheduledFor?: Date | null; endsAt?: Date | null }, from = new Date()): Date | null {
  const frequency = (campaign.frequency ?? 'ONCE').toUpperCase();
  if (frequency !== 'DAILY' && frequency !== 'WEEKLY' && frequency !== 'MONTHLY') return null;
  const base = campaign.scheduledFor ? new Date(campaign.scheduledFor) : new Date(from);
  const next = new Date(base);
  let guard = 0;
  while (next.getTime() <= from.getTime() && guard < 1000) {
    if (frequency === 'DAILY') next.setUTCDate(next.getUTCDate() + 1);
    else if (frequency === 'WEEKLY') next.setUTCDate(next.getUTCDate() + 7);
    else next.setUTCMonth(next.getUTCMonth() + 1);
    guard += 1;
  }
  if (guard >= 1000) return null;
  if (campaign.endsAt && next.getTime() > new Date(campaign.endsAt).getTime()) return null;
  return next;
}

export type CampaignSchedule = {
  frequency?: string | null; scheduledFor?: Date | null; endsAt?: Date | null;
  messagesPerDay?: number | null; sendTimes?: string[]; weekdays?: number[]; intervalMinutes?: number | null;
};

const localDayAfter = (day: string, days: number) => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
};

// Converts a local calendar day + minutes of day in `timeZone` to the matching UTC instant.
function zonedInstant(day: string, minutes: number, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const guess = new Date(Date.UTC(year, month - 1, date, Math.floor(minutes / 60), minutes % 60));
  const local = localParts(guess, timeZone);
  const [localYear, localMonth, localDate] = local.day.split('-').map(Number);
  const localAsUtc = Date.UTC(localYear, localMonth - 1, localDate, Math.floor(local.minutes / 60), local.minutes % 60);
  return new Date(guess.getTime() + (guess.getTime() - localAsUtc));
}

// Next run of a campaign using its frequency window: N messages per day at local HH:MM times, optional weekdays
// (0=Sunday), optional interval between messages, and never past endsAt. Keeps the simple recurrence of
// nextScheduledRun when no send times/interval are configured.
export function nextCampaignRun(campaign: CampaignSchedule, from = new Date(), timeZone = 'UTC'): Date | null {
  const endsAt = campaign.endsAt ? new Date(campaign.endsAt) : null;
  const notAfter = (date: Date) => !endsAt || date.getTime() <= endsAt.getTime();
  const weekdays = (campaign.weekdays ?? []).filter(day => Number.isInteger(day) && day >= 0 && day <= 6);
  const times = sendTimesToMinutes(campaign.sendTimes).slice(0, Math.max(1, campaign.messagesPerDay ?? 20));
  if (times.length > 0) {
    const floor = campaign.scheduledFor && new Date(campaign.scheduledFor).getTime() > from.getTime() ? new Date(campaign.scheduledFor) : from;
    const startDay = localParts(floor, timeZone).day;
    for (let offset = 0; offset < 370; offset += 1) {
      const day = localDayAfter(startDay, offset);
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      if (weekdays.length > 0 && !weekdays.includes(weekday)) continue;
      for (const minutes of times) {
        const candidate = zonedInstant(day, minutes, timeZone);
        if (candidate.getTime() > floor.getTime() && notAfter(candidate)) return candidate;
      }
      if (endsAt && zonedInstant(day, 0, timeZone).getTime() > endsAt.getTime()) break;
    }
    return null;
  }
  if (campaign.intervalMinutes && campaign.intervalMinutes > 0) {
    const base = Math.max(from.getTime(), campaign.scheduledFor ? new Date(campaign.scheduledFor).getTime() : 0);
    let candidate = new Date(base + campaign.intervalMinutes * 60_000);
    for (let guard = 0; guard < 3700; guard += 1) {
      if (!notAfter(candidate)) return null;
      if (weekdays.length === 0 || weekdays.includes(localParts(candidate, timeZone).weekday)) return candidate;
      candidate = new Date(candidate.getTime() + 24 * 60 * 60_000);
    }
    return null;
  }
  const next = nextScheduledRun(campaign, from);
  if (!next) return null;
  if (weekdays.length === 0) return next;
  let candidate = next;
  for (let guard = 0; guard < 370; guard += 1) {
    if (!notAfter(candidate)) return null;
    const local = localParts(candidate, timeZone);
    if (weekdays.includes(local.weekday)) return candidate;
    candidate = zonedInstant(localDayAfter(local.day, 1), local.minutes, timeZone);
  }
  return null;
}

async function tenantTimeZone(db: Db, tenantId: string): Promise<string> {
  try { return (await loadSettings(db as PrismaClient, tenantId)).hours.timezone || 'UTC'; }
  catch { return 'UTC'; }
}

// Queues the send for one campaign and returns the counters. Used by the scheduler (scheduledFor reached) and by
// the manual "send now" of the campaigns screen.
export async function dispatchCampaign(db: Db, tenantId: string, campaignId: string) {
  const campaign = await db.marketingCampaign.findFirst({
    where: { id: campaignId, tenantId },
    include: { promotion: { include: { products: { select: { product: { select: { id: true, name: true, price: true } } } } } } },
  });
  if (!campaign) return null;
  // Paused and cancelled campaigns never dispatch, even if a stale schedule reaches the worker.
  if (campaign.status === 'PAUSED' || campaign.status === 'CANCELLED') return { total: 0, queued: 0, skipped: 0, skippedReason: campaign.status === 'PAUSED' ? 'paused' : 'cancelled' };
  const now = new Date();
  let promotionVars: Record<string, string> = {};
  if (campaign.promotionId) {
    // The official promotion in Produtos is the source of truth: expired or removed promotions are never divulged,
    // inactive ones pause the campaign until they are reactivated.
    const promotion = campaign.promotion;
    if (!promotion) {
      await db.marketingCampaign.update({ where: { id: campaignId }, data: { status: 'ENDED', finishedAt: now } });
      return { total: 0, queued: 0, skipped: 0, skippedReason: 'promotion-missing' };
    }
    const status = promotionStatus(promotion, now);
    if (status === 'EXPIRED') {
      await db.marketingCampaign.update({ where: { id: campaignId }, data: { status: 'ENDED', finishedAt: now } });
      return { total: 0, queued: 0, skipped: 0, skippedReason: 'promotion-expired' };
    }
    if (status === 'INACTIVE') {
      await db.marketingCampaign.update({ where: { id: campaignId }, data: { status: 'PAUSED', pausedByPromotion: true } });
      return { total: 0, queued: 0, skipped: 0, skippedReason: 'promotion-inactive' };
    }
    if (status === 'SCHEDULED') {
      const next = nextCampaignRun({ ...campaign, scheduledFor: promotion.startsAt }, promotion.startsAt, await tenantTimeZone(db, tenantId)) ?? promotion.startsAt;
      await db.marketingCampaign.update({ where: { id: campaignId }, data: { status: 'SCHEDULED', scheduledFor: next } });
      return { total: 0, queued: 0, skipped: 0, skippedReason: 'promotion-not-started' };
    }
    const tenant = await db.tenant?.findUnique ? await db.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }).catch(() => null) : null;
    const links = promotionLinks(process.env.RM_RESTAURANT_URL, tenant?.slug, campaign.id);
    promotionVars = promotionMessageVars({ promotion, products: promotion.products.map(link => link.product), ...links });
  }
  const audience = await campaignAudience(db, campaign);
  const restaurant = await db.tenant?.findUnique
    ? ((await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }).catch(() => null))?.name ?? '')
    : '';
  const company = companyVars((await loadSettings(db as PrismaClient, tenantId).catch(() => null))?.company, restaurant);
  let queued = 0; let skipped = 0;
  for (const customer of audience) {
    const result = await enqueueCampaignMessage(db, {
      tenantId, campaignId, phone: customer.phone, body: campaign.body, customerName: customer.name,
      vars: { ...company, ...promotionVars },
    });
    if (result === 'QUEUED') queued += 1; else skipped += 1;
  }
  const next = nextCampaignRun(campaign, now, await tenantTimeZone(db, tenantId));
  await db.marketingCampaign.update({ where: { id: campaignId }, data: next
    ? { status: 'SCHEDULED', scheduledFor: next, startedAt: campaign.startedAt ?? now, finishedAt: now, pausedByPromotion: false }
    : { status: 'ACTIVE', startedAt: campaign.startedAt ?? now, finishedAt: now, pausedByPromotion: false } });
  return { total: audience.length, queued, skipped };
}

// Follows the official promotion of every promotion campaign: pauses when the promotion is inactive (or waiting to
// start), ends when it expires or is deleted, and reschedules when the promotion becomes active again.
export async function syncPromotionCampaigns(db: PrismaClient, now = new Date(), tenantIds?: string[]) {
  const campaigns = await db.marketingCampaign.findMany({
    where: { promotionId: { not: null }, status: { in: ['SCHEDULED', 'PAUSED', 'ACTIVE'] }, ...(tenantIds ? { tenantId: { in: tenantIds } } : {}) },
    include: { promotion: { select: { id: true, active: true, startsAt: true, endsAt: true } } },
  });
  let changed = 0;
  for (const campaign of campaigns) {
    try {
      if (!campaign.promotion) {
        await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: 'ENDED', finishedAt: now } });
        changed += 1;
        continue;
      }
      const status = promotionStatus(campaign.promotion, now);
      if (status === 'EXPIRED') {
        await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: 'ENDED', finishedAt: now } });
        changed += 1;
        continue;
      }
      if (status === 'INACTIVE' && campaign.status !== 'PAUSED') {
        await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: 'PAUSED', pausedByPromotion: true, scheduledFor: null } });
        changed += 1;
        continue;
      }
      if (status === 'ACTIVE' && campaign.status === 'PAUSED' && campaign.pausedByPromotion) {
        const next = nextCampaignRun(campaign, now, await tenantTimeZone(db, campaign.tenantId)) ?? now;
        await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: 'SCHEDULED', pausedByPromotion: false, scheduledFor: next } });
        changed += 1;
      }
    } catch (error) { console.error('promotion sync error', campaign.tenantId, campaign.id, error instanceof Error ? error.message : error); }
  }
  return changed;
}

// Runs the scheduled campaigns whose time has come (per tenant timezone), restricted to the tenants whose
// licenses allow campaigns. Idempotent: events and outbox rows are unique per (campaign, phone) and per dedup
// key, so a second pass never double-sends.
export async function runScheduledCampaigns(db: PrismaClient, now = new Date(), tenantIds?: string[]) {
  await syncPromotionCampaigns(db, now, tenantIds).catch(error => console.error('promotion sync failed', error instanceof Error ? error.message : error));
  const campaigns = await db.marketingCampaign.findMany({ where: { status: 'SCHEDULED', scheduledFor: { lte: now }, ...(tenantIds ? { tenantId: { in: tenantIds } } : {}) }, select: { id: true, tenantId: true } });
  let queued = 0;
  for (const campaign of campaigns) {
    try { queued += (await dispatchCampaign(db, campaign.tenantId, campaign.id))?.queued ?? 0; }
    catch (error) { console.error('campaign dispatch error', campaign.tenantId, campaign.id, error instanceof Error ? error.message : error); }
  }
  return queued;
}

export type BirthdayConfig = { enabled: boolean; message: string; advanceDays: number; timeOfDay: string; frequency: string; couponCode: string; benefit: string };
export const defaultBirthdayConfig: BirthdayConfig = { enabled: true, message: BIRTHDAY_DEFAULT_MESSAGE, advanceDays: 0, timeOfDay: '09:00', frequency: 'ANNUAL', couponCode: '', benefit: '' };

export function addDaysToDay(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

async function birthdayConfigFor(db: PrismaClient, tenantId: string): Promise<BirthdayConfig> {
  try {
    const settings = await loadSettings(db, tenantId);
    return { ...defaultBirthdayConfig, ...((settings as { birthdays?: Partial<BirthdayConfig> }).birthdays ?? {}) };
  } catch { return { ...defaultBirthdayConfig }; }
}

// Birthdays of the day (tenant timezone), computed from the stored date. Idempotent: the dedup key carries the
// birthday day (ANNUAL, once per year) or the phone alone (ONCE, only ever one greeting each). `dayOverride`
// (YYYY-MM-DD in the tenant timezone) lets ops/tests run a specific calendar day; `configOverride` lets the
// manual/test send reuse the same renderer. The configured message, advance days and time of day are honoured.
export async function runBirthdaySends(db: PrismaClient, tenantId: string, timeZone: string, now = new Date(), dayOverride?: string, configOverride?: Partial<BirthdayConfig>) {
  const config = { ...(await birthdayConfigFor(db, tenantId)), ...(configOverride ?? {}) };
  if (!config.enabled) return 0;
  const local = localParts(now, timeZone);
  const [hh, mm] = (config.timeOfDay || '09:00').split(':').map(Number);
  if (local.minutes < (hh || 0) * 60 + (mm || 0)) return 0;
  const targetDay = addDaysToDay(dayOverride ?? local.day, config.advanceDays);
  const month = Number(targetDay.slice(5, 7)); const day = Number(targetDay.slice(8, 10));
  const restaurant = (await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name || '';
  const [customers, optedOutRows] = await Promise.all([
    db.customer.findMany({
      where: { tenantId, marketingConsent: true, birthDate: { not: null }, phone: { not: '' } },
      select: { name: true, phone: true, city: true, birthDate: true },
      take: 2000,
    }),
    db.whatsappConversation.findMany({ where: { tenantId, optOut: true }, select: { phone: true } }),
  ]);
  const optedOut = new Set(optedOutRows.map(row => digitsOf(row.phone ?? '').slice(-8)).filter(Boolean));
  const dateLabel = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
  const company = companyVars((await loadSettings(db, tenantId).catch(() => null))?.company, restaurant);
  let queued = 0;
  for (const customer of customers) {
    if (!customer.birthDate) continue;
    const date = new Date(customer.birthDate);
    if (date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) continue;
    const digits = digitsOf(customer.phone);
    if (digits.length < 10) continue;
    if (optedOut.has(digits.slice(-8))) continue; // customer asked not to receive messages
    const first = customer.name.trim().split(' ')[0] || 'amigo(a)';
    const body = renderBirthdayBody(config.message, {
      ...company, nome: first, data: dateLabel, cupom: config.couponCode, beneficio: config.benefit,
    });
    const dedupKey = config.frequency === 'ONCE' ? `birthday:once:${digits}` : `birthday:${targetDay}:${digits}`;
    try {
      await db.whatsappMessage.create({ data: { tenantId, toPhone: customer.phone, template: 'free_text', dedupKey, payload: { text: body, recipientName: customer.name ?? null } } });
      queued += 1;
    } catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error; }
  }
  return queued;
}

// ---- WhatsApp reports (recipients with permissions + schedules) ----

export type ReportKind = 'HOURLY' | 'CASH_CLOSE' | 'DAILY' | 'FINANCIAL';

export const REPORT_KINDS: { kind: ReportKind; label: string }[] = [
  { kind: 'HOURLY', label: 'Vendas por hora (últimas 24h)' },
  { kind: 'CASH_CLOSE', label: 'Resumo do último fechamento de caixa' },
  { kind: 'DAILY', label: 'Resumo do dia (donos e administradores)' },
  { kind: 'FINANCIAL', label: 'Resumo financeiro do mês (donos e administradores)' },
];

// UTC instant of 00:00 of a calendar day (YYYY-MM-DD) in the tenant timezone; the server runs in UTC, so a local
// midnight cannot be built with `new Date(day + 'T00:00:00')`.
export function localDayStart(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const target = Date.UTC(year, month - 1, date);
  let guess = new Date(target + 12 * 3_600_000);
  for (let pass = 0; pass < 2; pass += 1) {
    const local = localParts(guess, timeZone);
    const [ly, lm, ld] = local.day.split('-').map(Number);
    const dayShift = Date.UTC(ly, lm - 1, ld) - target;
    guess = new Date(guess.getTime() - dayShift - local.minutes * 60_000);
  }
  return guess;
}

// Builds the report text from real data of the tenant/unit. One branch per kind so a new report only adds a line
// in REPORT_KINDS and a branch here.
export async function buildReportText(db: PrismaClient, tenantId: string, unitId: string | null, kind: ReportKind, timeZone: string, now = new Date()): Promise<string> {
  const local = localParts(now, timeZone);
  const restaurant = (await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name || 'RM Restaurant';
  const scope = unitId ? { tenantId, unitId } : { tenantId };
  if (kind === 'HOURLY') {
    const payments = await db.payment.findMany({ where: { ...scope, status: 'CONFIRMED', paidAt: { gte: new Date(now.getTime() - 24 * 3_600_000) } }, select: { amount: true, paidAt: true }, take: 10000 });
    const byHour = new Map<number, { total: number; count: number }>();
    for (const payment of payments) {
      const hour = Math.floor(localParts(payment.paidAt, timeZone).minutes / 60);
      const bucket = byHour.get(hour) ?? { total: 0, count: 0 };
      bucket.total += Number(payment.amount); bucket.count += 1;
      byHour.set(hour, bucket);
    }
    const lines = [...byHour.entries()].sort(([a], [b]) => a - b).map(([hour, bucket]) => `${String(hour).padStart(2, '0')}h — ${bucket.count} pedido(s), ${brl(bucket.total)}`);
    return `📊 *Vendas por hora* — ${restaurant}\n${local.day} (${timeZone})\n\n${lines.length ? lines.join('\n') : 'Sem vendas nas últimas 24h.'}`;
  }
  if (kind === 'CASH_CLOSE') {
    const session = await db.cashSession.findFirst({ where: { ...scope, status: 'CLOSED' }, orderBy: { closedAt: 'desc' }, include: { payments: true } });
    if (!session) return `💵 *Fechamento de caixa* — ${restaurant}\n\nNenhum caixa fechado ainda.`;
    const byMethod = new Map<string, number>();
    for (const payment of session.payments) byMethod.set(payment.method, (byMethod.get(payment.method) ?? 0) + Number(payment.amount));
    const lines = [...byMethod.entries()].map(([method, total]) => `${method}: ${brl(total)}`);
    const diff = Number(session.closingAmount ?? 0) - Number(session.expectedAmount ?? 0);
    return `💵 *Fechamento de caixa* — ${restaurant}\n${local.day} ${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}\n\nAbertura: ${brl(session.openingAmount)}\nEsperado: ${brl(session.expectedAmount ?? 0)}\nContado: ${brl(session.closingAmount ?? 0)}\nDiferença: ${brl(diff)}${diff === 0 ? ' ✅' : ' ⚠️'}\n\n${lines.join('\n')}`;
  }
  if (kind === 'DAILY') {
    const dayStart = localDayStart(local.day, timeZone);
    const orders = await db.order.findMany({ where: { ...scope, status: 'COMPLETED', createdAt: { gte: dayStart } }, select: { total: true }, take: 10000 });
    const revenue = orders.reduce((sum, order) => sum + Number(order.total), 0);
    const ticket = orders.length ? revenue / orders.length : 0;
    return `📈 *Resumo do dia* — ${restaurant}\n${local.day}\n\nPedidos concluídos: ${orders.length}\nFaturamento: ${brl(revenue)}\nTicket médio: ${brl(ticket)}`;
  }
  // FINANCIAL: month-to-date paid income, expenses and the balance (owner/administrator report).
  const monthStart = localDayStart(`${local.day.slice(0, 7)}-01`, timeZone);
  const [income, expense] = await Promise.all([
    db.financialEntry.aggregate({ where: { ...scope, type: 'INCOME', status: 'PAID', settledAt: { gte: monthStart } }, _sum: { paidAmount: true } }),
    db.financialEntry.aggregate({ where: { ...scope, type: 'EXPENSE', status: 'PAID', settledAt: { gte: monthStart } }, _sum: { paidAmount: true } }),
  ]);
  const balance = Number(income._sum?.paidAmount ?? 0) - Number(expense._sum?.paidAmount ?? 0);
  return `💼 *Resumo financeiro do mês* — ${restaurant}\n${local.day.slice(0, 7)}\n\nReceitas: ${brl(Number(income._sum?.paidAmount ?? 0))}\nDespesas: ${brl(Number(expense._sum?.paidAmount ?? 0))}\nSaldo: ${brl(balance)}`;
}

// Delivers one report kind to every active recipient allowed to receive it. Used by the schedule runner below and
// by the cash-close hook. The slot (schedule+day, or cash-close id) keeps the dedup key unique per run.
export async function deliverReport(db: PrismaClient, tenantId: string, unitId: string | null, kind: ReportKind, slot: string, recipientIds?: string[]) {
  const [settings, recipients] = await Promise.all([
    loadSettings(db, tenantId),
    db.reportRecipient.findMany({ where: { tenantId, active: true, reports: { has: kind }, ...(recipientIds?.length ? { id: { in: recipientIds } } : {}) } }),
  ]);
  let queued = 0;
  for (const recipient of recipients) {
    if (unitId && recipient.unitId && recipient.unitId !== unitId) continue;
    const digits = digitsOf(recipient.phone);
    if (digits.length < 10) continue;
    const text = await buildReportText(db, tenantId, recipient.unitId ?? unitId, kind, settings.hours.timezone);
    try {
      await db.whatsappMessage.create({ data: { tenantId, toPhone: recipient.phone, template: 'free_text', dedupKey: `rsched:${slot}:${kind}:${digits}`, payload: { text, recipientName: recipient.name ?? null } } });
      queued += 1;
    } catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error; }
  }
  return queued;
}

// Runs every active schedule whose local time has come, restricted to the given tenants (when passed). Called by
// `runComunicacaoForAllTenants`; the dedup key carries the slot (day+hour for HOURLY, day for the others), so
// running it twice never double-sends.
// Whether a schedule's local time has come, given minutes since local midnight. HOURLY fires once per hour at the
// chosen minute; the others once per day at hour:minute. The dedup slot in the outbox makes repeats harmless.
export function isScheduleDue(kind: string, timeOfDay: string, minutesOfDay: number) {
  const hourNow = Math.floor(minutesOfDay / 60);
  const minuteNow = minutesOfDay % 60;
  const [scheduleHour = 0, scheduleMinute = 0] = timeOfDay.split(':').map(Number);
  return kind === 'HOURLY' ? minuteNow >= scheduleMinute : (hourNow === scheduleHour && minuteNow >= scheduleMinute);
}

// Slot of a schedule that is already due at `now` (labelled in the tenant timezone): HOURLY is due once per hour at
// the chosen minute, and a pass in the following minutes (worker ticks every 15 minutes, or restarted) still covers
// the last due hour; the others once per day at hour:minute, with a same-day catch-up after a restart. Returns null
// when nothing is due yet. The outbox dedup key `rsched:{id}:{slot}:{kind}:{digits}` makes re-runs harmless.
export function scheduleSlotFor(kind: string, timeOfDay: string, now: Date, timeZone: string): { slot: string; weekday: number } | null {
  const local = localParts(now, timeZone);
  const [scheduleHour = 0, scheduleMinute = 0] = timeOfDay.split(':').map(Number);
  if (kind === 'HOURLY') {
    const slotTime = local.minutes % 60 >= scheduleMinute ? now : new Date(now.getTime() - 3_600_000);
    const slotLocal = localParts(slotTime, timeZone);
    return { slot: `${slotLocal.day}:${Math.floor(slotLocal.minutes / 60)}`, weekday: local.weekday };
  }
  if (local.minutes < scheduleHour * 60 + scheduleMinute) return null;
  return { slot: local.day, weekday: local.weekday };
}

export async function runReportSchedules(db: PrismaClient, now = new Date(), tenantIds?: string[]) {
  const schedules = await db.reportSchedule.findMany({ where: { active: true, ...(tenantIds ? { tenantId: { in: tenantIds } } : {}) } });
  let sent = 0;
  for (const schedule of schedules) {
    try {
      const settings = await loadSettings(db, schedule.tenantId);
      const timeZone = settings.hours.timezone;
      const due = scheduleSlotFor(schedule.kind, schedule.timeOfDay, now, timeZone);
      if (!due) continue;
      if (schedule.weekdays.length > 0 && schedule.kind !== 'HOURLY' && !schedule.weekdays.includes(due.weekday)) continue;
      const alreadyRan = schedule.lastRunAt ? scheduleSlotFor(schedule.kind, schedule.timeOfDay, schedule.lastRunAt, timeZone)?.slot === due.slot : false;
      if (alreadyRan) continue;
      const slot = `${schedule.id}:${due.slot}`;
      const queued = await deliverReport(db, schedule.tenantId, schedule.unitId, schedule.kind as ReportKind, slot, schedule.recipientIds);
      sent += queued;
      await db.reportSchedule.update({ where: { id: schedule.id }, data: { lastRunAt: now, lastResult: `${queued} mensagem(ns) na fila` } });
    } catch (error) { console.error('report schedule error', schedule.tenantId, schedule.id, error instanceof Error ? error.message : error); }
  }
  return sent;
}

// Delivery dispatch: one automatic WhatsApp message to the courier with the order summary and the customer's
// address. A failure never blocks the dispatch itself.
export async function notifyCourierDispatch(order: {
  tenantId: string; id: string; code?: string | null; total: Prisma.Decimal | number | string | null; deliveryJob?: { address?: string | null; courierName?: string | null } | null;
  customer?: { name: string | null; phone: string | null } | null;
}, courierPhone: string | null | undefined, customerAddress: string | null | undefined, event: 'ASSIGNED' | 'REMOVED' | 'CANCELLED' = 'ASSIGNED', db: Db = prisma) {
  const digits = courierPhone ? digitsOf(courierPhone) : '';
  if (digits.length < 10) return false;
  try {
    if (!(await tenantAllowsModule(db, order.tenantId, 'wa-order-notices'))) return false;
    const settings = await loadSettings(db, order.tenantId);
    if (!settings.whatsapp.autoMessagesEnabled) return false;
    const total = brl(order.total ?? 0);
    const label = order.code ? `#${order.code}` : `#${order.id.slice(0, 8)}`;
    const customer = order.customer?.name?.trim() || 'cliente';
    const address = (customerAddress || order.deliveryJob?.address || '').trim();
    const text = event === 'CANCELLED' ? `❌ *Entrega cancelada* ${label}\n\nNão é preciso sair para este pedido.`
      : event === 'REMOVED' ? `ℹ️ A entrega ${label} foi passada para outro entregador.`
      : `🛵 *Nova entrega* ${label}\n\nCliente: ${customer}\nEndereço: ${address || 'verificar no painel'}\nValor: ${total}\n\nBom trabalho!`;
    // Uma vez por pedido, entregador e evento. Quem volta a receber a mesma entrega é avisado de novo.
    const key = `courier:${order.id}:${digits}`;
    if (event !== 'ASSIGNED' && !(await db.whatsappMessage.findFirst({ where: { tenantId: order.tenantId, dedupKey: key }, select: { id: true } }))) return false;
    if (event === 'REMOVED') await db.whatsappMessage.updateMany({ where: { tenantId: order.tenantId, dedupKey: key }, data: { dedupKey: null } });
    await db.whatsappMessage.createMany({ data: [{ tenantId: order.tenantId, orderId: order.id, toPhone: courierPhone as string, template: 'free_text', dedupKey: event === 'ASSIGNED' ? key : event === 'CANCELLED' ? `${key}:cancelled` : null, payload: { text } }], skipDuplicates: true });
    return true;
  } catch (error) {
    console.error('courier notify failed', order.tenantId, order.id, error instanceof Error ? error.message : error);
    return false;
  }
}

// Runs the full RM Comunicação 360° pass for every active tenant whose license allows it: scheduled campaigns
// (`wa-marketing`/`wa-campaigns`), birthdays (`wa-birthdays`) and report schedules (`wa-reports`). Returns the
// number of messages queued in the outbox. The license check reuses the same `effectiveModules` rule as the API.
export async function runComunicacaoForAllTenants(db: PrismaClient, now = new Date()) {
  const blocked = new Set((await db.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key));
  const tenants = await db.tenant.findMany({
    where: { status: { in: ['ACTIVE', 'TRIAL'] } },
    select: { id: true, modules: { select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } } },
  });
  let queued = 0;
  for (const tenant of tenants) {
    try {
      const modules = effectiveModules(tenant.modules, blocked, now);
      const settings = await loadSettings(db, tenant.id);
      if (modules.includes('wa-campaigns') || modules.includes('wa-marketing')) queued += await runScheduledCampaigns(db, now, [tenant.id]);
      if (modules.includes('wa-birthdays') && settings.whatsapp.autoMessagesEnabled) queued += await runBirthdaySends(db, tenant.id, settings.hours.timezone, now);
      if (modules.includes('wa-reports') && settings.whatsapp.autoMessagesEnabled) queued += await runReportSchedules(db, now, [tenant.id]);
    } catch (error) { console.error('wa-comunicacao error', tenant.id, error instanceof Error ? error.message : error); }
  }
  return queued;
}

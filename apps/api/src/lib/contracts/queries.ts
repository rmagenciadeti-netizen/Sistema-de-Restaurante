import { Prisma, type ContractStatus } from '@prisma/client';
import { prisma } from '../prisma';
import { readiness } from './context';
import { computeTerms } from './terms';
import { divergence, expireDue, termsOf } from './service';
import { getTemplate } from './template';
import type { ContractDocument } from './types';

export type ContractFilters = { status?: ContractStatus; kind?: 'CONTRACT' | 'ADDENDUM'; q?: string; tenantId?: string; from?: Date; to?: Date; page: number; pageSize: number };

// Selects without the sealed PDFs and the document content: listings stay light.
const signatureSelect = {
  id: true, contractId: true, versionId: true, status: true, signerName: true, signerEmail: true, signerCpfMasked: true, message: true, expiresAt: true, sentAt: true, lastSentAt: true, sendCount: true, lastSendError: true,
  viewedAt: true, viewCount: true, signedAt: true, signerIp: true, signerUserAgent: true, signatureHash: true, evidenceSeal: true, signedPdfHash: true, refusedAt: true, refusalReason: true, cancelledAt: true, cancelReason: true, createdAt: true, createdById: true,
} satisfies Prisma.ContractSignatureSelect;

const digitsMask = (value: string) => value.replace(/\D/g, '').replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');

function whereOf(filters: Partial<ContractFilters>): Prisma.ContractWhereInput {
  const q = filters.q?.trim();
  const search: Prisma.ContractWhereInput[] = [];
  if (q) {
    search.push({ number: { contains: q, mode: 'insensitive' } }, { clientName: { contains: q, mode: 'insensitive' } }, { clientCnpj: { contains: q } });
    if (q.replace(/\D/g, '').length >= 3) search.push({ clientCnpj: { contains: digitsMask(q) } });
  }
  return {
    ...(filters.status ? { status: filters.status } : {}), ...(filters.kind ? { kind: filters.kind } : {}), ...(filters.tenantId ? { tenantId: filters.tenantId } : {}),
    ...(filters.from || filters.to ? { createdAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } } : {}),
    ...(search.length ? { OR: search } : {}),
  };
}

export async function listContracts(filters: ContractFilters) {
  await expireDue();
  const where = whereOf(filters); const countWhere = whereOf({ ...filters, status: undefined, kind: undefined });
  const [items, total, byStatus, addenda] = await Promise.all([
    prisma.contract.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
      select: {
        id: true, number: true, kind: true, status: true, tenantId: true, title: true, currentVersion: true, clientName: true, clientCnpj: true, sentAt: true, signedAt: true, startsAt: true, endsAt: true, createdAt: true, cancelledAt: true,
        parent: { select: { id: true, number: true } }, signatures: { orderBy: { createdAt: 'desc' }, take: 1, select: signatureSelect },
      },
    }),
    prisma.contract.count({ where }),
    prisma.contract.groupBy({ by: ['status'], where: { ...countWhere, kind: 'CONTRACT' }, _count: { _all: true } }),
    prisma.contract.count({ where: { ...countWhere, kind: 'ADDENDUM' } }),
  ]);
  const counts: Record<string, number> = { ALL: 0, DRAFT: 0, AWAITING_SIGNATURE: 0, SIGNED: 0, REFUSED: 0, EXPIRED: 0, CANCELLED: 0, ADDENDA: addenda };
  for (const row of byStatus) { counts[row.status] = row._count._all; counts.ALL += row._count._all; }
  return { items, total, page: filters.page, pageSize: filters.pageSize, counts };
}

async function userNames(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const users = unique.length ? await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, email: true } }) : [];
  return new Map(users.map(user => [user.id, user.name]));
}

export async function contractDetail(id: string) {
  await expireDue();
  const contract = await prisma.contract.findUnique({
    where: { id },
    include: {
      parent: { select: { id: true, number: true, status: true, signedAt: true } }, addenda: { select: { id: true, number: true, status: true, createdAt: true, signedAt: true }, orderBy: { createdAt: 'asc' } },
      versions: { orderBy: { version: 'desc' }, select: { id: true, version: true, contentHash: true, pdfHash: true, pdfSize: true, templateVersion: true, reason: true, createdAt: true, createdById: true } },
      signatures: { orderBy: { createdAt: 'desc' }, select: signatureSelect },
      events: { orderBy: { createdAt: 'desc' }, take: 500 },
    },
  });
  if (!contract) return null;
  const editable = ['DRAFT', 'EXPIRED', 'REFUSED'].includes(contract.status);
  const template = await getTemplate(prisma);
  const [diverged, ready, names] = await Promise.all([
    editable || contract.status === 'AWAITING_SIGNATURE' ? divergence(contract) : Promise.resolve(null),
    editable ? readiness(prisma, contract.tenantId, template) : Promise.resolve(null),
    userNames([contract.createdById, ...contract.events.map(event => event.actorUserId), ...contract.versions.map(version => version.createdById), ...contract.signatures.map(sig => sig.createdById)]),
  ]);
  const latest = await prisma.contractVersion.findFirst({ where: { contractId: id }, orderBy: { version: 'desc' }, select: { content: true } });
  const meta = latest ? (latest.content as unknown as ContractDocument).meta : null;
  const record = termsOf(contract);
  const { terms: _terms, ...rest } = contract;
  return {
    ...rest,
    terms: { snapshot: record.snapshot, addendum: record.addendum ?? null },
    createdByName: contract.createdById ? names.get(contract.createdById) ?? null : null,
    versions: contract.versions.map(version => ({ ...version, createdByName: version.createdById ? names.get(version.createdById) ?? null : null })),
    signatures: contract.signatures.map(sig => ({ ...sig, createdByName: sig.createdById ? names.get(sig.createdById) ?? null : null })),
    events: contract.events.map(event => ({ ...event, actorName: event.actorUserId ? names.get(event.actorUserId) ?? event.actorLabel : event.actorLabel })),
    legalReviewed: meta?.legalReviewed ?? false, divergence: diverged, readiness: ready ? { ready: ready.ready, problems: ready.problems } : null,
    actions: {
      canRegenerate: editable, canSend: editable && !diverged && (meta?.legalReviewed ?? false) && (ready?.ready ?? false), canResend: ['AWAITING_SIGNATURE', 'SIGNED', 'EXPIRED', 'REFUSED'].includes(contract.status),
      canCopyLink: contract.status === 'AWAITING_SIGNATURE', canCancel: !['SIGNED', 'CANCELLED'].includes(contract.status), canVerify: true,
    },
  };
}

// Indicators of the "Gestão de assinaturas" panel.
export async function signatureSummary(filters: Partial<ContractFilters> = {}) {
  await expireDue();
  const base: Prisma.ContractSignatureWhereInput = { contract: whereOf({ ...filters, status: undefined }) };
  const threeDays = new Date(Date.now() - 3 * 86_400_000);
  const [sent, pending, signed, refused, expired, needsResend] = await Promise.all([
    prisma.contractSignature.count({ where: { ...base, status: { not: 'CANCELLED' } } }), prisma.contractSignature.count({ where: { ...base, status: 'PENDING' } }), prisma.contractSignature.count({ where: { ...base, status: 'SIGNED' } }),
    prisma.contractSignature.count({ where: { ...base, status: 'REFUSED' } }), prisma.contractSignature.count({ where: { ...base, status: 'EXPIRED' } }),
    prisma.contractSignature.count({ where: { ...base, status: 'PENDING', OR: [{ lastSendError: { not: null } }, { sendCount: 0 }, { viewedAt: null, createdAt: { lt: threeDays } }] } }),
  ]);
  return { sent, pending, signed, refused, expired, needsResend };
}

export async function listSignatures(filters: Partial<ContractFilters> & { signatureStatus?: string; needsResend?: boolean; page: number; pageSize: number }) {
  await expireDue();
  const threeDays = new Date(Date.now() - 3 * 86_400_000);
  const where: Prisma.ContractSignatureWhereInput = {
    contract: whereOf({ ...filters, status: undefined }),
    ...(filters.signatureStatus ? { status: filters.signatureStatus as never } : {}),
    ...(filters.needsResend ? { status: 'PENDING', OR: [{ lastSendError: { not: null } }, { sendCount: 0 }, { viewedAt: null, createdAt: { lt: threeDays } }] } : {}),
    ...(filters.from || filters.to ? { createdAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lte: filters.to } : {}) } } : {}),
  };
  const [items, total, summary] = await Promise.all([
    prisma.contractSignature.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize, select: { ...signatureSelect, contract: { select: { id: true, number: true, kind: true, status: true, clientName: true, clientCnpj: true, currentVersion: true, tenantId: true } }, version: { select: { version: true } } } }),
    prisma.contractSignature.count({ where }), signatureSummary(filters),
  ]);
  return { items, total, page: filters.page, pageSize: filters.pageSize, summary };
}

// Latest events across every contract: the "Histórico de alterações" area.
export async function listEvents(filters: { contractId?: string; tenantId?: string; type?: string; page: number; pageSize: number }) {
  const where: Prisma.ContractEventWhereInput = { ...(filters.contractId ? { contractId: filters.contractId } : {}), ...(filters.type ? { type: filters.type } : {}), ...(filters.tenantId ? { contract: { tenantId: filters.tenantId } } : {}) };
  const [items, total] = await Promise.all([
    prisma.contractEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize, include: { contract: { select: { id: true, number: true, kind: true, clientName: true } } } }),
    prisma.contractEvent.count({ where }),
  ]);
  const names = await userNames(items.map(item => item.actorUserId));
  return { items: items.map(item => ({ ...item, actorName: item.actorUserId ? names.get(item.actorUserId) ?? item.actorLabel : item.actorLabel })), total, page: filters.page, pageSize: filters.pageSize };
}

// What the license says today against what the last signed document says: the administrator sees the gap and, for new modules, can generate the addendum.
export async function licenseDrift(tenantId: string, signed: { terms: Prisma.JsonValue; signedAt: Date | null; number: string }[]) {
  const last = signed.at(-1);
  if (!last) return null;
  const baseline = termsOf({ terms: last.terms }).snapshot;
  const { terms: live, hasLicense } = await computeTerms(prisma, tenantId);
  if (!hasLicense) return null;
  const was = new Map(baseline.modules.filter(item => item.contracted).map(item => [item.key, item.name]));
  const is = new Map(live.modules.filter(item => item.contracted).map(item => [item.key, item.name]));
  const added = [...is].filter(([key]) => !was.has(key)).map(([key, name]) => ({ key, name }));
  const removed = [...was].filter(([key]) => !is.has(key)).map(([key, name]) => ({ key, name }));
  const monthlyBefore = baseline.recurring.monthly; const monthlyNow = live.recurring.monthly;
  const diverged = added.length > 0 || removed.length > 0 || Math.abs(monthlyBefore - monthlyNow) >= 0.01 || baseline.period !== live.period;
  return { diverged, lastSignedNumber: last.number, lastSignedAt: last.signedAt, added, removed, monthlyBefore, monthlyNow, periodBefore: baseline.period, periodNow: live.period };
}

const MODULE_ACTIONS = ['TENANT_MODULES_UPDATED', 'LICENSE_UPDATED', 'SUBSCRIPTION_PLAN_CHANGED', 'ADDON_ADD', 'ADDON_REMOVE', 'ADDON_BLOCK', 'ADDON_UNBLOCK', 'ADDON_UPDATE', 'ADDENDUM_GENERATED', 'ADDENDUM_MODULES_ACTIVATED'];

// The "Contratos e documentos" tab of a company.
export async function tenantDocuments(tenantId: string) {
  await expireDue();
  const contracts = await prisma.contract.findMany({
    where: { tenantId }, orderBy: { createdAt: 'asc' },
    select: { id: true, number: true, kind: true, status: true, title: true, currentVersion: true, createdAt: true, sentAt: true, signedAt: true, startsAt: true, endsAt: true, parentId: true, createdById: true, terms: true, signatures: { orderBy: { createdAt: 'desc' }, select: signatureSelect } },
  });
  const original = contracts.filter(item => item.kind === 'CONTRACT').find(item => item.status === 'SIGNED') ?? contracts.find(item => item.kind === 'CONTRACT') ?? null;
  const signedContracts = contracts.filter(item => item.kind === 'CONTRACT' && item.status === 'SIGNED');
  const current = signedContracts.at(-1) ?? null;
  const [audits, sends] = await Promise.all([
    prisma.auditLog.findMany({ where: { tenantId, action: { in: MODULE_ACTIONS } }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, action: true, metadata: true, createdAt: true, actorUserId: true } }),
    prisma.contractEvent.findMany({ where: { contract: { tenantId }, type: { in: ['SENT_FOR_SIGNATURE', 'INVITATION_SENT', 'INVITATION_RESENT', 'DOCUMENT_RESENT', 'SEND_FAILED', 'SIGNED_COPY_SENT'] } }, orderBy: { createdAt: 'desc' }, take: 100, include: { contract: { select: { number: true } } } }),
  ]);
  const names = await userNames([...contracts.map(item => item.createdById), ...audits.map(item => item.actorUserId), ...sends.map(item => item.actorUserId)]);
  const light = (item: (typeof contracts)[number]) => { const { terms: _terms, ...rest } = item; return { ...rest, createdByName: item.createdById ? names.get(item.createdById) ?? null : null }; };
  const signedDocs = contracts.filter(item => item.status === 'SIGNED').sort((a, b) => (a.signedAt?.getTime() ?? 0) - (b.signedAt?.getTime() ?? 0));
  return {
    drift: await licenseDrift(tenantId, signedDocs.map(item => ({ terms: item.terms, signedAt: item.signedAt, number: item.number }))),
    original: original ? light(original) : null, current: current ? light(current) : null,
    signed: signedDocs.map(light), addenda: contracts.filter(item => item.kind === 'ADDENDUM').map(light),
    previous: contracts.filter(item => item.kind === 'CONTRACT' && item.id !== current?.id && item.status !== 'DRAFT' && item.status !== 'AWAITING_SIGNATURE').map(light),
    inProgress: contracts.filter(item => item.status === 'DRAFT' || item.status === 'AWAITING_SIGNATURE').map(light),
    moduleHistory: audits.map(item => ({ id: item.id, action: item.action, at: item.createdAt, by: item.actorUserId ? names.get(item.actorUserId) ?? null : null, metadata: item.metadata })),
    valueHistory: signedDocs.map(item => { const t = termsOf(item).snapshot; return { number: item.number, kind: item.kind, signedAt: item.signedAt, monthly: t.recurring.monthly, totalPerPeriod: t.recurring.totalPerPeriod, period: t.period, setup: t.setup.final, modules: t.modules.filter(m => m.contracted).map(m => m.name) }; }),
    sendHistory: sends.map(item => ({ id: item.id, type: item.type, at: item.createdAt, contract: item.contract.number, by: item.actorUserId ? names.get(item.actorUserId) ?? item.actorLabel : item.actorLabel, metadata: item.metadata })),
  };
}

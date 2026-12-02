import { Prisma, type Contract } from '@prisma/client';
import { prisma } from '../prisma';
import { readiness } from './context';
import { addEvent, makeVersion, sendForSignature, systemWho, termsOf, userWho, type Actor, type AddendumRecord, type TermsRecord } from './service';
import { getTemplate, type TemplateView } from './template';
import { HELD_NOTE_PREFIX, ymd } from './terms';
import type { ContractContext, ContractDocument } from './types';

type Tx = Prisma.TransactionClient;
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

// Rule "ativação após a assinatura": the modules held back when the addendum was generated are released once it is signed.
export async function activateAddendumModules(tx: Tx, contract: Contract, record: AddendumRecord): Promise<string[]> {
  if (record.blockedKeys.length === 0) return [];
  const held = await tx.tenantModule.findMany({ where: { tenantId: contract.tenantId, moduleKey: { in: record.blockedKeys }, blocked: true, notes: { startsWith: HELD_NOTE_PREFIX } }, select: { id: true, moduleKey: true } });
  if (held.length === 0) return [];
  await tx.tenantModule.updateMany({ where: { id: { in: held.map(row => row.id) } }, data: { blocked: false, notes: `Ativado pela assinatura do aditivo ${contract.number}` } });
  await addEvent(tx, contract.id, 'MODULES_ACTIVATED', systemWho, { modules: held.map(row => row.moduleKey) });
  await tx.auditLog.create({ data: { tenantId: contract.tenantId, actorUserId: null, action: 'ADDENDUM_MODULES_ACTIVATED', entityType: 'Contract', entityId: contract.id, metadata: asJson({ number: contract.number, modules: held.map(row => row.moduleKey) }) } });
  return held.map(row => row.moduleKey);
}

export type SyncResult = { status: 'NO_ACTIVE_CONTRACT' | 'NO_CHANGE' | 'CREATED' | 'UPDATED' | 'ERROR'; contractId?: string; number?: string; addedKeys?: string[]; autoSent?: boolean; held?: string[]; message?: string };

// Compares what the company has licensed now with the last signed document and keeps ONE pending addendum for the difference. Signed documents are never touched:
// the original contract and every earlier addendum stay exactly as signed. Never throws: a failure here must not undo the license change that triggered it.
export async function syncAddendum(args: { tenantId: string; actor: Actor; source: string; reason?: string | null }): Promise<SyncResult> {
  try { return await run(args); } catch (error) {
    const message = error instanceof Error ? error.message : 'erro desconhecido';
    await prisma.auditLog.create({ data: { tenantId: args.tenantId, actorUserId: args.actor.userId, action: 'ADDENDUM_SYNC_FAILED', entityType: 'Tenant', entityId: args.tenantId, metadata: asJson({ source: args.source, message }) } }).catch(() => undefined);
    return { status: 'ERROR', message };
  }
}

async function cancelOpen(open: Contract[], actor: Actor, reason: string) {
  for (const item of open) {
    await prisma.$transaction(async tx => {
      await tx.contractSignature.updateMany({ where: { contractId: item.id, status: 'PENDING' }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
      await tx.contract.update({ where: { id: item.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
      await addEvent(tx, item.id, 'CANCELLED', userWho(actor), { reason, previousStatus: item.status });
    });
  }
}

async function run({ tenantId, actor, source, reason }: { tenantId: string; actor: Actor; source: string; reason?: string | null }): Promise<SyncResult> {
  const parent = await prisma.contract.findFirst({ where: { tenantId, kind: 'CONTRACT', status: 'SIGNED' }, orderBy: { signedAt: 'desc' } });
  if (!parent) return { status: 'NO_ACTIVE_CONTRACT' };
  const lastSigned = await prisma.contract.findFirst({ where: { tenantId, status: 'SIGNED', OR: [{ id: parent.id }, { parentId: parent.id }] }, orderBy: { signedAt: 'desc' } });
  const baseline = termsOf(lastSigned ?? parent).snapshot;
  const template = await getTemplate(prisma);
  const ready = await readiness(prisma, tenantId, template);
  if (!ready.context) return { status: 'ERROR', message: 'Empresa não encontrada.' };
  const context = ready.context; const live = context.terms;
  const baseContracted = new Set(baseline.modules.filter(item => item.contracted).map(item => item.key));
  const addedKeys = live.modules.filter(item => item.contracted && !baseContracted.has(item.key)).map(item => item.key);
  const open = await prisma.contract.findMany({ where: { tenantId, kind: 'ADDENDUM', parentId: parent.id, status: { in: ['DRAFT', 'AWAITING_SIGNATURE'] } }, orderBy: { createdAt: 'desc' } });

  if (addedKeys.length === 0) {
    if (open.length) await cancelOpen(open, actor, 'Os módulos do aditivo deixaram de constar da licença antes da assinatura.');
    return { status: 'NO_CHANGE' };
  }
  if (!ready.ready) {
    const message = `Aditivo não gerado: ${ready.problems.map(item => item.message).join(' ')}`;
    await prisma.auditLog.create({ data: { tenantId, actorUserId: actor.userId, action: 'ADDENDUM_SYNC_FAILED', entityType: 'Tenant', entityId: tenantId, metadata: asJson({ source, problems: ready.problems }) } });
    return { status: 'ERROR', addedKeys, message };
  }

  const effectiveDate = ymd(new Date())!;
  const parentRef = { number: parent.number, signedAt: parent.signedAt?.toISOString().slice(0, 10) ?? null };
  const meta = { date: effectiveDate, addedKeys, previousMonthly: baseline.recurring.monthly };
  const draft = open.find(item => item.status === 'DRAFT'); const awaiting = open.find(item => item.status === 'AWAITING_SIGNATURE');
  if (awaiting) {
    const same = sameSet(termsOf(awaiting).addendum?.addedKeys ?? [], addedKeys);
    if (same) return { status: 'NO_CHANGE', contractId: awaiting.id, number: awaiting.number, addedKeys };
    await cancelOpen([awaiting], actor, 'Substituído por um aditivo atualizado com os módulos atuais da licença.');
  }
  const record = (version: { document: ContractDocument; contextHash: string; inputHash: string }, held: string[]): TermsRecord => ({
    snapshot: context.terms, contextHash: version.contextHash, inputHash: version.inputHash,
    addendum: { addedKeys, previousMonthly: baseline.recurring.monthly, effectiveDate, blockedKeys: held, source, reason: reason ?? null, authorizedBy: { userId: actor.userId, name: actor.name } },
  });

  let result: { contract: Contract; created: boolean; held: string[] } | null = null;
  if (draft) result = await updateDraft(draft, { actor, context, template, parentRef, meta, record });
  else result = await createAddendum(parent, { actor, context, template, parentRef, meta, record, source, reason: reason ?? null });
  if (!result) return { status: 'NO_CHANGE', contractId: draft?.id, number: draft?.number, addedKeys };

  let autoSent = false;
  if (template.settings.addendum.autoSend && template.approved) {
    try { await sendForSignature(actor, result.contract.id); autoSent = true; } catch (error) {
      await addEvent(prisma, result.contract.id, 'AUTO_SEND_FAILED', systemWho, { message: error instanceof Error ? error.message : 'erro' });
    }
  }
  return { status: result.created ? 'CREATED' : 'UPDATED', contractId: result.contract.id, number: result.contract.number, addedKeys, autoSent, held: result.held };
}

type BuildArgs = {
  actor: Actor; context: ContractContext; template: TemplateView; parentRef: { number: string; signedAt: string | null };
  meta: { date: string; addedKeys: string[]; previousMonthly: number };
  record: (version: { document: ContractDocument; contextHash: string; inputHash: string }, held: string[]) => TermsRecord;
};

async function holdModules(tx: Tx, tenantId: string, addedKeys: string[], number: string, template: TemplateView): Promise<string[]> {
  if (template.settings.addendum.activationRule !== 'AFTER_SIGNATURE') return [];
  const rows = await tx.tenantModule.findMany({ where: { tenantId, moduleKey: { in: addedKeys }, blocked: false }, select: { id: true, moduleKey: true } });
  if (rows.length) await tx.tenantModule.updateMany({ where: { id: { in: rows.map(row => row.id) } }, data: { blocked: true, notes: `${HELD_NOTE_PREFIX} ${number}` } });
  return rows.map(row => row.moduleKey);
}

async function createAddendum(parent: Contract, args: BuildArgs & { source: string; reason: string | null }) {
  const { actor, context, template, parentRef, meta } = args;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async tx => {
        const count = await tx.contract.count({ where: { parentId: parent.id } });
        const number = `${parent.number}-A${count + 1 + attempt}`;
        const now = new Date();
        const made = await makeVersion({ kind: 'ADDENDUM', number, version: 1, issuedAt: now, context, template, parent: parentRef, addendum: meta });
        const held = await holdModules(tx, parent.tenantId, meta.addedKeys, number, template);
        const contract = await tx.contract.create({ data: { number, kind: 'ADDENDUM', tenantId: parent.tenantId, parentId: parent.id, title: 'Aditivo contratual — inclusão de módulos', terms: asJson(args.record(made, held)), clientName: context.client.legalName, clientCnpj: context.client.cnpj, startsAt: new Date(`${meta.date}T00:00:00.000Z`), createdById: actor.userId } });
        await tx.contractVersion.create({ data: { contractId: contract.id, version: 1, content: asJson(made.document), contentHash: made.contentHash, pdf: made.sealed, pdfHash: made.pdfHash, pdfSize: made.pdf.length, templateVersion: template.version, reason: 'Aditivo gerado pela liberação de módulos', createdById: actor.userId } });
        await addEvent(tx, contract.id, 'ADDENDUM_GENERATED', userWho(actor), { parent: parent.number, addedKeys: meta.addedKeys, previousMonthly: meta.previousMonthly, newMonthly: context.terms.recurring.monthly, effectiveDate: meta.date, source: args.source, reason: args.reason, held });
        await tx.auditLog.create({ data: { tenantId: parent.tenantId, actorUserId: actor.userId, action: 'ADDENDUM_GENERATED', entityType: 'Contract', entityId: contract.id, metadata: asJson({ number, parent: parent.number, addedKeys: meta.addedKeys, source: args.source, reason: args.reason, activationRule: template.settings.addendum.activationRule, held }) } });
        return { contract, created: true, held };
      }, { timeout: 30_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && attempt < 2) continue;
      throw error;
    }
  }
  throw new Error('Não foi possível numerar o aditivo.');
}

// A draft addendum has not been sent: it is brought up to date as a new version of the same document (nothing is overwritten).
async function updateDraft(draft: Contract, args: BuildArgs) {
  const { actor, context, template, parentRef, meta } = args;
  const latest = await prisma.contractVersion.findFirst({ where: { contractId: draft.id }, orderBy: { version: 'desc' } });
  if (!latest) return null;
  return prisma.$transaction(async tx => {
    const made = await makeVersion({ kind: 'ADDENDUM', number: draft.number, version: latest.version + 1, issuedAt: new Date(), context, template, parent: parentRef, addendum: meta });
    if (made.inputHash === (latest.content as unknown as ContractDocument).meta.inputHash) return null;
    const held = await holdModules(tx, draft.tenantId, meta.addedKeys, draft.number, template);
    const previousHeld = termsOf(draft).addendum?.blockedKeys ?? [];
    await tx.contractVersion.create({ data: { contractId: draft.id, version: latest.version + 1, content: asJson(made.document), contentHash: made.contentHash, pdf: made.sealed, pdfHash: made.pdfHash, pdfSize: made.pdf.length, templateVersion: template.version, reason: 'Aditivo atualizado com os módulos atuais da licença', createdById: actor.userId } });
    const contract = await tx.contract.update({ where: { id: draft.id }, data: { currentVersion: latest.version + 1, terms: asJson(args.record(made, [...new Set([...previousHeld, ...held])])), clientName: context.client.legalName, clientCnpj: context.client.cnpj } });
    await addEvent(tx, draft.id, 'VERSION_CREATED', userWho(actor), { version: latest.version + 1, previousVersion: latest.version, addedKeys: meta.addedKeys, newMonthly: context.terms.recurring.monthly });
    return { contract, created: false, held };
  }, { timeout: 30_000 });
}

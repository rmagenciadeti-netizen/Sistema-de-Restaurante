import { randomUUID } from 'node:crypto';
import { Prisma, type Contract, type ContractSignature, type ContractVersion } from '@prisma/client';
import { prisma } from '../prisma';
import { bindingHash, buildContext, inputHash, readiness } from './context';
import { canonicalJson, hashToken, maskCpf, newToken, openBytes, openText, sealBytes, sealText, sha256Hex } from './crypto';
import { buildDocument } from './document';
import { deliver, documentMail, emailConfigured, invitationMail, staffMail } from './mailer';
import { renderContractPdf } from './pdf';
import { loadRepSecrets } from './registry';
import { getTemplate, type TemplateView } from './template';
import type { ContractContext, ContractDocument, ContractTerms } from './types';

export class ContractError extends Error {
  constructor(message: string, readonly status = 400, readonly details?: unknown) { super(message); }
}
export type Actor = { userId: string; name: string; email: string; ip: string | null };
type Tx = Prisma.TransactionClient;

// What is stored in Contract.terms: the commercial snapshot, the two hashes used to detect divergence, and (addenda) what changed.
export type AddendumRecord = { addedKeys: string[]; previousMonthly: number; effectiveDate: string; blockedKeys: string[]; source: string; reason: string | null; authorizedBy: { userId: string; name: string } | null };
export type TermsRecord = { snapshot: ContractTerms; contextHash: string; inputHash: string; addendum?: AddendumRecord };

export const termsOf = (contract: Pick<Contract, 'terms'>) => contract.terms as unknown as TermsRecord;
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const PDF_PURPOSE = 'contract-pdf';

type EventWho = { type: 'USER' | 'SIGNER' | 'SYSTEM'; userId?: string | null; label?: string | null; ip?: string | null; userAgent?: string | null };
export const userWho = (actor: Actor): EventWho => ({ type: 'USER', userId: actor.userId, label: `${actor.name} <${actor.email}>`, ip: actor.ip });
export const systemWho: EventWho = { type: 'SYSTEM', label: 'Sistema' };
export async function addEvent(db: Tx | typeof prisma, contractId: string, type: string, who: EventWho, metadata?: Record<string, unknown>, signatureId?: string | null) {
  return db.contractEvent.create({ data: { contractId, signatureId: signatureId ?? null, type, actorType: who.type, actorUserId: who.userId ?? null, actorLabel: who.label ?? null, ip: who.ip ?? null, userAgent: who.userAgent ?? null, metadata: metadata ? asJson(metadata) : undefined } });
}
const audit = (db: Tx | typeof prisma, actor: Actor, action: string, contract: Pick<Contract, 'id' | 'tenantId'>, metadata: Record<string, unknown> = {}) =>
  db.auditLog.create({ data: { tenantId: contract.tenantId, actorUserId: actor.userId, action, entityType: 'Contract', entityId: contract.id, metadata: asJson(metadata) } });

export function signingLink(token: string): string {
  const base = process.env.CONTRACT_SIGN_BASE_URL || process.env.RM_RESTAURANT_URL || process.env.RM_ADMIN_URL || 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}/assinar/${token}`;
}

// ---- Documents: one immutable version = structured content + hashes + the PDF rendered once from it. ----
export async function makeVersion(input: { kind: 'CONTRACT' | 'ADDENDUM'; number: string; version: number; issuedAt: Date; context: ContractContext; template: TemplateView; parent?: { number: string; signedAt: string | null }; addendum?: { date: string; addedKeys: string[]; previousMonthly: number } }) {
  const contextHash = bindingHash(input.context);
  const hash = inputHash(input.context, input.template, { kind: input.kind, parent: input.parent ?? null, addendum: input.addendum ?? null });
  const { document, unknownPlaceholders } = buildDocument({ ...input, contextHash, inputHash: hash, template: { key: input.template.key, version: input.template.version, clauses: input.template.clauses, settings: input.template.settings, approved: input.template.approved } });
  if (unknownPlaceholders.length) throw new ContractError(`O modelo usa campos desconhecidos: ${unknownPlaceholders.join(', ')}.`, 422);
  const pdf = await renderContractPdf(document);
  return { document, contextHash, inputHash: hash, contentHash: sha256Hex(canonicalJson(document)), pdf, pdfHash: sha256Hex(pdf), sealed: sealBytes(PDF_PURPOSE, pdf) };
}

// Reads a stored PDF back and proves it is still the same bytes that were generated.
export function readPdf(sealed: Uint8Array, expectedHash: string): Buffer {
  const failure = () => new ContractError('A integridade do documento não pôde ser comprovada (arquivo alterado ou chave diferente). O arquivo não será entregue.', 500);
  let bytes: Buffer;
  try { bytes = openBytes(PDF_PURPOSE, sealed); } catch { throw failure(); }
  if (sha256Hex(bytes) !== expectedHash) throw failure();
  return bytes;
}

function numberFor(seq: number, createdAt: Date) { return `RM-${createdAt.getUTCFullYear()}-${String(seq).padStart(6, '0')}`; }

// ---- Creating and regenerating ----
export async function createContract(actor: Actor, tenantId: string): Promise<{ contract: Contract; version: ContractVersion }> {
  const template = await getTemplate(prisma);
  const ready = await readiness(prisma, tenantId, template);
  if (!ready.ready || !ready.context) throw new ContractError('Faltam informações obrigatórias para gerar o contrato.', 422, { problems: ready.problems });
  const open = await prisma.contract.findFirst({ where: { tenantId, kind: 'CONTRACT', status: { in: ['DRAFT', 'AWAITING_SIGNATURE'] } }, select: { number: true } });
  if (open) throw new ContractError(`Já existe o contrato ${open.number} em andamento para esta empresa. Conclua ou cancele esse contrato antes de gerar outro.`, 409);
  const context = ready.context;
  return prisma.$transaction(async tx => {
    const now = new Date();
    const created = await tx.contract.create({ data: { number: `tmp-${randomUUID()}`, kind: 'CONTRACT', tenantId, title: 'Contrato de licenciamento SaaS — RM Restaurant', terms: {}, clientName: context.client.legalName, clientCnpj: context.client.cnpj, startsAt: dateOf(context.terms.validity.startsAt), endsAt: dateOf(context.terms.validity.endsAt), createdById: actor.userId } });
    const number = numberFor(created.seq, now);
    const made = await makeVersion({ kind: 'CONTRACT', number, version: 1, issuedAt: now, context, template });
    const record: TermsRecord = { snapshot: context.terms, contextHash: made.contextHash, inputHash: made.inputHash };
    const contract = await tx.contract.update({ where: { id: created.id }, data: { number, terms: asJson(record) } });
    const version = await tx.contractVersion.create({ data: { contractId: contract.id, version: 1, content: asJson(made.document), contentHash: made.contentHash, pdf: made.sealed, pdfHash: made.pdfHash, pdfSize: made.pdf.length, templateVersion: template.version, reason: 'Geração inicial', createdById: actor.userId } });
    await addEvent(tx, contract.id, 'CREATED', userWho(actor), { version: 1, templateVersion: template.version, legalReviewed: template.approved });
    await audit(tx, actor, 'CONTRACT_CREATED', contract, { number, version: 1 });
    return { contract, version };
  }, { timeout: 30_000 });
}

const dateOf = (value: string | null | undefined) => (value ? new Date(`${value}T00:00:00.000Z`) : null);
const EDITABLE: Contract['status'][] = ['DRAFT', 'EXPIRED', 'REFUSED'];

// A new version only when something the document is built from changed; otherwise the existing one is returned (same version, same document).
export async function regenerate(actor: Actor, contractId: string): Promise<{ contract: Contract; version: ContractVersion; changed: boolean }> {
  const contract = await prisma.contract.findUnique({ where: { id: contractId }, include: { parent: true } });
  if (!contract) throw new ContractError('Contrato não encontrado.', 404);
  if (!EDITABLE.includes(contract.status)) throw new ContractError(contract.status === 'SIGNED' ? 'Um contrato assinado nunca é alterado. Para mudar as condições, gere um aditivo.' : contract.status === 'AWAITING_SIGNATURE' ? 'Cancele a solicitação de assinatura antes de gerar uma nova versão.' : 'Contrato cancelado não pode ser alterado.', 409);
  const template = await getTemplate(prisma);
  const ready = await readiness(prisma, contract.tenantId, template);
  if (!ready.ready || !ready.context) throw new ContractError('Faltam informações obrigatórias para gerar o documento.', 422, { problems: ready.problems });
  const record = termsOf(contract);
  const addendum = contract.kind === 'ADDENDUM' && record.addendum ? { date: record.addendum.effectiveDate, addedKeys: record.addendum.addedKeys, previousMonthly: record.addendum.previousMonthly } : undefined;
  const parent = contract.parent ? { number: contract.parent.number, signedAt: contract.parent.signedAt?.toISOString().slice(0, 10) ?? null } : undefined;
  const latest = await prisma.contractVersion.findFirst({ where: { contractId }, orderBy: { version: 'desc' } });
  if (!latest) throw new ContractError('Contrato sem versão.', 500);
  const nextInput = inputHash(ready.context, template, { kind: contract.kind, parent: parent ?? null, addendum: addendum ?? null });
  const latestMeta = (latest.content as unknown as ContractDocument).meta;
  if (latestMeta.inputHash === nextInput) {
    if (contract.status === 'DRAFT') return { contract, version: latest, changed: false };
    // Expired or refused with nothing changed: the same version goes back to the draft state, ready to be sent again.
    const reopened = await prisma.contract.update({ where: { id: contractId }, data: { status: 'DRAFT' } });
    await addEvent(prisma, contractId, 'REOPENED', userWho(actor), { version: latest.version, previousStatus: contract.status });
    return { contract: reopened, version: latest, changed: false };
  }
  return prisma.$transaction(async tx => {
    const versionNumber = latest.version + 1; const now = new Date();
    const made = await makeVersion({ kind: contract.kind, number: contract.number, version: versionNumber, issuedAt: now, context: ready.context!, template, parent, addendum });
    const version = await tx.contractVersion.create({ data: { contractId, version: versionNumber, content: asJson(made.document), contentHash: made.contentHash, pdf: made.sealed, pdfHash: made.pdfHash, pdfSize: made.pdf.length, templateVersion: template.version, reason: 'Dados atualizados', createdById: actor.userId } });
    const next: TermsRecord = { ...record, snapshot: ready.context!.terms, contextHash: made.contextHash, inputHash: made.inputHash };
    const updated = await tx.contract.update({ where: { id: contractId }, data: { currentVersion: versionNumber, status: 'DRAFT', terms: asJson(next), clientName: ready.context!.client.legalName, clientCnpj: ready.context!.client.cnpj, ...(contract.kind === 'CONTRACT' ? { startsAt: dateOf(ready.context!.terms.validity.startsAt), endsAt: dateOf(ready.context!.terms.validity.endsAt) } : {}) } });
    await addEvent(tx, contractId, 'VERSION_CREATED', userWho(actor), { version: versionNumber, previousVersion: latest.version, templateVersion: template.version, legalReviewed: template.approved });
    await audit(tx, actor, 'CONTRACT_VERSION_CREATED', updated, { version: versionNumber });
    return { contract: updated, version, changed: true };
  }, { timeout: 30_000 });
}

// ---- Divergence: the document must reflect exactly the registered license and parties. ----
export async function divergence(contract: Contract): Promise<string | null> {
  if (contract.status === 'SIGNED') return null;
  const built = await buildContext(prisma, contract.tenantId);
  if (!built) return 'Empresa não encontrada.';
  return bindingHash(built.context) === termsOf(contract).contextHash ? null : 'A licença, os módulos, as condições comerciais ou os dados do contratante mudaram depois da geração deste documento. Gere uma nova versão para que o contrato reflita exatamente a licença cadastrada.';
}

// ---- Sending ----
type SignatureRow = ContractSignature;
export const expiryFor = (days: number, from = new Date()) => new Date(from.getTime() + days * 86_400_000);

async function emailInvitation(args: { contract: Contract; version: ContractVersion; signature: SignatureRow; template: TemplateView; reminder: boolean; actor: Actor }): Promise<{ sent: boolean; error: string | null }> {
  const { contract, version, signature, template, reminder, actor } = args;
  const link = signingLink(openText('signature-token', signature.tokenSealed));
  try {
    if (!emailConfigured()) throw new ContractError('O envio de e-mail (SMTP) não está configurado no servidor. Copie o link e envie manualmente, ou configure o SMTP.', 503);
    const pdf = readPdf(version.pdf, version.pdfHash);
    await deliver(invitationMail({ providerName: template.settings.provider.name, contractNumber: contract.number, kind: contract.kind, clientName: contract.clientName, to: signature.signerEmail, signerName: signature.signerName, link, expiresAt: signature.expiresAt, message: signature.message, pdf, reminder }));
    await prisma.contractSignature.update({ where: { id: signature.id }, data: { sendCount: { increment: 1 }, sentAt: signature.sentAt ?? new Date(), lastSentAt: new Date(), lastSendError: null } });
    await addEvent(prisma, contract.id, reminder ? 'INVITATION_RESENT' : 'INVITATION_SENT', userWho(actor), { to: signature.signerEmail, version: version.version, expiresAt: signature.expiresAt.toISOString() }, signature.id);
    return { sent: true, error: null };
  } catch (error) {
    const message = error instanceof ContractError ? error.message : 'O servidor de e-mail recusou ou não respondeu ao envio.';
    await prisma.contractSignature.update({ where: { id: signature.id }, data: { lastSendError: message.slice(0, 300) } });
    await addEvent(prisma, contract.id, 'SEND_FAILED', userWho(actor), { to: signature.signerEmail, error: message.slice(0, 300) }, signature.id);
    return { sent: false, error: message };
  }
}

export type SendOptions = { signerEmail?: string | null; validityDays?: number | null; message?: string | null };

export async function sendForSignature(actor: Actor, contractId: string, options: SendOptions = {}) {
  await expireDue();
  const contract = await prisma.contract.findUnique({ where: { id: contractId } });
  if (!contract) throw new ContractError('Contrato não encontrado.', 404);
  if (contract.status === 'AWAITING_SIGNATURE') throw new ContractError('Este documento já foi enviado e aguarda assinatura. Use Reenviar para mandar o convite de novo.', 409);
  if (!EDITABLE.includes(contract.status)) throw new ContractError(contract.status === 'SIGNED' ? 'O documento já foi assinado.' : 'Documento cancelado não pode ser enviado.', 409);
  const version = await prisma.contractVersion.findUnique({ where: { contractId_version: { contractId, version: contract.currentVersion } } });
  if (!version) throw new ContractError('Contrato sem versão.', 500);
  const template = await getTemplate(prisma);
  if (!(version.content as unknown as ContractDocument).meta.legalReviewed) throw new ContractError('Este documento foi gerado antes da aprovação jurídica do modelo (minuta). Aprove o modelo e gere uma nova versão antes de enviar.', 409);
  const ready = await readiness(prisma, contract.tenantId, template);
  if (!ready.ready || !ready.context) throw new ContractError('Faltam informações obrigatórias: o contrato não pode ser enviado.', 422, { problems: ready.problems });
  const diverged = await divergence(contract);
  if (diverged) throw new ContractError(diverged, 409, { divergence: true });
  const signerEmail = (options.signerEmail || ready.context.legalRep.email).trim().toLowerCase();
  const days = Math.min(90, Math.max(1, options.validityDays ?? template.settings.signatureValidityDays));
  const token = newToken();
  const result = await prisma.$transaction(async tx => {
    const signature = await tx.contractSignature.create({ data: {
      contractId, versionId: version.id, tokenHash: hashToken(token), tokenSealed: sealText('signature-token', token), signerName: ready.context!.legalRep.name, signerEmail,
      signerCpfMasked: maskCpf(ready.context!.legalRep.cpf), message: options.message?.trim() || null, expiresAt: expiryFor(days), createdById: actor.userId,
    } });
    const updated = await tx.contract.update({ where: { id: contractId }, data: { status: 'AWAITING_SIGNATURE', sentAt: contract.sentAt ?? new Date() } });
    await addEvent(tx, contractId, 'SENT_FOR_SIGNATURE', userWho(actor), { version: version.version, signerEmail, expiresAt: signature.expiresAt.toISOString(), validityDays: days }, signature.id);
    await audit(tx, actor, 'CONTRACT_SENT', updated, { signerEmail, version: version.version });
    return { contract: updated, signature };
  });
  const mail = await emailInvitation({ contract: result.contract, version, signature: result.signature, template, reminder: false, actor });
  return { contract: result.contract, signatureId: result.signature.id, to: signerEmail, emailSent: mail.sent, emailError: mail.error, link: signingLink(token), expiresAt: result.signature.expiresAt };
}

export async function activeRequest(contractId: string) {
  return prisma.contractSignature.findFirst({ where: { contractId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
}

// REENVIAR: a pending invitation goes out again with the same link (no duplicated contract); a signed document is sent to the registered address;
// an expired or refused one gets a new invitation on the same version.
export async function resend(actor: Actor, contractId: string, options: SendOptions & { extendDays?: number | null } = {}) {
  await expireDue();
  const contract = await prisma.contract.findUnique({ where: { id: contractId } });
  if (!contract) throw new ContractError('Contrato não encontrado.', 404);
  const template = await getTemplate(prisma);
  if (contract.status === 'EXPIRED' || contract.status === 'REFUSED') return { ...(await sendForSignature(actor, contractId, options)), mode: 'NEW_INVITATION' as const };
  if (contract.status === 'SIGNED') {
    const signature = await prisma.contractSignature.findFirst({ where: { contractId, status: 'SIGNED' }, orderBy: { signedAt: 'desc' } });
    if (!signature?.signedPdf || !signature.signedPdfHash) throw new ContractError('PDF assinado não encontrado.', 404);
    const registry = await loadRegistryEmails(contract.tenantId);
    const to = (options.signerEmail || signature.signerEmail).toLowerCase();
    try {
      await deliver(documentMail({ providerName: template.settings.provider.name, contractNumber: contract.number, kind: contract.kind, clientName: contract.clientName, to, cc: registry.finance && registry.finance !== to ? [registry.finance] : [], recipientName: signature.signerName, pdf: readPdf(signature.signedPdf, signature.signedPdfHash), signed: true }));
    } catch (error) { throw new ContractError(error instanceof Error ? error.message : 'Falha no envio do e-mail.', 503); }
    await addEvent(prisma, contractId, 'DOCUMENT_RESENT', userWho(actor), { to, signed: true }, signature.id);
    await audit(prisma, actor, 'CONTRACT_RESENT', contract, { to, signed: true });
    return { contract, mode: 'SIGNED_COPY' as const, to, emailSent: true, emailError: null, link: null, signatureId: signature.id, expiresAt: null };
  }
  if (contract.status !== 'AWAITING_SIGNATURE') throw new ContractError('Envie o documento para assinatura antes de reenviar.', 409);
  let signature = await activeRequest(contractId);
  if (!signature) throw new ContractError('Não há solicitação de assinatura ativa.', 409);
  const version = await prisma.contractVersion.findUniqueOrThrow({ where: { id: signature.versionId } });
  const data: Prisma.ContractSignatureUpdateInput = {};
  if (options.signerEmail && options.signerEmail.toLowerCase() !== signature.signerEmail) data.signerEmail = options.signerEmail.toLowerCase();
  if (options.extendDays) data.expiresAt = expiryFor(Math.min(90, Math.max(1, options.extendDays)));
  if (Object.keys(data).length) signature = await prisma.contractSignature.update({ where: { id: signature.id }, data });
  const mail = await emailInvitation({ contract, version, signature, template, reminder: true, actor });
  await audit(prisma, actor, 'CONTRACT_RESENT', contract, { to: signature.signerEmail, emailSent: mail.sent });
  return { contract, mode: 'INVITATION' as const, to: signature.signerEmail, emailSent: mail.sent, emailError: mail.error, link: signingLink(openText('signature-token', signature.tokenSealed)), signatureId: signature.id, expiresAt: signature.expiresAt };
}

async function loadRegistryEmails(tenantId: string) {
  const profile = await prisma.tenantProfile.findUnique({ where: { tenantId }, select: { financeEmail: true, legalRepEmail: true } });
  return { finance: profile?.financeEmail?.toLowerCase() ?? null, legalRep: profile?.legalRepEmail?.toLowerCase() ?? null };
}

export async function copyLink(actor: Actor, contractId: string) {
  await expireDue();
  const contract = await prisma.contract.findUnique({ where: { id: contractId } });
  if (!contract) throw new ContractError('Contrato não encontrado.', 404);
  const signature = await activeRequest(contractId);
  if (!signature || contract.status !== 'AWAITING_SIGNATURE') throw new ContractError('Não há link de assinatura ativo. Envie o documento para assinatura.', 409);
  await addEvent(prisma, contractId, 'LINK_COPIED', userWho(actor), {}, signature.id);
  return { link: signingLink(openText('signature-token', signature.tokenSealed)), expiresAt: signature.expiresAt };
}

// ---- Cancelling ----
export async function cancelRequest(actor: Actor, contractId: string, signatureId: string, reason: string) {
  await expireDue();
  const signature = await prisma.contractSignature.findFirst({ where: { id: signatureId, contractId }, include: { contract: true } });
  if (!signature) throw new ContractError('Solicitação não encontrada.', 404);
  if (signature.status !== 'PENDING') throw new ContractError('Só é possível cancelar uma solicitação que ainda aguarda assinatura.', 409);
  return prisma.$transaction(async tx => {
    const claimed = await tx.contractSignature.updateMany({ where: { id: signatureId, status: 'PENDING' }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    if (claimed.count !== 1) throw new ContractError('A solicitação já foi concluída.', 409);
    const contract = await tx.contract.update({ where: { id: contractId }, data: { status: 'DRAFT' } });
    await addEvent(tx, contractId, 'REQUEST_CANCELLED', userWho(actor), { reason }, signatureId);
    await audit(tx, actor, 'CONTRACT_REQUEST_CANCELLED', contract, { signatureId, reason });
    return contract;
  });
}

export async function cancelContract(actor: Actor, contractId: string, reason: string) {
  const contract = await prisma.contract.findUnique({ where: { id: contractId } });
  if (!contract) throw new ContractError('Contrato não encontrado.', 404);
  if (contract.status === 'SIGNED') throw new ContractError('Um documento assinado não pode ser cancelado nem alterado: ele é preservado. Formalize mudanças por aditivo.', 409);
  if (contract.status === 'CANCELLED') throw new ContractError('O documento já está cancelado.', 409);
  return prisma.$transaction(async tx => {
    await tx.contractSignature.updateMany({ where: { contractId, status: 'PENDING' }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    const updated = await tx.contract.update({ where: { id: contractId }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    await addEvent(tx, contractId, 'CANCELLED', userWho(actor), { reason, previousStatus: contract.status });
    await audit(tx, actor, 'CONTRACT_CANCELLED', updated, { reason, previousStatus: contract.status });
    return updated;
  });
}

// ---- Expiry: pending requests past their date become EXPIRED (run before any listing or public access). ----
export async function expireDue(db: Tx | typeof prisma = prisma, now = new Date()): Promise<number> {
  const due = await db.contractSignature.findMany({ where: { status: 'PENDING', expiresAt: { lt: now } }, select: { id: true, contractId: true } });
  if (due.length === 0) return 0;
  const flipped = await db.contractSignature.updateMany({ where: { id: { in: due.map(item => item.id) }, status: 'PENDING' }, data: { status: 'EXPIRED' } });
  const contractIds = [...new Set(due.map(item => item.contractId))];
  await db.contract.updateMany({ where: { id: { in: contractIds }, status: 'AWAITING_SIGNATURE' }, data: { status: 'EXPIRED' } });
  for (const item of due) await addEvent(db, item.contractId, 'EXPIRED', systemWho, { reason: 'Prazo de assinatura vencido' }, item.id);
  return flipped.count;
}

// ---- Staff notices (best effort: they never block or fail the signing). ----
export async function notifyStaff(template: TemplateView, subject: string, lines: string[], link?: string) {
  const to = template.settings.notifyEmail || process.env.MASTER_ADMIN_EMAIL;
  if (!to || !emailConfigured()) return;
  try { await deliver(staffMail({ to, providerName: template.settings.provider.name, subject, lines, link })); } catch { /* the event history already records what happened */ }
}

export { loadRepSecrets };

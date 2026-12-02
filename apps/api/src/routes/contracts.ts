import { Router, type NextFunction, type Request, type Response } from 'express';
import { ContractStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireMaster } from '../middleware/auth';
import { actorOf } from '../lib/contracts/actor';
import { syncAddendum } from '../lib/contracts/addendum';
import { clientIp } from '../lib/contracts/net';
import { contractDetail, listContracts, listEvents, listSignatures, tenantDocuments } from '../lib/contracts/queries';
import { emptyContext, KNOWN_PLACEHOLDERS, KNOWN_TOKENS } from '../lib/contracts/document';
import { cancelContract, cancelRequest, ContractError, copyLink, createContract, expireDue, readPdf, regenerate, resend, sendForSignature } from '../lib/contracts/service';
import { verifyIntegrity } from '../lib/contracts/signing';
import { approveTemplate, getTemplate, TemplateError, templateInput, updateTemplate } from '../lib/contracts/template';
import type { ContractDocument } from '../lib/contracts/types';

// Contracts, addenda and electronic signature: MASTER_ADMIN only. Documents are served after their stored hash is verified.
export const contractRoutes = Router();
contractRoutes.use(requireAuth, requireMaster);

function fail(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof ContractError) return res.status(error.status).json({ message: error.message, ...(error.details ? { details: error.details } : {}) });
  if (error instanceof TemplateError) return res.status(error.status).json({ message: error.message });
  return next(error);
}
const route = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => { try { await handler(req, res); } catch (error) { fail(error, res, next); } };
const bad = (res: Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Dados inválidos.', errors: error.flatten() });
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const dayEnd = (value: string) => new Date(`${value}T23:59:59.999Z`);
const listQuery = z.object({
  status: z.nativeEnum(ContractStatus).optional(), kind: z.enum(['CONTRACT', 'ADDENDUM']).optional(), q: z.string().trim().max(80).optional(), tenantId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

contractRoutes.get('/', route(async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return bad(res, parsed.error);
  const { from, to, ...rest } = parsed.data;
  return res.json(await listContracts({ ...rest, ...(from ? { from: new Date(`${from}T00:00:00.000Z`) } : {}), ...(to ? { to: dayEnd(to) } : {}) }));
}));

contractRoutes.get('/signatures', route(async (req, res) => {
  const parsed = listQuery.extend({ signatureStatus: z.enum(['PENDING', 'SIGNED', 'REFUSED', 'EXPIRED', 'CANCELLED']).optional(), needsResend: z.enum(['true', 'false']).optional() }).safeParse(req.query);
  if (!parsed.success) return bad(res, parsed.error);
  const { from, to, needsResend, ...rest } = parsed.data;
  return res.json(await listSignatures({ ...rest, needsResend: needsResend === 'true', ...(from ? { from: new Date(`${from}T00:00:00.000Z`) } : {}), ...(to ? { to: dayEnd(to) } : {}) }));
}));

contractRoutes.get('/events', route(async (req, res) => {
  const parsed = z.object({ contractId: z.string().uuid().optional(), tenantId: z.string().uuid().optional(), type: z.string().max(40).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) }).safeParse(req.query);
  if (!parsed.success) return bad(res, parsed.error);
  return res.json(await listEvents(parsed.data));
}));

// ---- Template (configurable; every change needs a new legal review before documents can be sent) ----
contractRoutes.get('/template', route(async (_req, res) => {
  const template = await getTemplate(prisma);
  return res.json({ template, placeholders: KNOWN_PLACEHOLDERS({ key: template.key, version: template.version, clauses: template.clauses, settings: template.settings, approved: template.approved }, emptyContext()), tokens: KNOWN_TOKENS });
}));
contractRoutes.put('/template', route(async (req, res) => {
  const parsed = templateInput.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const result = await updateTemplate(prisma, parsed.data, req.auth!.userId);
  if (result.changed) await prisma.auditLog.create({ data: { actorUserId: req.auth!.userId, action: 'CONTRACT_TEMPLATE_UPDATED', entityType: 'ContractTemplate', entityId: result.template.id, metadata: json({ version: result.template.version }) } });
  return res.json(result);
}));
contractRoutes.post('/template/approve', route(async (req, res) => {
  const parsed = z.object({ notes: z.string().trim().min(5, 'Registre quem fez a revisão jurídica (mínimo de 5 caracteres).').max(500), confirm: z.literal(true, 'Confirme que a revisão jurídica foi concluída.') }).safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const template = await approveTemplate(prisma, parsed.data.notes, req.auth!.userId);
  await prisma.auditLog.create({ data: { actorUserId: req.auth!.userId, action: 'CONTRACT_TEMPLATE_APPROVED', entityType: 'ContractTemplate', entityId: template.id, metadata: json({ version: template.version, notes: parsed.data.notes }) } });
  return res.json({ template });
}));

contractRoutes.get('/tenants/:tenantId/documents', route(async (req, res) => {
  if (!(await prisma.tenant.findUnique({ where: { id: req.params.tenantId }, select: { id: true } }))) return res.status(404).json({ message: 'Empresa não encontrada.' });
  return res.json(await tenantDocuments(req.params.tenantId));
}));

// Generates (or refreshes) the pending addendum for the modules the company has beyond its last signed document.
contractRoutes.post('/tenants/:tenantId/sync-addendum', route(async (req, res) => {
  if (!(await prisma.tenant.findUnique({ where: { id: req.params.tenantId }, select: { id: true } }))) return res.status(404).json({ message: 'Empresa não encontrada.' });
  const result = await syncAddendum({ tenantId: req.params.tenantId, actor: await actorOf(req), source: 'MANUAL', reason: 'Geração manual pelo administrador' });
  return res.status(result.status === 'ERROR' ? 422 : 200).json(result);
}));

contractRoutes.post('/', route(async (req, res) => {
  const parsed = z.object({ tenantId: z.string().uuid() }).safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  if (!(await prisma.tenant.findUnique({ where: { id: parsed.data.tenantId }, select: { id: true } }))) return res.status(404).json({ message: 'Empresa não encontrada.' });
  const { contract, version } = await createContract(await actorOf(req), parsed.data.tenantId);
  return res.status(201).json({ id: contract.id, number: contract.number, version: version.version });
}));

contractRoutes.get('/:id', route(async (req, res) => {
  const detail = await contractDetail(req.params.id);
  return detail ? res.json(detail) : res.status(404).json({ message: 'Contrato não encontrado.' });
}));

contractRoutes.post('/:id/regenerate', route(async (req, res) => {
  const result = await regenerate(await actorOf(req), req.params.id);
  return res.json({ id: result.contract.id, number: result.contract.number, version: result.version.version, changed: result.changed });
}));

// Structured content of one version (the same data the PDF was rendered from): preview, print view and history.
contractRoutes.get('/:id/document', route(async (req, res) => {
  const contract = await prisma.contract.findUnique({ where: { id: req.params.id }, select: { id: true, currentVersion: true, number: true } });
  if (!contract) return res.status(404).json({ message: 'Contrato não encontrado.' });
  const version = Number(req.query.version) || contract.currentVersion;
  const found = await prisma.contractVersion.findUnique({ where: { contractId_version: { contractId: contract.id, version } }, select: { version: true, content: true, contentHash: true, pdfHash: true, createdAt: true } });
  if (!found) return res.status(404).json({ message: 'Versão não encontrada.' });
  res.set('Cache-Control', 'no-store');
  return res.json({ number: contract.number, version: found.version, document: found.content as unknown as ContractDocument, contentHash: found.contentHash, pdfHash: found.pdfHash, createdAt: found.createdAt, isCurrent: found.version === contract.currentVersion });
}));

// PDF: the stored original of a version or, once signed, the final signed document. Never regenerated on the fly.
contractRoutes.get('/:id/pdf', route(async (req, res) => {
  const contract = await prisma.contract.findUnique({ where: { id: req.params.id }, select: { id: true, number: true, currentVersion: true } });
  if (!contract) return res.status(404).json({ message: 'Contrato não encontrado.' });
  const variant = req.query.variant === 'signed' ? 'signed' : 'original';
  const disposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';
  let bytes: Buffer; let filename: string;
  if (variant === 'signed') {
    const signature = await prisma.contractSignature.findFirst({ where: { contractId: contract.id, status: 'SIGNED' }, orderBy: { signedAt: 'desc' }, select: { signedPdf: true, signedPdfHash: true } });
    if (!signature?.signedPdf || !signature.signedPdfHash) return res.status(404).json({ message: 'Este documento ainda não foi assinado.' });
    bytes = readPdf(signature.signedPdf, signature.signedPdfHash); filename = `${contract.number}-assinado.pdf`;
  } else {
    const version = Number(req.query.version) || contract.currentVersion;
    const found = await prisma.contractVersion.findUnique({ where: { contractId_version: { contractId: contract.id, version } }, select: { pdf: true, pdfHash: true, version: true } });
    if (!found) return res.status(404).json({ message: 'Versão não encontrada.' });
    bytes = readPdf(found.pdf, found.pdfHash); filename = `${contract.number}-v${found.version}.pdf`;
  }
  await prisma.contractEvent.create({ data: { contractId: contract.id, type: disposition === 'attachment' ? 'PDF_DOWNLOADED' : 'PDF_VIEWED', actorType: 'USER', actorUserId: req.auth!.userId, ip: clientIp(req), metadata: json({ variant }) } });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${disposition}; filename="${filename}"`, 'Cache-Control': 'no-store', 'Content-Length': String(bytes.length) });
  return res.send(bytes);
}));

const sendInput = z.object({ signerEmail: z.string().trim().toLowerCase().email('E-mail inválido').max(160).optional(), validityDays: z.number().int().min(1).max(90).optional(), message: z.string().trim().max(500).optional() });
contractRoutes.post('/:id/send', route(async (req, res) => {
  const parsed = sendInput.safeParse(req.body ?? {});
  if (!parsed.success) return bad(res, parsed.error);
  const result = await sendForSignature(await actorOf(req), req.params.id, parsed.data);
  return res.status(201).json({ id: result.contract.id, status: result.contract.status, signatureId: result.signatureId, to: result.to, emailSent: result.emailSent, emailError: result.emailError, link: result.link, expiresAt: result.expiresAt });
}));

contractRoutes.post('/:id/resend', route(async (req, res) => {
  const parsed = sendInput.extend({ extendDays: z.number().int().min(1).max(90).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return bad(res, parsed.error);
  const result = await resend(await actorOf(req), req.params.id, parsed.data);
  return res.json({ id: result.contract.id, mode: result.mode, to: result.to, emailSent: result.emailSent, emailError: result.emailError, link: result.link, signatureId: result.signatureId, expiresAt: result.expiresAt });
}));

contractRoutes.post('/:id/copy-link', route(async (req, res) => res.json(await copyLink(await actorOf(req), req.params.id))));

const reason = z.object({ reason: z.string().trim().min(3, 'Informe o motivo (mínimo de 3 caracteres).').max(300) });
contractRoutes.post('/:id/cancel', route(async (req, res) => {
  const parsed = reason.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const contract = await cancelContract(await actorOf(req), req.params.id, parsed.data.reason);
  return res.json({ id: contract.id, status: contract.status });
}));
contractRoutes.post('/:id/signatures/:signatureId/cancel', route(async (req, res) => {
  const parsed = reason.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const contract = await cancelRequest(await actorOf(req), req.params.id, req.params.signatureId, parsed.data.reason);
  return res.json({ id: contract.id, status: contract.status });
}));

contractRoutes.get('/:id/verify', route(async (req, res) => { await expireDue(); return res.json(await verifyIntegrity(req.params.id)); }));

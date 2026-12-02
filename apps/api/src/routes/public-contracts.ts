import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { clientIp, networkOf } from '../lib/contracts/net';
import { ContractError } from '../lib/contracts/service';
import { publicPdf, publicView, refuse, requestCode, sign } from '../lib/contracts/signing';

// Public signing endpoints: no session, the individual token in the path is the credential. Nothing here is cached or indexed.
export const publicContractRoutes = Router();
publicContractRoutes.use((_req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }); next(); });

const ctxOf = (req: Request) => ({ ...networkOf(req), ip: clientIp(req), userAgent: req.get('user-agent') ?? null });
const route = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { await handler(req, res); } catch (error) {
    if (error instanceof ContractError) return res.status(error.status).json({ message: error.message, ...(error.details && typeof error.details === 'object' ? error.details : {}) });
    return next(error);
  }
};

publicContractRoutes.get('/:token', route(async (req, res) => res.json(await publicView(req.params.token, ctxOf(req)))));

publicContractRoutes.get('/:token/pdf', route(async (req, res) => {
  const { bytes, filename } = await publicPdf(req.params.token);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${filename}"`, 'Content-Length': String(bytes.length) });
  return res.send(bytes);
}));

publicContractRoutes.post('/:token/code', route(async (req, res) => res.json(await requestCode(req.params.token, ctxOf(req)))));

publicContractRoutes.post('/:token/sign', route(async (req, res) => {
  const parsed = z.object({ fullName: z.string().trim().min(3).max(160), cpf: z.string().trim().min(11).max(20), code: z.string().trim().min(6).max(6), acceptTerms: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Preencha o nome completo, o CPF, o código recebido e aceite os termos.' });
  const result = await sign(req.params.token, parsed.data, ctxOf(req));
  return res.json({ signed: true, signedAt: result.signedAt, signatureHash: result.signatureHash, documentHash: result.documentHash, copySent: result.copySent });
}));

publicContractRoutes.post('/:token/refuse', route(async (req, res) => {
  const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Informe o motivo da recusa (de 5 a 500 caracteres).' });
  return res.json(await refuse(req.params.token, parsed.data.reason, ctxOf(req)));
}));

import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

// Error with an HTTP status and a stable `code` the screens can react to (e.g. GROUP_HAS_USERS asks for a destination group).
export class AccessError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}
type Handler = (req: Request, res: Response) => Promise<unknown>;
export const guard = (handler: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try { await handler(req, res); } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ message: error.message, code: error.code, ...error.extra });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ message: 'Já existe um registro com estes dados.', code: 'DUPLICATE' });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') return res.status(409).json({ message: 'Este item está em uso por outro registro. Atualize a tela e tente novamente.', code: 'IN_USE' });
    if (error instanceof z.ZodError) return res.status(400).json({ message: error.issues[0]?.message ?? 'Dados inválidos.', code: 'VALIDATION', errors: error.flatten() });
    return next(error);
  }
};
export const parse = <T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> => {
  const result = schema.safeParse(data);
  if (!result.success) throw new AccessError(400, 'VALIDATION', result.error.issues[0]?.message ?? 'Dados inválidos.', { errors: result.error.flatten() });
  return result.data;
};

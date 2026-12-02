import type { Request } from 'express';
import { prisma } from '../prisma';
import { clientIp } from './net';
import type { Actor } from './service';

// The administrator behind a request, for the contract history and the audit log.
export async function actorOf(req: Request): Promise<Actor> {
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true, email: true } });
  return { userId: req.auth!.userId, name: user?.name ?? 'Administrador', email: user?.email ?? '', ip: clientIp(req) };
}

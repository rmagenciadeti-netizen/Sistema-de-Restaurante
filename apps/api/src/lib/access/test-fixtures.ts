import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { UserRole } from '@prisma/client';
import { prisma } from '../prisma';
import { signAccessToken } from '../../middleware/auth';
import { ensureModuleCatalogOnce } from '../module-catalog';

// Fixtures of the access integration suites (RUN_DB_TESTS=1, migrated PostgreSQL). Everything is fictitious and removed by `world.cleanup()`.
export const sfx = () => randomBytes(4).toString('hex');
export type Reply = { status: number; body: any; headers: Headers; text: string };

export async function startApi() {
  process.env.JWT_SECRET = 'f'.repeat(32); process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64'); process.env.FISCAL_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.RM_RESTAURANT_URL = 'https://r.example'; process.env.RM_ADMIN_URL = 'https://a.example'; process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../../index');
  const server: Server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    if ((response.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status, body: null, headers: response.headers, text: '' };
    }
    const text = await response.text(); let parsed: any = null; try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body: parsed, headers: response.headers, text };
  };
  return { app, server, base, call, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

export type TestUser = { id: string; token: string; role: UserRole; email: string };
export type World = Awaited<ReturnType<typeof createWorld>>;

// One restaurant with two units; `user(...)` adds people (a role, optionally a group and a unit) and returns their token.
export async function createWorld(label: string, options: { units?: number; license?: boolean } = {}) {
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${id}`, status: 'ACTIVE' } });
  // Production provisions the RM Central de Comando at boot for every eligible tenant (index.ts →
  // ensureCommandCenterGrants): grant + audited bookkeeping. The fixture mirrors exactly that, so a test world
  // behaves like a restaurant that exists after a deploy (a world without the grant would make the module gate
  // answer a naked 403 before the access engine — the state a tenant created after the boot would be in).
  try {
    await ensureModuleCatalogOnce();
    await prisma.tenantModule.create({ data: { tenantId: tenant.id, moduleKey: 'command-center', source: 'PLAN', free: true } });
    await prisma.auditLog.create({ data: { tenantId: tenant.id, action: 'COMMAND_CENTER_AUTO_GRANT', entityType: 'TenantModule', entityId: 'command-center', metadata: { moduleKey: 'command-center', reason: 'provisioning' } } });
  } catch { /* module provisioning stays best-effort in fixtures */ }
  const units = [];
  for (let index = 0; index < (options.units ?? 2); index++) units.push(await prisma.unit.create({ data: { tenantId: tenant.id, name: `Unidade ${index + 1}`, code: `U${index + 1}-${id}` } }));
  const created: string[] = [];
  const user = async (name: string, role: UserRole, extra: { unitId?: string | null; permissionGroupId?: string | null; status?: 'ACTIVE' | 'INACTIVE' } = {}): Promise<TestUser> => {
    const email = `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}-${sfx()}@test.local`;
    const row = await prisma.user.create({ data: { tenantId: tenant.id, name, email, passwordHash: 'x', role, unitId: extra.unitId ?? null, permissionGroupId: extra.permissionGroupId ?? null, ...(extra.status ? { status: extra.status } : {}) } });
    created.push(row.id);
    return { id: row.id, email, role, token: signAccessToken({ userId: row.id, tenantId: tenant.id, unitId: extra.unitId ?? null, role }) };
  };
  const tokenOf = (row: { id: string; role: UserRole; unitId?: string | null }) => signAccessToken({ userId: row.id, tenantId: tenant.id, unitId: row.unitId ?? null, role: row.role });
  const cleanup = async () => {
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.cashSession.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.permissionChangeLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.user.updateMany({ where: { tenantId: tenant.id }, data: { permissionGroupId: null } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
  };
  return { id, tenant, units, user, tokenOf, cleanup, created };
}

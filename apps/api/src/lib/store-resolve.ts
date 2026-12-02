import { prisma } from './prisma';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The restaurant (and the unit that sells online) behind a public store link; null when the link does not exist or the account is not live.
export async function resolveStore(slug: string, requestedUnitId?: string) {
  if (slug.length > 100 || !SLUG.test(slug)) return null;
  const tenant = await prisma.tenant.findUnique({ where: { slug }, select: { id: true, name: true, slug: true, status: true } });
  if (!tenant || !['ACTIVE', 'TRIAL'].includes(tenant.status)) return null;
  const unit = await prisma.unit.findFirst({ where: { tenantId: tenant.id, status: 'ACTIVE', ...(requestedUnitId ? { id: requestedUnitId } : {}) }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
  return unit ? { tenant, unit } : null;
}

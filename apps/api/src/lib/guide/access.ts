import { prisma } from '../prisma';
import { effectiveModules, globallyBlockedModules } from '../licensing';

// Modules the company really has (license grants minus anything blocked, for the company or globally). null = no license row: everything is open.
// Shared by the teaching guide and the RM Assistente so a lesson always says the same thing about the plan.
export async function enabledModulesOf(tenantId: string): Promise<string[] | null> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { license: true } });
  if (!tenant?.license) return null;
  const grants = await prisma.tenantModule.findMany({ where: { tenantId }, select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } });
  const blocked = await globallyBlockedModules(async () => (await prisma.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key));
  return effectiveModules(grants, blocked);
}

import type { UserRole } from '@prisma/client';

// Profile (Perfil = the user's function) and permission group are chosen together. The rules, in one place and without I/O:
//   - ADMIN is the profile of the full-access group (Administrador) and of nobody else;
//   - choosing only a group gives the user that group's base profile; choosing only a profile gives the user the standard group of that profile;
//   - changing only the profile of someone in a custom group keeps the group (the profile is just the function), someone in a standard group follows the new profile;
//   - a user without a standard group for the profile (Colaborador) must be given a group.
export type AssignableGroup = { id: string; fullAccess: boolean; active: boolean; baseRole: UserRole | string };
export type AssignmentInput = {
  current?: { role: UserRole | string; group: (AssignableGroup & { systemKey: string | null }) | null };
  role?: UserRole | string; groupId?: string | null;
  groups: ReadonlyMap<string, AssignableGroup>; standardByRole: ReadonlyMap<string, AssignableGroup>;
};
export type AssignmentResult = { ok: true; role: UserRole; groupId: string | null; group: AssignableGroup | null } | { ok: false; code: string; message: string };

export function resolveAssignment(input: AssignmentInput): AssignmentResult {
  const fail = (code: string, message: string): AssignmentResult => ({ ok: false, code, message });
  const { current, groups, standardByRole } = input;
  let group: AssignableGroup | null | undefined;
  if (input.groupId !== undefined) {
    if (input.groupId === null) group = null;
    else {
      group = groups.get(input.groupId);
      if (!group) return fail('GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
      if (!group.active) return fail('GROUP_INACTIVE', 'Este grupo está desativado. Escolha outro grupo.');
    }
  }
  const role = input.role;
  if (group === undefined) {
    if (role === undefined) {
      if (!current) return fail('PROFILE_REQUIRED', 'Informe o perfil ou o grupo de permissões do usuário.');
      return { ok: true, role: current.role as UserRole, groupId: current.group?.id ?? null, group: current.group };
    }
    if (role === current?.role) group = current.group;
    else if (role === 'ADMIN') group = standardByRole.get('ADMIN') ?? null;
    else if (current?.group && !isStandard(current.group, standardByRole)) group = current.group;
    else group = standardByRole.get(role as string) ?? null;
  } else if (group === null) group = (role !== undefined ? standardByRole.get(role as string) : undefined) ?? null;

  let finalRole = (role ?? (group ? group.baseRole : current?.role ?? 'STAFF')) as string;
  if (group?.fullAccess) finalRole = 'ADMIN';
  else if (finalRole === 'ADMIN') return fail('ADMIN_GROUP_REQUIRED', 'O perfil Administrador pertence somente ao grupo Administrador.');
  if (!group && !standardByRole.has(finalRole)) return fail('GROUP_REQUIRED', 'Escolha um grupo de permissões para este usuário.');
  const resolved = group ?? standardByRole.get(finalRole) ?? null;
  return { ok: true, role: finalRole as UserRole, groupId: resolved?.id ?? null, group: resolved };
}

const isStandard = (group: { id: string }, standardByRole: ReadonlyMap<string, AssignableGroup>) => [...standardByRole.values()].some(item => item.id === group.id);

// A group may limit its users to their own unit or to selected units; a user that does not fit cannot be put (or kept) in it.
export type UnitScopeGroup = { unitScope: 'ALL_UNITS' | 'OWN_UNIT' | 'SELECTED_UNITS'; unitIds: readonly string[] };
export function unitScopeProblem(group: UnitScopeGroup, user: { unitId: string | null }): string | null {
  if (group.unitScope === 'OWN_UNIT' && !user.unitId) return 'Este grupo só acessa a própria unidade: vincule o usuário a uma unidade.';
  if (group.unitScope === 'SELECTED_UNITS') {
    if (group.unitIds.length === 0) return 'Este grupo não tem unidades liberadas.';
    if (user.unitId && !group.unitIds.includes(user.unitId)) return 'A unidade do usuário não está entre as unidades liberadas para o grupo.';
  }
  return null;
}

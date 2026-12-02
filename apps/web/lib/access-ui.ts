import { ApiError, errorMessage } from './api';
import type { AccessGroup, CatalogNode, EffectivePermission, UnitScope } from './types-access';

// Pure helpers of the users / groups / permissions screens (kept apart from the components so they can be tested without rendering).

// ---- Labels -------------------------------------------------------------------------------------------------------------------------------------------

export const roleLabels: Record<string, string> = {
  ADMIN: 'Administrador', MANAGER: 'Gerente', SUPERVISOR: 'Supervisor', CASHIER: 'Caixa', WAITER: 'Garçom', KITCHEN: 'Cozinha', DELIVERY: 'Entregador', FINANCE: 'Financeiro', SUPPORT: 'Suporte', STAFF: 'Funcionário',
};
// Profiles a custom group can be based on (the Administrador profile belongs only to the Administrador group).
export const customRoles = Object.keys(roleLabels).filter(role => role !== 'ADMIN');
export const statusLabels: Record<string, string> = { ACTIVE: 'Ativo', INACTIVE: 'Inativo', BLOCKED: 'Bloqueado' };
export const unitScopeLabels: Record<UnitScope, string> = { ALL_UNITS: 'Todas as unidades', OWN_UNIT: 'Somente a própria unidade', SELECTED_UNITS: 'Unidades selecionadas' };
export const unitScopeHints: Record<UnitScope, string> = {
  ALL_UNITS: 'Opera em qualquer unidade do restaurante.',
  OWN_UNIT: 'Só enxerga e opera a unidade em que o usuário está vinculado (exige usuário com unidade).',
  SELECTED_UNITS: 'Opera apenas nas unidades marcadas; sem unidade própria, o usuário escolhe em qual trabalha.',
};
export const groupColors = ['#C9A227', '#2563EB', '#7C3AED', '#059669', '#D97706', '#DC2626', '#0891B2', '#16A34A', '#64748B', '#DB2777'];
export const groupIcons = ['👑', '🧭', '🔎', '💳', '🍽️', '👨‍🍳', '🛵', '💵', '🎧', '📦', '🛒', '📊', '🧾', '🔐', '⭐', '👥'];

export const historyActionLabels: Record<string, string> = {
  GROUP_CREATED: 'Grupo criado', GROUP_DUPLICATED: 'Grupo duplicado', GROUP_UPDATED: 'Dados do grupo alterados', GROUP_DELETED: 'Grupo excluído',
  GROUP_PERMISSIONS_UPDATED: 'Permissões do grupo alteradas', GROUP_PERMISSIONS_RESTORED: 'Permissões restauradas ao padrão', GROUP_PERMISSIONS_COPIED: 'Permissões copiadas de outro grupo',
  GROUP_PERMISSION_GRANTED: 'Permissão liberada ao grupo', GROUP_PERMISSION_REVOKED: 'Permissão retirada do grupo',
  USER_CREATED: 'Usuário criado', USER_DELETED: 'Usuário excluído', USER_GROUP_CHANGED: 'Grupo do usuário alterado', USER_PROFILE_CHANGED: 'Perfil do usuário alterado', USER_STATUS_CHANGED: 'Situação do usuário alterada',
  USER_UNIT_CHANGED: 'Unidade do usuário alterada', USER_PERMISSION_GRANTED: 'Exceção: permissão liberada', USER_PERMISSION_DENIED: 'Exceção: permissão retirada', USER_PERMISSION_RESET: 'Exceção removida (volta a herdar)',
  USER_SESSIONS_REVOKED: 'Sessões do usuário encerradas',
};
const valueLabels: Record<string, string> = { ALLOWED: 'Permitido', DENIED: 'Negado', GRANT: 'Liberada', DENY: 'Retirada', INHERITED: 'Herdada do grupo', ...statusLabels, ...roleLabels };
export const historyValue = (value: string | null | undefined): string => (value ? valueLabels[value] ?? value : '—');
export const historyFieldLabels: Record<string, string> = { name: 'Nome', description: 'Descrição', color: 'Cor', icon: 'Ícone', baseRole: 'Perfil base', active: 'Ativo', unitScope: 'Alcance de unidades', crossUnitRead: 'Consultar outras unidades', consolidatedReports: 'Relatórios consolidados', unitIds: 'Unidades', group: 'Grupo', role: 'Perfil', status: 'Situação', unit: 'Unidade', sessions: 'Sessões', user: 'Usuário' };

// ---- Messages -----------------------------------------------------------------------------------------------------------------------------------------

// Messages of the older user routes (English) and of the access API, as the people who run the restaurant should read them.
const knownMessages: Record<string, string> = {
  'Only administrators can grant this role': 'Você só pode atribuir grupos com permissões menores que as suas.',
  'Only administrators can change this account': 'Você não tem autoridade para alterar esta conta: ela tem permissões iguais ou superiores às suas.',
  'Unit access denied': 'Você não tem acesso a esta unidade.',
  'User not found': 'Usuário não encontrado.',
  'Validation failed': 'Confira os campos informados.',
  'License user limit reached': 'O limite de usuários da licença foi atingido.',
  'Unit does not belong to this tenant': 'A unidade escolhida não pertence a este restaurante.',
  'Active employee not found in your scope': 'Funcionário ativo não encontrado.',
  'You cannot change your own role, status or unit': 'Você não pode alterar o seu próprio grupo, perfil, situação ou unidade.',
  'Insufficient permissions': 'Seu perfil não tem permissão para esta ação.',
};

// Readable text of a failed call on these screens: the access API already answers in Portuguese; field errors of the user form are listed.
export function accessErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const errors = error.payload.errors as { formErrors?: string[]; fieldErrors?: Record<string, string[]> } | undefined;
    const details = [...(errors?.formErrors ?? []), ...Object.entries(errors?.fieldErrors ?? {}).map(([field, list]) => `${field}: ${list.join(', ')}`)];
    if (details.length > 0) return `Confira os campos: ${details.join(' · ')}`;
    if (error.payload.code === 'ESCALATION' && Array.isArray(error.payload.missing) && error.payload.missing.length > 0) return `${error.message} Faltam: ${(error.payload.missing as string[]).slice(0, 5).join(', ')}${error.payload.missing.length > 5 ? '…' : ''}`;
    return knownMessages[error.message] ?? error.message ?? fallback;
  }
  return errorMessage(error, fallback);
}
export const errorCode = (error: unknown): string | null => (error instanceof ApiError && typeof error.payload.code === 'string' ? error.payload.code : null);

// ---- Permission tree ----------------------------------------------------------------------------------------------------------------------------------

const keysCache = new WeakMap<CatalogNode, string[]>();
// Every permission key below a node (module, menu or feature), in catalog order.
export function permissionsOf(node: CatalogNode): string[] {
  const hit = keysCache.get(node);
  if (hit) return hit;
  const keys = [...(node.feature?.actions.map(action => action.key) ?? []), ...node.children.flatMap(permissionsOf)];
  keysCache.set(node, keys);
  return keys;
}
export const allPermissions = (modules: CatalogNode[]): string[] => modules.flatMap(permissionsOf);

export type Check = 'all' | 'some' | 'none';
// `locked` = permissions the editor cannot give (the signed-in user does not hold them): they never count as "missing" for a branch.
type Locked = (key: string) => boolean;
const nobody: Locked = () => false;
export function checkState(node: CatalogNode, selected: ReadonlySet<string>, locked: Locked = nobody): Check {
  let total = 0; let on = 0;
  for (const key of permissionsOf(node)) {
    if (locked(key) && !selected.has(key)) continue;
    total += 1;
    if (selected.has(key)) on += 1;
  }
  return on === 0 ? 'none' : on === total ? 'all' : 'some';
}
export const countSelected = (node: CatalogNode, selected: ReadonlySet<string>): number => permissionsOf(node).reduce((total, key) => total + (selected.has(key) ? 1 : 0), 0);

// Turns a whole branch on or off; permissions the editor cannot give are never added.
export function setNode(selected: ReadonlySet<string>, node: CatalogNode, on: boolean, locked: Locked = nobody): Set<string> {
  const next = new Set(selected);
  for (const key of permissionsOf(node)) { if (!on) next.delete(key); else if (!locked(key)) next.add(key); }
  return next;
}
// "Somente visualização": inside the branch only the read actions (view, query) stay allowed.
export function setReadOnly(selected: ReadonlySet<string>, node: CatalogNode, readActions: readonly string[], locked: Locked = nobody): Set<string> {
  const next = new Set(selected);
  const read = new Set<string>();
  const collect = (current: CatalogNode) => { current.feature?.actions.forEach(action => { if (readActions.includes(action.action)) read.add(action.key); }); current.children.forEach(collect); };
  collect(node);
  for (const key of permissionsOf(node)) { if (!read.has(key)) next.delete(key); else if (!locked(key)) next.add(key); }
  return next;
}
export function setKey(selected: ReadonlySet<string>, key: string, on: boolean): Set<string> {
  const next = new Set(selected);
  if (on) next.add(key); else next.delete(key);
  return next;
}

export const normalizeText = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
// Keeps the branches that match the search (by menu, feature, description or action name); a matching parent keeps everything below it.
export function filterTree(nodes: CatalogNode[], needle: string): CatalogNode[] {
  const text = normalizeText(needle);
  if (!text) return nodes;
  const matches = (node: CatalogNode) => normalizeText(node.label).includes(text) || Boolean(node.feature && (normalizeText(node.feature.description ?? '').includes(text) || node.feature.actions.some(action => normalizeText(`${action.label} ${action.hint ?? ''}`).includes(text))));
  const prune = (node: CatalogNode): CatalogNode | null => {
    if (normalizeText(node.label).includes(text) && node.children.length > 0) return node;
    const children = node.children.map(prune).filter((child): child is CatalogNode => child !== null);
    if (children.length > 0) return { ...node, children };
    return matches(node) ? { ...node, children: [] } : null;
  };
  return nodes.map(prune).filter((node): node is CatalogNode => node !== null);
}

// Permissions a feature depends on (to be useful) that are not selected: shown as a suggestion, never forced.
export function unmetRequirements(node: CatalogNode, selected: ReadonlySet<string>): string[] {
  const feature = node.feature;
  if (!feature || feature.requires.length === 0 || !feature.actions.some(action => selected.has(action.key))) return [];
  return feature.requires.filter(key => !selected.has(key));
}

export function diffSets(before: ReadonlySet<string>, after: ReadonlySet<string>): { added: string[]; removed: string[] } {
  return { added: Array.from(after).filter(key => !before.has(key)), removed: Array.from(before).filter(key => !after.has(key)) };
}
export const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && Array.from(a).every(key => b.has(key));

// ---- Individual exceptions ----------------------------------------------------------------------------------------------------------------------------

// What the group alone gives (an exception that takes a permission away does not change what the group has).
export function groupBaseline(permissions: EffectivePermission[]): Set<string> {
  return new Set(permissions.filter(item => item.source === 'GROUP' || item.source === 'USER_DENY' || item.source === 'FULL_ACCESS').map(item => item.key));
}
export const effectiveSet = (permissions: EffectivePermission[]): Set<string> => new Set(permissions.filter(item => item.allowed).map(item => item.key));
// The exceptions that turn the group's permissions into the desired ones: extra permissions are grants, missing ones are denies.
export function overridesFor(baseline: ReadonlySet<string>, desired: ReadonlySet<string>, keys: readonly string[]): { grants: string[]; denies: string[] } {
  const grants: string[] = []; const denies: string[] = [];
  for (const key of keys) {
    const wanted = desired.has(key); const has = baseline.has(key);
    if (wanted && !has) grants.push(key); else if (!wanted && has) denies.push(key);
  }
  return { grants, denies };
}

// ---- Dates --------------------------------------------------------------------------------------------------------------------------------------------

export function relativeTime(value: string | null | undefined, now = Date.now()): string {
  if (!value) return 'Nunca acessou';
  const minutes = Math.floor((now - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return 'agora mesmo';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `há ${days} dia${days > 1 ? 's' : ''}` : new Date(value).toLocaleDateString('pt-BR');
}

// ---- Group form ---------------------------------------------------------------------------------------------------------------------------------------

export type GroupFormValues = {
  name: string; description: string; color: string; icon: string; baseRole: string; active: boolean;
  unitScope: UnitScope; crossUnitRead: boolean; consolidatedReports: boolean; unitIds: string[]; copyFromGroupId: string;
};
export const emptyGroupValues: GroupFormValues = { name: '', description: '', color: groupColors[1], icon: groupIcons[13], baseRole: 'STAFF', active: true, unitScope: 'ALL_UNITS', crossUnitRead: false, consolidatedReports: false, unitIds: [], copyFromGroupId: '' };
export const valuesOf = (group: AccessGroup): GroupFormValues => ({
  name: group.name, description: group.description ?? '', color: group.color ?? groupColors[0], icon: group.icon ?? groupIcons[0], baseRole: group.baseRole, active: group.active,
  unitScope: group.unitScope, crossUnitRead: group.crossUnitRead, consolidatedReports: group.consolidatedReports, unitIds: [...group.unitIds], copyFromGroupId: '',
});
const sortedIds = (ids: string[]) => Array.from(new Set(ids)).sort();

// Body of POST /access/groups.
export function createBodyOf(values: GroupFormValues) {
  const selected = values.unitScope === 'SELECTED_UNITS';
  return {
    name: values.name.trim(), description: values.description.trim() || null, color: values.color, icon: values.icon || null, baseRole: values.baseRole,
    unitScope: values.unitScope, crossUnitRead: values.crossUnitRead, consolidatedReports: values.consolidatedReports, unitIds: selected ? sortedIds(values.unitIds) : [],
    ...(values.copyFromGroupId ? { copyFromGroupId: values.copyFromGroupId } : {}),
  };
}
// Body of PATCH /access/groups/:id: only what changed (the full-access group accepts no access or unit settings, standard groups keep their base profile) plus the version the screen saw.
export function patchOf(group: AccessGroup, values: GroupFormValues): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const name = values.name.trim(); const description = values.description.trim() || null;
  if (name !== group.name) body.name = name;
  if (description !== (group.description ?? null)) body.description = description;
  if (values.color !== (group.color ?? groupColors[0])) body.color = values.color;
  if (values.icon !== (group.icon ?? groupIcons[0])) body.icon = values.icon || null;
  if (!group.fullAccess) {
    if (!group.systemKey && values.baseRole !== group.baseRole) body.baseRole = values.baseRole;
    if (values.active !== group.active) body.active = values.active;
    const ids = values.unitScope === 'SELECTED_UNITS' ? sortedIds(values.unitIds) : [];
    if (values.unitScope !== group.unitScope) body.unitScope = values.unitScope;
    if (values.crossUnitRead !== group.crossUnitRead) body.crossUnitRead = values.crossUnitRead;
    if (values.consolidatedReports !== group.consolidatedReports) body.consolidatedReports = values.consolidatedReports;
    if (JSON.stringify(ids) !== JSON.stringify(sortedIds(group.unitIds))) body.unitIds = ids;
  }
  return Object.keys(body).length > 0 ? { ...body, expectedVersion: group.version } : {};
}

// ---- User form: profile and group move together ---------------------------------------------------------------------------------------------------------

export type Assignment = { role: string; groupId: string };
type Assignable = Pick<AccessGroup, 'id' | 'systemKey' | 'baseRole' | 'fullAccess'>;
// Choosing a group sets the profile that goes with it; choosing a profile moves the user to that profile's standard group, unless they are in a custom group (the profile
// is independent there). The Administrador profile and the Administrador group always go together. An empty group means "choose a custom group" (e.g. profile Funcionário).
export function coupleAssignment(groups: Assignable[], current: Assignment, change: Partial<Assignment>): Assignment {
  const byId = new Map(groups.map(group => [group.id, group]));
  if (change.groupId !== undefined) {
    const group = byId.get(change.groupId);
    return group ? { groupId: group.id, role: group.fullAccess ? 'ADMIN' : group.baseRole } : { ...current, groupId: change.groupId };
  }
  if (change.role === undefined) return current;
  const role = change.role; const group = byId.get(current.groupId);
  if (role === 'ADMIN') return { role, groupId: groups.find(item => item.fullAccess)?.id ?? current.groupId };
  if (group && !group.fullAccess && !group.systemKey) return { role, groupId: group.id };
  return { role, groupId: groups.find(item => item.systemKey === role)?.id ?? '' };
}

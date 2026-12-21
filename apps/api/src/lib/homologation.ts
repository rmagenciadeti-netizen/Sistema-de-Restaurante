// Homologação de módulos e produtos — pure state machine of the master-admin flow (see routes/homologations.ts).
// The states and transitions are the contract: nothing reaches the database outside these rules, and every action
// carries the justification the audit trail requires. Unit-tested without a database.

export type HomologationStatus = 'IN_DEVELOPMENT' | 'AWAITING_HOMOLOGATION' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'PUBLISHED' | 'SUSPENDED';

export const HOMOLOGATION_STATUS_LABEL: Record<HomologationStatus, string> = {
  IN_DEVELOPMENT: 'Em desenvolvimento',
  AWAITING_HOMOLOGATION: 'Aguardando homologação',
  IN_REVIEW: 'Em análise',
  APPROVED: 'Aprovado',
  REJECTED: 'Reprovado',
  PUBLISHED: 'Publicado',
  SUSPENDED: 'Suspenso',
};

export type HomologationAction = 'submit' | 'start-review' | 'approve' | 'reject' | 'request-changes' | 'reanalyze' | 'publish' | 'suspend' | 'reactivate';

export const HOMOLOGATION_ACTION_LABEL: Record<HomologationAction, string> = {
  submit: 'Solicitar homologação',
  'start-review': 'Iniciar análise',
  approve: 'Aprovar homologação',
  reject: 'Reprovar',
  'request-changes': 'Solicitar correções',
  reanalyze: 'Reanalisar',
  publish: 'Publicar no catálogo',
  suspend: 'Suspender',
  reactivate: 'Reativar',
};

// The allowed transitions. request-changes returns the module to "Aguardando homologação" (the corrections must be
// submitted again); reanalyze reopens APPROVED/REJECTED/PUBLISHED/SUSPENDED flows when something new must be checked.
export const HOMOLOGATION_TRANSITIONS: Record<HomologationStatus, Partial<Record<HomologationAction, HomologationStatus>>> = {
  IN_DEVELOPMENT: { submit: 'AWAITING_HOMOLOGATION' },
  AWAITING_HOMOLOGATION: { 'start-review': 'IN_REVIEW' },
  IN_REVIEW: { approve: 'APPROVED', reject: 'REJECTED', 'request-changes': 'AWAITING_HOMOLOGATION' },
  APPROVED: { publish: 'PUBLISHED', reanalyze: 'IN_REVIEW' },
  REJECTED: { reanalyze: 'IN_REVIEW' },
  PUBLISHED: { suspend: 'SUSPENDED', reanalyze: 'IN_REVIEW' },
  SUSPENDED: { reactivate: 'PUBLISHED', reanalyze: 'IN_REVIEW' },
};

// Actions that require a written justification (reject always; request-changes carries the corrections asked).
export const JUSTIFIED_ACTIONS: readonly HomologationAction[] = ['reject', 'request-changes', 'suspend'];

// Returns the error message when the action is not allowed from this status, or null when it is.
export function transitionProblem(status: HomologationStatus, action: HomologationAction): string | null {
  if (!(action in HOMOLOGATION_ACTION_LABEL)) return `Ação de homologação desconhecida: ${action}`;
  const next = HOMOLOGATION_TRANSITIONS[status][action];
  if (!next) return `Ação "${HOMOLOGATION_ACTION_LABEL[action]}" não é permitida com o módulo em "${HOMOLOGATION_STATUS_LABEL[status]}"`;
  return null;
}

export const nextStatus = (status: HomologationStatus, action: HomologationAction): HomologationStatus | null => HOMOLOGATION_TRANSITIONS[status][action] ?? null;

// Statuses that let a company contract the module: only a PUBLISHED module is sellable (the catalog check uses this).
export const SELLABLE_STATUSES: readonly HomologationStatus[] = ['PUBLISHED'];

// The snapshot a publish writes onto the commercial catalog row (SaaSModule), so the panel and the storefronts
// show the homologated description instead of a draft one.
export type PublicationSnapshot = { name: string; description: string; category: string; icon: string; status: 'ACTIVE' };
export const publicationSnapshot = (module: { name: string; description: string; category: string; icon: string }): PublicationSnapshot =>
  ({ name: module.name, description: module.description, category: module.category, icon: module.icon, status: 'ACTIVE' });

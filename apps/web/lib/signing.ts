import { API_BASE, ApiError } from './api';
import { digitsOnly, isValidCpf } from './contracts';
import type { ContractStatus, SignaturePanelRow, SignatureRow, SignatureStatus } from './types-contracts';

// Logic of the electronic-signature screens: the public signing page (app/assinar/[token]) and the staff panel (app/signatures).

// ---- Public signing page ----
export const CODE_LENGTH = 6;
export const CODE_COOLDOWN_SECONDS = 45; // the API refuses a new code before this (apps/api/src/lib/contracts/signing.ts)
export const REFUSAL_MIN = 5;
export const REFUSAL_MAX = 500;
export const PROVIDER_FALLBACK = 'RM Agência de TI';
// Same text the API records as the signer's consent (evidence.consent.text).
export const CONSENT_TEXT = 'Li todas as cláusulas, concordo com os termos do documento e reconheço a validade da assinatura eletrônica (MP 2.200-2/2001, art. 10, § 2º; Lei 14.063/2020).';

// Pasted codes often carry spaces or dashes ("123 456"): keep the digits only. The input must not use maxLength, which would cut the paste before this runs.
export const normalizeCode = (value: string) => digitsOnly(value).slice(0, CODE_LENGTH);

export const publicPath = (token: string, suffix = '') => `/public/contracts/${encodeURIComponent(token)}${suffix}`;
export const pdfHref = (token: string, download = false) => `${API_BASE}${publicPath(token, '/pdf')}${download ? '?download=1' : ''}`;

// Dates follow the signature certificate (Brasília time), whatever the device's own time zone is.
const zone = { timeZone: 'America/Sao_Paulo' } as const;
export function brDateTime(value: string | null | undefined, seconds = false): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return `${date.toLocaleDateString('pt-BR', zone)} às ${date.toLocaleTimeString('pt-BR', { ...zone, hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) })}`;
}
export const brTime = (value: string) => new Date(value).toLocaleTimeString('pt-BR', { ...zone, hour: '2-digit', minute: '2-digit' });

// Seconds left before another code may be requested, counted from when the server sent the last one. Bounded, so a wrong device clock can never lock the button for long (the API still enforces the real interval).
export function cooldownLeft(sentAt: string | null | undefined, now: number): number {
  const elapsed = sentAt ? (now - new Date(sentAt).getTime()) / 1000 : Number.NaN;
  return Number.isFinite(elapsed) ? Math.min(CODE_COOLDOWN_SECONDS, Math.max(0, Math.ceil(CODE_COOLDOWN_SECONDS - elapsed))) : 0;
}
// "Aguarde 37 segundos para pedir outro código." -> 37
export function secondsFromMessage(message: string): number | null {
  const found = /(\d{1,3})\s+segundos?/i.exec(message);
  return found ? Math.min(CODE_COOLDOWN_SECONDS, Number(found[1])) : null;
}

export type SigningForm = { fullName: string; cpf: string; code: string; accepted: boolean };
export const identityReady = (form: Pick<SigningForm, 'fullName' | 'cpf'>) => form.fullName.trim().length >= 3 && isValidCpf(form.cpf);
// What is still missing before "Assinar eletronicamente" is enabled; shown next to the disabled button.
export function signingProblems(form: SigningForm): string[] {
  const missing: string[] = [];
  if (form.fullName.trim().length < 3) missing.push('o nome completo');
  if (!isValidCpf(form.cpf)) missing.push('um CPF válido');
  if (form.code.length !== CODE_LENGTH) missing.push('o código de 6 dígitos');
  if (!form.accepted) missing.push('o aceite do documento');
  return missing;
}
export const listText = (items: string[]) => new Intl.ListFormat('pt-BR', { style: 'long', type: 'conjunction' }).format(items);

export type FailureKind = 'network' | 'not-found' | 'closed' | 'needs-code' | 'identity' | 'locked' | 'cooldown' | 'limit' | 'unavailable' | 'invalid';
export type Failure = { kind: FailureKind; message: string; attemptsLeft?: number; wait?: number };
const attemptsText = (left: number) => (left <= 0 ? 'Você atingiu o limite de tentativas: peça um novo código para continuar.' : left === 1 ? 'Resta 1 tentativa.' : `Restam ${left} tentativas.`);

// Turns what the public endpoints answer (apps/api/src/routes/public-contracts.ts) into something the page can act on. Anything that is not an ApiError never reached the server.
export function classifyFailure(error: unknown): Failure {
  if (!(error instanceof ApiError)) return { kind: 'network', message: 'Não foi possível falar com o servidor. Verifique a sua conexão com a internet e tente novamente.' };
  const { status, payload } = error; const message = error.message;
  if (status === 404) return { kind: 'not-found', message: `Link inválido ou expirado. Confira se o endereço está completo ou peça um novo convite à ${PROVIDER_FALLBACK}.` };
  if (status === 409 || status === 410) return { kind: 'closed', message };
  if (status === 401) {
    if (payload.needsCode === true) return { kind: 'needs-code', message };
    const attemptsLeft = typeof payload.attemptsLeft === 'number' ? payload.attemptsLeft : undefined;
    return { kind: 'identity', message: attemptsLeft === undefined ? message : `${message} ${attemptsText(attemptsLeft)}`, attemptsLeft };
  }
  if (status === 429) {
    if (payload.needsCode === true) return { kind: 'locked', message };
    const wait = secondsFromMessage(message);
    if (wait !== null) return { kind: 'cooldown', message, wait };
    return { kind: 'limit', message: /^too many/i.test(message) ? 'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.' : message };
  }
  if (status === 400) return { kind: 'invalid', message: message === 'Validation failed' ? 'Confira os dados informados e tente novamente.' : message };
  // The e-mail outage answers (503) are written for the signer; gateway or proxy errors are not.
  return { kind: 'unavailable', message: status === 503 && /[ãõçéêíóú]/i.test(message) ? message : 'O serviço está indisponível no momento. Tente novamente em instantes.' };
}

// ---- Staff panel (Gestão de assinaturas) ----
export type Situation = '' | SignatureStatus | 'NEEDS_RESEND';
export const situations: { value: Situation; label: string }[] = [
  { value: '', label: 'Todas as situações' }, { value: 'PENDING', label: 'Aguardando assinatura' }, { value: 'SIGNED', label: 'Assinadas' }, { value: 'REFUSED', label: 'Recusadas' },
  { value: 'EXPIRED', label: 'Expiradas' }, { value: 'CANCELLED', label: 'Canceladas' }, { value: 'NEEDS_RESEND', label: 'Pendentes de reenvio' },
];
export const parseSituation = (value: string | null | undefined): Situation => situations.find(item => item.value === value)?.value ?? '';

export type PanelFilters = { tenantId: string; cnpj: string; from: string; to: string; situation: Situation };
export const emptyFilters: PanelFilters = { tenantId: '', cnpj: '', from: '', to: '', situation: '' };
export const PANEL_PAGE_SIZE = 25;
export function panelQuery(filters: PanelFilters, page: number): string {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PANEL_PAGE_SIZE) });
  if (filters.situation === 'NEEDS_RESEND') params.set('needsResend', 'true'); else if (filters.situation) params.set('signatureStatus', filters.situation);
  if (filters.tenantId) params.set('tenantId', filters.tenantId);
  if (filters.cnpj.trim()) params.set('q', filters.cnpj.trim());
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return params.toString();
}
export const rangeProblem = (from: string, to: string) => (from && to && from > to ? 'A data inicial não pode ser posterior à data final.' : null);

// Resend and copy-link act on the contract's current request: an older request that was replaced stays in the list as history only.
const contractStateOf: Record<SignatureStatus, ContractStatus | null> = { PENDING: 'AWAITING_SIGNATURE', SIGNED: 'SIGNED', REFUSED: 'REFUSED', EXPIRED: 'EXPIRED', CANCELLED: null };
type RowState = Pick<SignaturePanelRow, 'status'> & { contract: Pick<SignaturePanelRow['contract'], 'status'> };
export const canResend = (row: RowState) => contractStateOf[row.status] === row.contract.status;
export const canCopyLink = (row: RowState) => row.status === 'PENDING' && canResend(row);
export const canCancelRequest = (row: Pick<SignaturePanelRow, 'status'>) => row.status === 'PENDING';

// Why a pending invitation counts as "pendente de reenvio" (same rule the API uses for the indicator and the filter).
const UNOPENED_MS = 3 * 86_400_000;
export function resendReason(row: Pick<SignatureRow, 'status' | 'lastSendError' | 'sendCount' | 'viewedAt' | 'createdAt'>, now: number): string | null {
  if (row.status !== 'PENDING') return null;
  if (row.lastSendError) return 'Falha no envio do e-mail';
  if (row.sendCount === 0) return 'Convite ainda não enviado';
  if (!row.viewedAt && now - new Date(row.createdAt).getTime() > UNOPENED_MS) return 'Sem abertura há mais de 3 dias';
  return null;
}

import { ApiError, errorMessage } from '../../lib/api';
import { saveErrorMessage } from '../../lib/settings-helpers';

export type Flash = { text: string; kind: 'error' | 'success' } | null;

export const forbiddenText = 'Seu perfil não tem permissão para esta ação.';

export function friendlyError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 403) return forbiddenText;
  return error instanceof ApiError ? saveErrorMessage(error, fallback) : errorMessage(error, fallback);
}

export function displayPhone(phone: string | null | undefined): string {
  if (!phone) return 'Sem número';
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return phone;
}

export function shortTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay ? date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export const sourceLabel: Record<string, string> = { CUSTOMER: 'Cliente', BOT: 'Robô', STAFF: 'Atendente', AUTO: 'Automática' };

// How a sent message is shown, the way WhatsApp itself does: a clock while it is being sent, one tick sent, two delivered, blue when read, a warning when it failed.
export const deliveryMark: Record<string, { symbol: string; label: string; tone: string }> = {
  QUEUED: { symbol: '🕓', label: 'Enviando…', tone: '' },
  SENT: { symbol: '✓', label: 'Enviada', tone: '' },
  DELIVERED: { symbol: '✓✓', label: 'Entregue', tone: '' },
  READ: { symbol: '✓✓', label: 'Lida', tone: 'text-sky-400' },
  FAILED: { symbol: '⚠', label: 'Não enviada', tone: 'text-red-500' },
};

// "agora", "há 5 min", "há 3 h" or the date: how long ago something happened, for the connection screen.
export function ago(value: string | null | undefined, now = Date.now()): string {
  if (!value) return 'nunca';
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return 'nunca';
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 45) return 'agora há pouco';
  if (seconds < 3600) return `há ${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86_400) return `há ${Math.round(seconds / 3600)} h`;
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

// A customer who keeps the number private has no phone to show: the WhatsApp name (or a plain description) stands in.
export const contactLabel = (conversation: { name: string | null; phone: string | null }): string => conversation.name || (conversation.phone ? displayPhone(conversation.phone) : 'Contato do WhatsApp');
export const contactLine = (conversation: { phone: string | null }): string => (conversation.phone ? displayPhone(conversation.phone) : 'número privado (identificado pelo WhatsApp)');

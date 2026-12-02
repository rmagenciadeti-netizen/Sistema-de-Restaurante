import { useSyncExternalStore } from 'react';
import { api, ApiError, tokenStorageKey } from './api';

// RM Assistente — the conversation shared by every place that talks to it (top-bar help, dashboard widget and the RM Inteligência tab), so a question asked in one
// continues in the other. The browser keeps the conversation and the small "memory" the server returns (what the last answer was about); the server decides everything
// else — what the message is, what the signed-in profile may see and which data is read — on every message.
export type AssistantLink = { label: string; href: string };
export type AssistantReply = {
  reply: string; intent: string; topic: string; notes: string[]; links: AssistantLink[]; suggestions: string[]; related: { id: string; title: string }[];
  needsClarification: boolean; denied: 'ROLE' | 'LICENSE' | null; usedData: boolean; context: Record<string, unknown>;
};
export type ChatMessage = {
  id: number; role: 'user' | 'assistant'; text: string; notes?: string[]; links?: AssistantLink[]; suggestions?: string[]; related?: { id: string; title: string }[]; failed?: boolean;
};
type State = { messages: ChatMessage[]; context: Record<string, unknown> | null; busy: boolean; owner: string | null };

const EMPTY: State = { messages: [], context: null, busy: false, owner: null };
let state: State = EMPTY;
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const update = (next: Partial<State>) => { state = { ...state, ...next }; emit(); };

// A different sign-in (another user, another restaurant) never sees the previous conversation.
function ownerOfSession(): string | null { try { return typeof window === 'undefined' ? null : localStorage.getItem(tokenStorageKey); } catch { return null; } }
export function assistantSnapshot(): State {
  const owner = ownerOfSession();
  if (owner !== state.owner) state = { ...EMPTY, owner };
  return state;
}

// The server only accepts plain in-app paths; anything else is simply not sent.
const PAGE = /^\/[a-z0-9\-/?=&_.]*$/i;
export const pageParam = (pathname: string | null | undefined) => (pathname && pathname.length <= 120 && PAGE.test(pathname) ? pathname : undefined);

export function friendlyError(cause: unknown): string {
  if (cause instanceof ApiError && cause.status === 400) return 'Escreva uma mensagem de até 500 caracteres. 🙂';
  if (cause instanceof ApiError && cause.status === 403) return 'Seu acesso não permite esta consulta agora. Fale com o administrador responsável. 🔒';
  return 'Tive um problema para responder agora. Tente de novo em instantes. 🙏';
}

// One question at a time. A reply that arrives after the conversation was restarted, or after another user signed in, is discarded.
let epoch = 0;
export async function sendToAssistant(text: string, options: { page?: string | null; topicId?: string } = {}): Promise<void> {
  const message = text.trim().slice(0, 500);
  if (!message || assistantSnapshot().busy) return;
  const owner = state.owner;
  const run = ++epoch;
  const stale = () => assistantSnapshot().owner !== owner || epoch !== run;
  const page = pageParam(options.page);
  update({ messages: [...state.messages, { id: nextId++, role: 'user', text: message }], busy: true });
  try {
    const reply = await api<AssistantReply>('/assistant/chat', { method: 'POST', body: JSON.stringify({ message, context: state.context ?? { greeted: true }, ...(page ? { page } : {}), ...(options.topicId ? { topicId: options.topicId } : {}) }) });
    if (stale()) return;
    update({ messages: [...state.messages, { id: nextId++, role: 'assistant', text: reply.reply, notes: reply.notes, links: reply.links, suggestions: reply.suggestions, related: reply.related }], context: reply.context, busy: false });
  } catch (cause) {
    if (stale()) return;
    update({ messages: [...state.messages, { id: nextId++, role: 'assistant', text: friendlyError(cause), failed: true }], busy: false });
  }
}

export function resetAssistant() { epoch++; update({ messages: [], context: null, busy: false }); }

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useAssistant() {
  const current = useSyncExternalStore(subscribe, assistantSnapshot, () => EMPTY);
  return { messages: current.messages, busy: current.busy, send: sendToAssistant, reset: resetAssistant };
}

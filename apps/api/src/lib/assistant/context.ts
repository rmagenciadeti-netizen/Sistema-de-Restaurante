import { z } from 'zod';

// Memory of one conversation. The browser keeps it and sends it back with the next message, so the server stays stateless. It only carries routing hints
// (enumerations and ids of lessons), never figures or personal data, and it is validated on every call: a tampered context can at most confuse the
// conversation of its own sender; permissions and tenant are always decided again from the signed session.
export const INTENT_CLASSES = ['SOCIAL', 'SYSTEM_HELP', 'TRAINING', 'OPERATIONAL', 'ANALYTICS', 'ACTION', 'UNKNOWN'] as const;
export type IntentClass = typeof INTENT_CLASSES[number];
export const OFFER_KINDS = ['procedure', 'detail', 'area', 'trail', 'data', 'capabilities'] as const;

const ref = z.string().max(60).regex(/^[\w:.\-?=&/ ]*$/);
export const contextSchema = z.object({
  // How many messages of this conversation were already answered.
  turn: z.number().int().min(0).max(100_000).default(0),
  greeted: z.boolean().default(false),
  // What the previous answer was about, so "e ontem?", "explica melhor" or "e o passo 3?" know what they refer to.
  last: z.object({ intent: z.enum(INTENT_CLASSES), topic: z.string().max(40), ref: ref.optional() }).optional(),
  // What a plain "sim" would accept (the assistant asked "quer o passo a passo?").
  offer: z.object({ kind: z.enum(OFFER_KINDS), ref: ref.optional() }).optional(),
  // A clarifying question is open ("cadastrar o quê?"): the next message is its answer.
  awaiting: z.object({ kind: z.literal('object'), verb: z.string().max(30) }).optional(),
  // How many times each kind of social reply was used, to vary the wording.
  counts: z.record(z.string().max(30), z.number().int().min(0).max(1000)).default({}).refine(value => Object.keys(value).length <= 30),
});
export type AssistantContext = z.infer<typeof contextSchema>;
export const emptyContext = (): AssistantContext => ({ turn: 0, greeted: false, counts: {} });

// A damaged or foreign context never breaks the chat: it simply starts a fresh conversation.
export function parseContext(input: unknown): AssistantContext {
  const parsed = contextSchema.safeParse(input ?? {});
  return parsed.success ? parsed.data : emptyContext();
}

export const bump = (counts: Readonly<Record<string, number>>, keys: string[]): Record<string, number> => {
  const next = { ...counts };
  for (const key of keys) next[key] = Math.min(1000, (next[key] ?? 0) + 1);
  return next;
};

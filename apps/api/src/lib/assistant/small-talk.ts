import { localParts } from '../scheduling';
import { VOCABULARY } from './knowledge';
import { parseSocial, socialReply, type SocialAct } from './social';
import { canonical } from './text';

const KINDS: SocialAct[] = ['GREETING', 'WELLBEING_ASK', 'WELLBEING_TELL', 'THANKS', 'GOODBYE', 'APOLOGY', 'LAUGH', 'COMPLIMENT'];

// A greeting, a thank-you or a goodbye typed into another question box (the RM AI specialists) deserves a kind answer instead of "could not identify the specialist".
// Anything that carries a real request, or any other kind of social phrase, returns null and keeps that box's own behavior. `closing` = the exchange is over (thanks, goodbye).
export function smallTalk(message: string, env: { name: string | null; now: Date; timezone: string }): { text: string; closing: boolean } | null {
  const parse = parseSocial(canonical(message, VOCABULARY), message);
  if (!parse.pure || !parse.acts.every(act => KINDS.includes(act))) return null;
  const hour = Math.floor(localParts(env.now, env.timezone).minutes / 60);
  const reply = socialReply(parse, { ...env, hour, greeted: true, counts: {}, pending: false, dataAllowed: false, roleLabel: null });
  return { text: reply.text, closing: parse.acts.includes('GOODBYE') || parse.acts.includes('THANKS') };
}

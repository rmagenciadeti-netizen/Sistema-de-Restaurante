import { SCREENS, normalize, type Screen } from '../guide/engine';
import { PROCEDURES } from '../guide/procedures';
import { AREAS, pathOf } from './knowledge';

// Screens of the restaurant's own menu that have neither a lesson nor an area: the assistant still knows where they are and what they offer, straight from the generated screen index
// ("como cadastro uma transportadora?"). A screen leaves this list by itself the day it gets a lesson or an area, so nothing here competes with the richer answers.
const STOP = new Set(['a', 'o', 'as', 'os', 'um', 'uma', 'de', 'do', 'da', 'dos', 'das', 'e', 'em', 'no', 'na', 'nos', 'nas', 'para', 'por', 'com', 'que', 'se', 'meu', 'minha', 'meus', 'minhas', 'ao', 'aos', 'sobre']);
// Words that say what kind of screen it is, not what it is about.
const GENERIC = new Set(['gestao', 'controle', 'cadastro', 'configuracao', 'geral', 'tela', 'modulo', 'painel', 'lista', 'listagem', 'relatorio', 'ajuda', 'visao']);

export function singular(word: string): string {
  if (word.length <= 3) return word;
  if (/(?:oes|aes)$/.test(word)) return `${word.slice(0, -3)}ao`;
  if (word.endsWith('ais')) return `${word.slice(0, -3)}al`;
  if (word.endsWith('eis')) return `${word.slice(0, -3)}el`;
  if (word.endsWith('ns')) return `${word.slice(0, -2)}m`;
  if (/(?:res|zes)$/.test(word)) return word.slice(0, -2);
  return word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}
export const stems = (text: string) => normalize(text).split(' ').filter(word => word.length >= 2 && !STOP.has(word)).map(singular);
const distinctive = (name: string) => stems(name).filter(word => !GENERIC.has(word));

// "agendar" and "agendamento" are the same subject: long words that share their first six letters are treated as one.
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 6 && a.slice(0, 6) === b.slice(0, 6));
export const knows = (words: Iterable<string>, word: string) => { for (const known of words) if (sameWord(known, word)) return true; return false; };

const COVERED = new Set([...AREAS.flatMap(area => area.hrefs.map(pathOf)), ...PROCEDURES.map(procedure => procedure.href)]);
const CANDIDATES = SCREENS
  .filter(screen => screen.menu.length > 0 && screen.href !== '/dashboard' && !COVERED.has(screen.href))
  .map(screen => ({ screen, names: [screen.title, ...screen.menu.map(item => item.label)].flatMap(name => (name ? [distinctive(name)] : [])).filter(words => words.length > 0) }));

export type ScreenHit = { screen: Screen; words: string[] };
// Screens whose whole name (every distinctive word of its title or menu label) appears in the question. Only the most specific matches are returned.
export function findScreens(canon: string): ScreenHit[] {
  const asked = stems(canon);
  const hits: ScreenHit[] = [];
  for (const { screen, names } of CANDIDATES) {
    const best = names.filter(words => words.every(word => knows(asked, word))).sort((a, b) => b.length - a.length)[0];
    if (best) hits.push({ screen, words: best });
  }
  const top = Math.max(0, ...hits.map(hit => hit.words.length));
  return hits.filter(hit => hit.words.length === top);
}

// Everything a lesson talks about (title, summary, aliases, steps and field names), so a question can be checked against what the lesson really covers.
const LESSON_WORDS = new Map<string, Set<string>>();
export function lessonWords(id: string): Set<string> {
  let words = LESSON_WORDS.get(id);
  if (!words) {
    const lesson = PROCEDURES.find(procedure => procedure.id === id);
    words = new Set(lesson ? [lesson.title, lesson.summary, ...lesson.aliases, ...lesson.steps, ...lesson.fields.map(field => field.label)].flatMap(stems) : []);
    LESSON_WORDS.set(id, words);
  }
  return words;
}

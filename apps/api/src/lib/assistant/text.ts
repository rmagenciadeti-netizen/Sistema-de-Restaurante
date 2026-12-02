// Text helpers of the RM Assistente: Brazilian Portuguese as people really type it (no accents, slang, typos, stretched letters).
// Everything here is pure; the rest of the assistant works on the "canonical" form produced by `canonical`.

export const strip = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Abbreviations typed in chats. Only unambiguous ones: "to"/"ta" are left to the patterns that know their context.
const ABBREVIATIONS: Record<string, string> = {
  vc: 'voce', vcs: 'voces', vce: 'voce', pq: 'porque', pra: 'para', pro: 'para o', tb: 'tambem', tbm: 'tambem', tmb: 'tambem', hj: 'hoje', amh: 'amanha', amnh: 'amanha',
  blz: 'beleza', blza: 'beleza', obg: 'obrigado', obgd: 'obrigado', obgdo: 'obrigado', obgda: 'obrigada', brigado: 'obrigado', brigada: 'obrigada', vlw: 'valeu', vlww: 'valeu', flw: 'falou',
  pfv: 'por favor', pfvr: 'por favor', pf: 'por favor', pls: 'por favor', qto: 'quanto', qnto: 'quanto', qtos: 'quantos', qta: 'quanta', qtas: 'quantas', qtd: 'quantidade',
  td: 'tudo', tds: 'todos', msg: 'mensagem', n: 'nao', nn: 'nao', ss: 'sim', mto: 'muito', mt: 'muito', dps: 'depois', cmg: 'comigo', vdd: 'verdade', ctz: 'certeza',
  qdo: 'quando', qnd: 'quando', oq: 'o que', oque: 'o que', dnv: 'de novo', agr: 'agora', ngm: 'ninguem', vlr: 'valor', fds: 'fim de semana',
};

// Optimal string alignment distance: insertions, deletions, substitutions and swapped neighbours each cost one.
export function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

export type Vocabulary = { words: ReadonlySet<string>; list: readonly string[] };
export const makeVocabulary = (words: Iterable<string>): Vocabulary => { const set = new Set([...words].filter(word => /^[a-z]{4,}$/.test(word))); return { words: set, list: [...set] }; };

// A misspelled token close to a known word is read as that word: "cadastro de prodtuo" still finds the product lesson. Deliberately conservative — a wrong fix
// ("serve" → "serie", "vendendo" → "vencendo", "preciso" → "previsao") is worse than no fix: a swap of two neighbouring letters is always accepted, and a long word
// accepts one missing or extra letter against a single known word; one letter replaced by another is never guessed (two real words often differ by one letter).
function correct(token: string, vocabulary: Vocabulary): string {
  if (token.length < 5 || !/^[a-z]+$/.test(token) || vocabulary.words.has(token)) return token;
  for (let i = 0; i < token.length - 1; i += 1) {
    const swapped = token.slice(0, i) + token[i + 1] + token[i] + token.slice(i + 2);
    if (swapped !== token && vocabulary.words.has(swapped)) return swapped;
  }
  if (token.length < 7) return token;
  const candidates = vocabulary.list.filter(word => word.length >= 7 && Math.abs(word.length - token.length) === 1 && word.slice(0, 2) === token.slice(0, 2) && distance(token, word) === 1);
  return candidates.length === 1 ? candidates[0] : token;
}

// Lower case, no accents or symbols, stretched letters squeezed ("oiii", "obrigadooo"), abbreviations spelled out and common typos fixed. A hyphen inside a word is kept
// ("NFC-e", "NF-e"): the guide's lessons are named that way.
export function canonical(text: string, vocabulary?: Vocabulary): string {
  const base = strip(text).replace(/[^a-z0-9\s-]/g, ' ').replace(/(?<![a-z0-9])-|-(?![a-z0-9])/g, ' ').replace(/([a-z])\1{2,}/g, '$1').replace(/\s+/g, ' ').trim();
  if (!base) return '';
  // Own properties only: a typed word like "constructor" must not find a method of Object.
  return base.split(' ').map(token => { const word = Object.prototype.hasOwnProperty.call(ABBREVIATIONS, token) ? ABBREVIATIONS[token] : token; return vocabulary ? word.split(' ').map(part => correct(part, vocabulary)).join(' ') : word; }).join(' ');
}

export const wordsOf = (canon: string) => canon.split(' ').filter(Boolean);
export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// Deterministic variant choice: the n-th time the same kind of reply is needed, the n-th variant is used, so a repeated message never gets the same answer twice in a row.
export const pick = <T>(pool: readonly T[], count: number): T => pool[Math.abs(count) % pool.length];

// First word that looks like a person's name; role-like words ("Admin", "Garçom") are not names.
const NOT_NAMES = new Set(['admin', 'administrador', 'administradora', 'gerente', 'caixa', 'garcom', 'cozinha', 'cozinheiro', 'financeiro', 'suporte', 'usuario', 'teste', 'master', 'entregador', 'atendente', 'dono', 'dona', 'proprietario']);
export function firstName(fullName: string | null | undefined): string | null {
  const first = (fullName ?? '').trim().split(/\s+/)[0] ?? '';
  const plain = strip(first);
  if (!/^[a-z]{2,20}$/.test(plain) || NOT_NAMES.has(plain)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

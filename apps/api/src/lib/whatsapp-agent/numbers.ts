// pt-BR quantity parsing for RM Vendedor IA: digits ("3", "100"), number words ("três", "vinte", "cento e cinco")
// and ordinary request phrasing ("quero 3", "mais dois", "3 unidades"). Works on accent-free, lower-case words.

const stripAccents = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const UNITS: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15,
  dezesseis: 16, dezasseis: 16, dezessete: 17, dezassete: 17, dezoito: 18, dezenove: 19, dezanove: 19,
};
export const TENS: Record<string, number> = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };
export const HUNDREDS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400,
  quinhentos: 500, quinhentas: 500, seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700, oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900,
};

const normalizeWord = (word: string) => stripAccents(word).toLowerCase();

export function isNumberWord(word: string): boolean {
  const w = normalizeWord(word);
  return Boolean(UNITS[w] !== undefined || TENS[w] !== undefined || HUNDREDS[w] !== undefined);
}

export function isNumberToken(word: string): boolean {
  const w = normalizeWord(word);
  if (/^\d{1,3}$/.test(w)) { const value = Number(w); return value >= 1 && value <= 999; }
  return isNumberWord(w);
}

type Parsed = { value: number; length: number };

// Reads one quantity starting at `start` (index in `words`): "3", "cem", "cento e vinte", "vinte e cinco", "meia dúzia".
export function parseQuantityAt(words: string[], start: number): Parsed | null {
  const at = (offset: number) => normalizeWord(words[start + offset] ?? '');
  const first = at(0);
  if (!first) return null;
  if (/^\d{1,3}$/.test(first)) {
    const value = Number(first);
    return value >= 1 && value <= 999 ? { value, length: 1 } : null;
  }
  if (HUNDREDS[first] !== undefined) {
    if (first === 'cem') return { value: 100, length: 1 };
    let total = HUNDREDS[first];
    let length = 1;
    if (at(1) === 'e' && (UNITS[at(2)] !== undefined || TENS[at(2)] !== undefined)) {
      const rest = parseQuantityAt(words, start + 2);
      if (rest && rest.value < 100) { total += rest.value; length = 2 + rest.length; }
    }
    return { value: total, length };
  }
  if (TENS[first] !== undefined) {
    let total = TENS[first];
    let length = 1;
    if (at(1) === 'e' && UNITS[at(2)] !== undefined && UNITS[at(2)] < 10) { total += UNITS[at(2)]; length = 3; }
    return { value: total, length };
  }
  if (UNITS[first] !== undefined) {
    if (first === 'um' && at(1) === 'cada') return null;
    return { value: UNITS[first], length: 1 };
  }
  if (first === 'meia' && (at(1) === 'duzia' || at(1) === 'duzias')) return { value: 6, length: 2 };
  return null;
}

// Removes the quantity words from a phrase ("mais dois de carne" → ["de", "carne"]), keeping the rest intact.
export function withoutQuantities(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length;) {
    const parsed = parseQuantityAt(words, i);
    if (parsed) { i += parsed.length; continue; }
    out.push(words[i]); i += 1;
  }
  return out;
}

export function quantityIn(words: string[]): number | null {
  for (let i = 0; i < words.length;) {
    const parsed = parseQuantityAt(words, i);
    if (parsed && parsed.value >= 1) return parsed.value;
    i += 1;
  }
  return null;
}

const LEAD_NOISE = /^(?:(?:na verdade|quer dizer|alias|melhor|nao|so|apenas|somente|quero|queria|vou querer|coloca|deixa|muda|para|sao|adiciona|mais)\s+)*/;
const TAIL_NOISE = /(?:\s+(?:so|apenas|mesmo|unidades?|itens?|pecas?|pasteis?))?$/;

// Whole message is just a quantity ("dois", "na verdade quero dois", "só um", "100 unidades"): it corrects the last item.
export function quantityOnly(flat: string): boolean {
  const normalized = flat.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const body = normalized.replace(LEAD_NOISE, '').replace(TAIL_NOISE, '').trim();
  if (!body) return false;
  const words = body.split(' ');
  const parsed = parseQuantityAt(words, 0);
  return Boolean(parsed && parsed.length === words.length && parsed.value >= 1);
}

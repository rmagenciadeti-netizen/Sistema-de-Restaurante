import { CATALOG_STOPWORDS, DEFAULT_LEXICON, NARROWER_TERMS, PRODUCT_KINDS, type Lexicon } from './catalog-lexicon';

// Universal catalog search (RM Vendedor IA 2.0): relates whatever the customer wrote (any segment, any catalog) to the real
// products the establishment registered. Segment-agnostic and data-driven: the searchable text comes from the catalog itself
// (name, category, description, option groups/choices, recipe ingredients, owner aliases) plus a small GENERIC pt-BR lexicon
// of everyday equivalences. It never invents a product: it only ranks real entries and flags availability.

export type CatalogItem = {
  id: string; name: string; category?: string | null; description?: string | null;
  optionNames?: string[]; groupNames?: string[]; ingredientNames?: string[]; aliases?: string[]; available?: boolean;
};
export type CatalogFields = { name?: number; alias?: number; category?: number; option?: number; ingredient?: number; description?: number };
export type CatalogHit = { id: string; score: number; nameHits: number; categoryHits: number; available: boolean; fields: CatalogFields };
export type CategoryScore = { name: string; score: number };
export type CatalogSearchResult = { query: string; tokens: string[]; hits: CatalogHit[]; top: CatalogHit | null; ambiguous: CatalogHit[]; categories: CategoryScore[] };
export type RankOptions = { lexicon?: Lexicon; stopwords?: Set<string> };

const clean = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
export const normalizeWords = (value: string): string[] => clean(value).split(' ').filter(Boolean);

// Optimal string alignment distance: insertions, deletions, substitutions and swapped neighbours each cost one.
function osaDistance(a: string, b: string): number {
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

function trigrams(value: string): Map<string, number> {
  const out = new Map<string, number>();
  const padded = ` ${value} `;
  for (let i = 0; i < padded.length - 2; i += 1) { const tri = padded.slice(i, i + 3); out.set(tri, (out.get(tri) ?? 0) + 1); }
  return out;
}
function trigramDice(a: string, b: string): number {
  const x = trigrams(a); const y = trigrams(b);
  let shared = 0; let totalA = 0; let totalB = 0;
  for (const [tri, count] of x) { totalA += count; shared += Math.min(count, y.get(tri) ?? 0); }
  for (const count of y.values()) totalB += count;
  return totalA + totalB === 0 ? 0 : (2 * shared) / (totalA + totalB);
}

// 0..1 similarity between two single words: equal, plural/gender ending, contained ("burguer" in "hamburguer"), one/two typos or n-grams.
// The same pairs of words come back for every product of a large catalog, so the result is remembered (bounded).
const similarityCache = new Map<string, number>();
export function tokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const key = `${a}|${b}`;
  const known = similarityCache.get(key);
  if (known !== undefined) return known;
  if (similarityCache.size > 50_000) similarityCache.clear();
  const value = computeSimilarity(a, b);
  similarityCache.set(key, value);
  return value;
}
function computeSimilarity(a: string, b: string): number {
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 3 && l.startsWith(s) && l.length - s.length <= 2) return 0.92;
  if (s.length >= 4 && l.includes(s)) return 0.8;
  const max = Math.min(a.length, b.length);
  // Long words with a small tail difference are read as the same ("pastel"/"pasteis"), but a mere 3-letter start ("comida"/"combo") is not.
  if (max >= 5) { let prefix = 0; while (prefix < max && a[prefix] === b[prefix]) prefix += 1; if (prefix >= Math.max(4, max - 2)) return 0.82; }
  if (Math.abs(a.length - b.length) <= 2) {
    const d = osaDistance(a, b);
    if (a.length >= 7 && b.length >= 7 && d <= 2) return 0.75;
    if (a.length >= 4 && b.length >= 4 && d <= 1) return 0.78;
  }
  if (max >= 5) { const dice = trigramDice(a, b); if (dice >= 0.5) return 0.45 + (dice - 0.5) * 0.6; }
  return 0;
}

export type Prepared = { query: string; tokens: string[]; variants: string[][]; narrower?: string[][] };
const MAX_VARIANTS = 8;
const NARROWER_SCORE = 0.9;

// The generic word behind what was typed ("refri" → "refrigerante", "pizzas" → "pizza").
const headIn = (heads: string[], token: string, lexicon: Lexicon) => heads.find(head => head === token || Boolean(lexicon.synonyms.get(head)?.includes(token)));
const narrowerOf = (token: string, lexicon: Lexicon): string[] => { const head = headIn(Object.keys(NARROWER_TERMS), token, lexicon); return head ? NARROWER_TERMS[head] : []; };
export const productKind = (token: string, lexicon: Lexicon = DEFAULT_LEXICON): string | undefined => headIn(PRODUCT_KINDS, token, lexicon);
// "pizza", "refri" or a specific name such as "coca": a word that starts a new item by itself, unlike a flavor ("carne e queijo").
export const namesProduct = (token: string): boolean => Boolean(productKind(token)) || Object.values(NARROWER_TERMS).some(terms => terms.includes(token));
export const isCatalogWord = (token: string, lexicon: Lexicon = DEFAULT_LEXICON): boolean => lexicon.synonyms.has(token);
// Does anything in the catalog really correspond to this word (a solid match in some field, not a vague resemblance)?
export const catalogCovers = (items: CatalogItem[], token: string): boolean => rankCatalog(items, token).hits.some(hit => Object.values(hit.fields).some(value => (value ?? 0) >= 0.7));

function variantsOf(token: string, lexicon: Lexicon): string[] {
  const out = new Set<string>([token]);
  for (const [key, list] of lexicon.synonyms) {
    if (key.includes(' ')) continue;
    const related = key === token || (key.length >= 5 && token.length >= 5 && tokenSimilarity(token, key) >= 0.8);
    if (related) for (const term of list) out.add(term);
    if (out.size >= MAX_VARIANTS) break;
  }
  return [...out].slice(0, MAX_VARIANTS);
}

export function prepareQuery(query: string, options: RankOptions = {}): Prepared {
  const lexicon = options.lexicon ?? DEFAULT_LEXICON; const stopwords = options.stopwords ?? CATALOG_STOPWORDS;
  // Multi-word generic expressions are rewritten to the group's words ("hot dog" → "cachorro quente ...") before tokenizing.
  let text = ` ${normalizeWords(query).join(' ')} `;
  for (const { phrase, head, terms } of lexicon.phrases) {
    if (text.includes(` ${phrase} `)) text = text.split(` ${phrase} `).join(` ${[head, ...terms].join(' ')} `);
  }
  const words = text.trim().split(' ').filter(Boolean);
  const tokens = [...new Set(words.filter(word => word.length >= 2 && !stopwords.has(word)))].slice(0, 10);
  return { query, tokens, variants: tokens.map(token => variantsOf(token, lexicon)), narrower: tokens.map(token => narrowerOf(token, lexicon)) };
}
type FieldText = { field: keyof CatalogFields; weight: number; text: string; tokens: string[]; phraseBonus: number };
const PHRASE_BONUS: Record<keyof CatalogFields, number> = { name: 4, alias: 3.5, category: 2.5, option: 1.5, ingredient: 1, description: 1 };

function fieldsOf(item: CatalogItem): FieldText[] {
  const list: FieldText[] = [];
  const push = (field: keyof CatalogFields, weight: number, values: string[]) => {
    const text = values.join(' ').trim();
    if (text) list.push({ field, weight, text, tokens: text.split(' '), phraseBonus: PHRASE_BONUS[field] });
  };
  push('name', 5, [normalizeWords(item.name).join(' ')]);
  push('alias', 4.5, (item.aliases ?? []).map(alias => normalizeWords(alias).join(' ')));
  push('category', 3.2, [normalizeWords(item.category ?? '').join(' ')]);
  push('option', 2.4, [...(item.groupNames ?? []), ...(item.optionNames ?? [])].map(name => normalizeWords(name).join(' ')));
  push('ingredient', 2, (item.ingredientNames ?? []).map(name => normalizeWords(name).join(' ')));
  push('description', 1.4, [normalizeWords(item.description ?? '').join(' ')]);
  return list;
}

export function scoreCatalogItem(item: CatalogItem, prepared: Prepared): CatalogHit | null {
  if (prepared.tokens.length === 0) return null;
  const fields = fieldsOf(item);
  if (fields.length === 0) return null;
  const phrase = prepared.tokens.join(' ');
  let total = 0; let nameHits = 0; let categoryHits = 0;
  const bestByField: CatalogFields = {};
  for (let index = 0; index < prepared.tokens.length; index += 1) {
    const variants = prepared.variants[index];
    let bestWeighted = 0; let bestField: FieldText | null = null; let bestLocal = 0;
    for (const field of fields) {
      let local = 0;
      for (const fieldToken of field.tokens) {
        for (const variant of variants) {
          const score = tokenSimilarity(variant, fieldToken);
          if (score > local) local = score;
          if (local === 1) break;
        }
        if (local === 1) break;
      }
      // Specific names of a generic word count only when written exactly ("coca" is not "cocada"), and only in the product's own name.
      if (field.field === 'name' && local < NARROWER_SCORE && prepared.narrower?.[index]?.some(term => field.tokens.includes(term))) local = NARROWER_SCORE;
      if (local > 0) bestByField[field.field] = Math.max(bestByField[field.field] ?? 0, Number(local.toFixed(2)));
      const weighted = local * field.weight;
      if (weighted > bestWeighted) { bestWeighted = weighted; bestField = field; bestLocal = local; }
    }
    total += bestWeighted;
    if (bestField && bestLocal >= 0.7) {
      if (bestField.field === 'name' || bestField.field === 'alias') nameHits += 1;
      if (bestField.field === 'category') categoryHits += 1;
    }
  }
  for (const field of fields) if (phrase.length >= 2 && field.text.includes(phrase)) { total += field.phraseBonus; bestByField[field.field] = Math.max(bestByField[field.field] ?? 0, 1); }
  if (total <= 0) return null;
  for (const key of Object.keys(bestByField) as (keyof CatalogFields)[]) if (!bestByField[key]) delete bestByField[key];
  return { id: item.id, score: Number(total.toFixed(2)), nameHits, categoryHits, available: item.available !== false, fields: bestByField };
}

function categoryScores(items: { category?: string | null }[], prepared: Prepared): CategoryScore[] {
  // Display name keeps the restaurant's own spelling; matching uses the normalized key.
  const display = new Map<string, string>();
  for (const item of items) { const original = (item.category ?? '').trim(); const key = normalizeWords(original).join(' '); if (key && !display.has(key)) display.set(key, original); }
  const phrase = prepared.tokens.join(' ');
  const scored = [...display.entries()].map(([key, name]) => {
    const tokens = key.split(' ');
    let score = 0;
    for (const variants of prepared.variants) {
      let local = 0;
      for (const token of tokens) for (const variant of variants) local = Math.max(local, tokenSimilarity(variant, token));
      score += local * 3;
    }
    if (phrase.length >= 2 && key.includes(phrase)) score += 2.5;
    return { name, score: Number(score.toFixed(2)) };
  }).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, 10);
}

// Ranks the real catalog for a natural-language query. `top` is filled only when one entry is clearly ahead; `ambiguous` lists
// the plausible ties so the attendant can ask which one; unavailable matches stay in `hits` (flagged) so alternatives can be offered.
export function rankCatalog(items: CatalogItem[], query: string, options: RankOptions = {}): CatalogSearchResult {
  const prepared = prepareQuery(query, options);
  if (prepared.tokens.length === 0) return { query, tokens: [], hits: [], top: null, ambiguous: [], categories: [] };
  const hits: CatalogHit[] = [];
  for (const item of items) { const hit = scoreCatalogItem(item, prepared); if (hit) hits.push(hit); }
  hits.sort((a, b) => b.score - a.score || b.nameHits - a.nameHits || Number(b.available) - Number(a.available) || a.id.localeCompare(b.id));
  const epsilon = hits.length ? Math.max(0.05, hits[0].score * 0.03) : 0;
  const topGroup = hits.filter(hit => Math.abs(hit.score - hits[0].score) <= epsilon);
  return {
    query, tokens: prepared.tokens, hits, top: topGroup.length === 1 ? topGroup[0] : null,
    ambiguous: topGroup.length > 1 ? topGroup.slice(0, 6) : [], categories: categoryScores(items, prepared),
  };
}

// Builds the searchable item from whatever the caller has (the WhatsApp menu product, a product row, etc.).
// An alias points to the exact product/category name when one exists; only then falls back to "contains".
const nameSets = new WeakMap<string[], Set<string>>();
export function catalogAliasesFor(aliases: { term: string; target: string }[], product: { name: string; category: string }, allNames: string[] = []): string[] {
  if (!aliases.length) return [];
  const name = clean(product.name); const category = clean(product.category);
  const exactNames = nameSets.get(allNames) ?? new Set(allNames.map(clean));
  nameSets.set(allNames, exactNames);
  return aliases.filter(alias => {
    const target = clean(alias.target);
    if (target.length < 2) return false;
    if (exactNames.has(target)) return name === target || category === target;
    return name.includes(target) || category.includes(target) || (target.includes(category) && category.length >= 3);
  }).map(alias => alias.term);
}

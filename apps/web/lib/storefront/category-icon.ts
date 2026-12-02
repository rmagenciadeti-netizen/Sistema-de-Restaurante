import { placeKey } from './zones';

// The figurinha (emoji) for a category without a photo (see components/storefront/glyphs.tsx).
export type GlyphName = 'burger' | 'pizza' | 'fries' | 'bowl' | 'drink' | 'cake' | 'icecream' | 'meat' | 'chicken' | 'salad' | 'sandwich' | 'noodles' | 'coffee' | 'beer' | 'wine' | 'cloche';

// Matched against the accent-free, lower-case name; short words need word boundaries so "Pratos da casa" is not "asa".
const RULES: [RegExp, GlyphName][] = [
  [/hamburg|burger|burguer|smash/, 'burger'], [/pizza/, 'pizza'], [/porc|petisc|\bfrit|batata|pastel|salgad|coxinha|empada|esfiha/, 'fries'], [/acai|\bbowl\b/, 'bowl'], [/sorvete|gelato|picole|sundae/, 'icecream'],
  [/sobremesa|\bdoces?\b|torta|\bbolos?\b|pudim|brownie|mousse/, 'cake'], [/cerveja|chopp?e?\b/, 'beer'], [/vinho|\bdrinks?\b|coquetel|caipirinha|cocktail/, 'wine'], [/\bcafes?\b|capuccino|expresso|padaria|cafe da manha/, 'coffee'],
  [/\bsucos?\b|vitamina|smoothie|refri|bebida|\bagua\b|soda/, 'drink'], [/sanduiche|lanche|\bsandu|misto|baguete|\bwraps?\b|hot dog|cachorro/, 'sandwich'], [/salada|\bfit\b|vegan|vegetar/, 'salad'],
  [/massa|macarr|lasanha|espaguete|nhoque|risoto|sushi|japon|temaki|sashimi|oriental/, 'noodles'], [/churrasc|\bcarnes?\b|grelha|costela|picanha|espeto|\bbife|peixe|frutos do mar|camar|pescado/, 'meat'], [/frango|\baves\b|\basas?\b/, 'chicken'],
];

export function categoryGlyph(name: string): GlyphName {
  const key = placeKey(name);
  const hit = RULES.find(([pattern]) => pattern.test(key));
  return hit ? hit[1] : 'cloche';
}

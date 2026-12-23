// Generic pt-BR food/commerce lexicon for the universal catalog search (RM Vendedor IA 2.0).
// It is NOT a per-segment product list and NOT a per-product synonym table: it only groups everyday generic words that people
// use for the same kind of thing (refrigerante/refri, marmita/marmitex/quentinha, hambúrguer/burguer...) so the search can
// relate the customer's language to whatever the restaurant registered. Anything product-specific comes from the establishment's
// own catalog (name, category, description, options, ingredients) or from the owner's own aliases (Configurações › WhatsApp).

export const CATALOG_STOPWORDS = new Set([
  'de', 'do', 'da', 'dos', 'das', 'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'com', 'sem', 'para', 'pra', 'pro', 'pelo', 'pela', 'por', 'e', 'ou',
  'no', 'na', 'nos', 'nas', 'em', 'se', 'que', 'meu', 'minha', 'seu', 'sua', 'nosso', 'nossa', 'favor', 'ai', 'ae', 'kk', 'kkk', 'rs',
  'quero', 'queria', 'gostaria', 'vou', 'vamos', 'vai', 'tem', 'tens', 'tenho', 'voces', 'voces', 'vc', 'vcs', 'ta', 'tá', 'esta', 'estao', 'sao', 'sou', 'ser', 'eu', 'voce', 'aqui', 'la',
  'mais', 'so', 'ja', 'agora', 'hoje', 'amanha', 'oi', 'ola', 'bom', 'boa', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada', 'valeu', 'vlw',
  'pode', 'poderia', 'me', 'mim', 'traz', 'coloca', 'adiciona', 'manda', 'pedir', 'pede', 'pedido', 'quanto', 'quantos', 'quantas', 'custa', 'custam', 'preco', 'valor', 'total', 'subtotal',
  'fica', 'ficou', 'deu', 'sai', 'sao', 'isso', 'esse', 'essa', 'este', 'esta', 'aquele', 'aquela', 'ele', 'ela', 'outro', 'outra', 'algo', 'algum', 'alguma', 'coisa', 'coisas',
  'ha', 'existe', 'existem', 'disponivel', 'disponiveis', 'vendem', 'vende', 'vender', 'quais', 'qual', 'como', 'onde', 'nao', 'sim', 'tambem', 'mesmo', 'mesma', 'entao', 'tipo', 'bem',
  'tudo', 'fazer', 'fazem', 'faz', 'preciso', 'da', 'dar', 'ver', 've', 'saber', 'mostra', 'mostrar', 'manda', 'mandar', 'trazer', 'pegar', 'pega', 'queria', 'gostaria',
]);

// Everyday generic equivalence groups. Single-word entries feed the token expander; multi-word phrases are rewritten in the
// query to the group's head word (first entry) before matching.
export const SYNONYM_GROUPS: string[][] = [
  ['refrigerante', 'refrigerantes', 'refri', 'refris', 'refresco', 'refrescos', 'soda', 'sodas'],
  ['bebida', 'bebidas', 'drink', 'drinks'],
  ['marmita', 'marmitas', 'marmitex', 'quentinha', 'quentinhas', 'marmitinha'],
  ['hamburguer', 'hamburgueres', 'burguer', 'burguers', 'burger', 'burgers', 'hamburgao', 'hamburgões'],
  ['pastel', 'pasteis', 'pastelzinho', 'pastelzinhos'],
  ['pizza', 'pizzas', 'pizzao', 'pizzões'],
  ['acai', 'acais'],
  ['porcao', 'porcoes', 'petisco', 'petiscos', 'tira gosto', 'tira-gosto', 'aperitivo', 'aperitivos'],
  ['sobremesa', 'sobremesas', 'doce', 'doces'],
  ['sorvete', 'sorvetes', 'gelato', 'gelados', 'casquinha'],
  ['suco', 'sucos', 'jugo', 'jugos'],
  ['agua', 'aguas', 'agua mineral'],
  ['cerveja', 'cervejas', 'breja', 'brejas', 'chopp', 'chope'],
  ['cachorro quente', 'cachorro-quente', 'hot dog', 'hotdog', 'hot-dog', 'doguinho', 'doguinhos'],
  ['frango', 'frangos', 'frangao'],
  ['carne', 'carnes', 'bife', 'bifes'],
  ['queijo', 'queijos'],
  ['combo', 'combos', 'kit', 'kits', 'combinado', 'combinados'],
  ['lanche', 'lanches', 'sanduiche', 'sanduiches', 'sanduba', 'sandubas'],
  ['prato', 'pratos', 'refeicao', 'refeicoes', 'comida', 'comidinha'],
  ['guarnicao', 'guarnicoes', 'acompanhamento', 'acompanhamentos'],
  ['recheio', 'recheios', 'sabor', 'sabores', 'gosto', 'gostos'],
  ['tamanho', 'tamanhos'],
  ['adicional', 'adicionais', 'complemento', 'complementos', 'extra', 'extras', 'adorno'],
  ['borda', 'bordas'],
  ['cafe', 'cafes', 'cafezinho'],
  ['salgado', 'salgados', 'salgadinho', 'salgadinhos', 'folhado', 'folhados'],
  ['pao', 'paes', 'paozinho'],
  ['molho', 'molhos', 'cobertura', 'coberturas'],
];

// One-way relations: the generic word also finds these specific names ("refrigerante" finds "Coca-Cola Lata"), never the other way around
// ("coca" must not find "Guaraná"). They only help to FIND what the restaurant registered; nothing here is ever offered by itself.
export const NARROWER_TERMS: Record<string, string[]> = {
  refrigerante: ['coca', 'guarana', 'fanta', 'sprite', 'pepsi', 'kuat', 'tubaina', 'schweppes', 'dolly', 'sukita'],
  cerveja: ['brahma', 'skol', 'heineken', 'antarctica', 'budweiser', 'amstel', 'itaipava', 'corona', 'stella'],
  hamburguer: ['x', 'xis', 'smash', 'cheeseburguer', 'cheeseburger'],
};

// Words that name a kind of product by themselves: when the customer asks for one and nothing in the catalog is of that kind, a product that only shares
// the flavor ("pizza de frango" → "Pastel de Frango") is an alternative to offer, never the thing that was asked for.
export const PRODUCT_KINDS = ['pizza', 'pastel', 'hamburguer', 'acai', 'sorvete', 'suco', 'cerveja', 'marmita', 'refrigerante'];

export type Lexicon = {
  concepts: Map<string, number[]>;
  phrases: { phrase: string; head: string; terms: string[] }[];
  synonyms: Map<string, string[]>;
};

const wordsKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();

export function buildLexicon(groups: string[][] = SYNONYM_GROUPS): Lexicon {
  const concepts = new Map<string, number[]>(); const phrases: Lexicon['phrases'] = []; const synonyms = new Map<string, string[]>();
  groups.forEach((group, index) => {
    const normalized = group.map(wordsKey).filter(Boolean);
    if (normalized.length < 2) return;
    const single = normalized.filter(entry => !entry.includes(' ') && !entry.includes('-'));
    const head = normalized[0];
    for (const term of single) {
      concepts.set(term, [...(concepts.get(term) ?? []), index]);
      synonyms.set(term, [...new Set([...(synonyms.get(term) ?? []), ...single])]);
    }
    for (const entry of normalized) if (entry.includes(' ') || entry.includes('-')) {
      phrases.push({ phrase: entry.replace(/-/g, ' '), head: head.replace(/-/g, ' '), terms: single });
      const key = entry.replace(/-/g, ' ');
      synonyms.set(key, [...new Set([...(synonyms.get(key) ?? []), ...single])]);
    }
  });
  return { concepts, phrases: phrases.sort((a, b) => b.phrase.length - a.phrase.length), synonyms };
}

export const DEFAULT_LEXICON: Lexicon = buildLexicon();
export { wordsKey };

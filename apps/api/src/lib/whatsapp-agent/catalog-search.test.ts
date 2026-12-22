import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogAliasesFor, prepareQuery, rankCatalog, tokenSimilarity, type CatalogItem } from './catalog-search';

// Pure tests of the universal catalog search (RM Vendedor IA 2.0): the same engine serves the AI agent's search_menu and the local
// deterministic seller. It is segment-agnostic: everything below comes from the catalog itself plus the GENERIC pt-BR lexicon.
const item = (id: string, name: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({ id, name, category: 'Outros', ...extra });

test('tokenSimilarity: exact, plural/gender, contained word, typos and n-grams', () => {
  assert.equal(tokenSimilarity('pastel', 'pastel'), 1);
  assert.ok(tokenSimilarity('pastel', 'pasteis') >= 0.8);
  assert.ok(tokenSimilarity('queijo', 'queijos') >= 0.9);
  assert.ok(tokenSimilarity('burguer', 'hamburguer') >= 0.75, 'contained word');
  assert.ok(tokenSimilarity('hamburguer', 'hamburgue') >= 0.7, 'typo');
  assert.ok(tokenSimilarity('chocolate', 'chocolatte') >= 0.7);
  assert.equal(tokenSimilarity('pastel', 'sushi'), 0);
  assert.equal(tokenSimilarity('pizza', 'guaraná'), 0);
});

test('pastelaria: flavor in the name or in the options, category and typo tolerance', () => {
  const catalog: CatalogItem[] = [
    item('1', 'Pastel', { category: 'Pastéis', optionNames: ['Carne', 'Queijo', 'Frango'], description: 'Massa fina frita na hora' }),
    item('2', 'Coca-Cola Lata', { category: 'Bebidas' }),
    item('3', 'Suco de laranja', { category: 'Bebidas' }),
  ];
  const query = rankCatalog(catalog, 'Tem pastel?');
  assert.equal(query.top?.id, '1');
  assert.deepEqual(query.categories.map(entry => entry.name), ['Pastéis'], 'a categoria também é reconhecida');
  assert.equal(rankCatalog(catalog, 'pastes').top?.id, '1', 'erro de digitação');
  const byFlavor = rankCatalog(catalog, 'quero o de queijo');
  assert.equal(byFlavor.top?.id, '1', 'sabor cadastrado como opção aponta o produto');
  assert.ok(byFlavor.top && byFlavor.top.fields.option && byFlavor.top.nameHits === 0);
});

test('hamburgueria, açai, marmita, pizza, sushi e conveniência: o mesmo motor para todos os segmentos', () => {
  const burger = item('b1', 'Hambúrguer Artesanal', { category: 'Lanches', optionNames: ['Ao ponto', 'Bem passado'], ingredientNames: ['Pão brioche', 'Blend 180g'] });
  const xis = item('b2', 'X-Salada', { category: 'Lanches', description: 'Pão, hambúrguer, queijo e alface' });
  assert.equal(rankCatalog([burger, xis], 'vocês vendem burguer?').top?.id, 'b1', 'sinônimo genérico burguer → hambúrguer');
  assert.equal(rankCatalog([burger, xis], 'hamburguer artesnaal').top?.id, 'b1', 'erro de digitação');
  assert.equal(rankCatalog([burger, xis], 'tem aquele prato com frango?').top, null, 'frango não existe neste catálogo');

  const acai = item('a1', 'Açaí 500ml', { category: 'Açaí', optionNames: ['Granola', 'Leite Ninho', 'Morango'] });
  const acaiTop = rankCatalog([acai, burger], 'me vê um acai com granola').top;
  assert.equal(acaiTop?.id, 'a1'); assert.ok(acaiTop && acaiTop.fields.option);
  assert.equal(rankCatalog([acai], 'açaí').top?.id, 'a1', 'acentuação não importa');

  const marmita = item('m1', 'Marmita Executiva', { category: 'Marmitas', optionNames: ['Frango grelhado', 'Bife acebolado', 'Arroz', 'Feijão'] });
  assert.equal(rankCatalog([marmita], 'queria uma marmita').top?.id, 'm1');
  assert.equal(rankCatalog([marmita], 'tem quentinha?').top?.id, 'm1', 'sinônimo genérico marmitex/quentinha');
  assert.equal(rankCatalog([marmita], 'marmita de frango').top?.id, 'm1', 'proteína nas opções');

  const calabresa = item('p1', 'Pizza Calabresa', { category: 'Pizzas', optionNames: ['Borda Catupiry', 'Borda Cheddar'] });
  const marguerita = item('p2', 'Pizza Marguerita', { category: 'Pizzas', optionNames: ['Borda Catupiry', 'Borda Cheddar'] });
  const pizzas = rankCatalog([calabresa, marguerita, marmita], 'quais sabores de pizza têm?');
  assert.deepEqual(pizzas.ambiguous.map(hit => hit.id).sort(), ['p1', 'p2'], 'dois sabores: precisa perguntar qual');
  assert.deepEqual(pizzas.categories.map(entry => entry.name), ['Pizzas']);
  assert.equal(rankCatalog([calabresa, marguerita], 'pizza de calabresa com borda de catupiry').top?.id, 'p1');

  const sushi = item('s1', 'Combinado de Sushi', { category: 'Japonesa', description: '20 peças variadas de salmão e atum' });
  assert.equal(rankCatalog([sushi, calabresa], 'tem sushi?').top?.id, 's1');
  assert.equal(rankCatalog([sushi], 'combinado de salmão').top?.id, 's1', 'descrição também é pesquisada');

  const lata = item('c1', 'Cerveja Lata', { category: 'Bebidas' }); const garrafa = item('c2', 'Cerveja 600ml', { category: 'Bebidas' });
  const breja = rankCatalog([lata, garrafa], 'quero uma breja');
  assert.deepEqual(breja.ambiguous.map(hit => hit.id).sort(), ['c1', 'c2'], 'sinônimo genérico breja → cerveja, duas opções');
  assert.equal(rankCatalog([lata, garrafa], 'hot dog').hits.length, 0);
  assert.equal(rankCatalog([item('h1', 'Cachorro-Quente', { category: 'Lanches' }), lata], 'hot dog').top?.id, 'h1', 'expressão de duas palavras é reescrita');
});
test('disponibilidade, aliases do dono e descrição: a busca não esconde o indisponível nem inventa produto', () => {
  const burger = item('b1', 'Hambúrguer Artesanal', { category: 'Lanches', available: true });
  const pausado = item('b2', 'Hambúrguer de Costela', { category: 'Lanches', available: false });
  const ranked = rankCatalog([burger, pausado], 'hamburguer');
  assert.equal(ranked.hits.length, 2, 'o indisponível continua na busca para o atendente explicar e oferecer alternativa');
  assert.equal(ranked.hits.find(hit => hit.id === 'b2')?.available, false);

  const xis = item('x1', 'X-Salada', { category: 'Lanches', description: 'Pão, carne, queijo' });
  assert.deepEqual(catalogAliasesFor([{ term: 'xis', target: 'X-Salada' }], { name: 'X-Salada', category: 'Lanches' }), ['xis']);
  assert.deepEqual(catalogAliasesFor([{ term: 'xis', target: 'X-Salada' }], { name: 'Pastel', category: 'Pastéis' }), [], 'alias vale só para o alvo cadastrado pelo dono');
  const withAlias = rankCatalog([{ ...xis, aliases: ['xis'] }, burger], 'quero um xis');
  assert.equal(withAlias.top?.id, 'x1'); assert.ok(withAlias.top && withAlias.top.fields.alias);

  const prato = item('d1', 'Prato do Dia', { category: 'Almoço', description: 'Filé de frango grelhado com legumes e arroz' });
  const byDescription = rankCatalog([prato, burger], 'tem algum prato com frango?');
  assert.equal(byDescription.top?.id, 'd1'); assert.ok(byDescription.top && byDescription.top.fields.description);

  assert.equal(rankCatalog([burger], 'tem sushi?').hits.length, 0, 'nada de inventar produto');
  assert.equal(rankCatalog([burger], '').hits.length, 0);
  assert.equal(rankCatalog([burger], 'quero por favor').hits.length, 0, 'só palavras vazias: nenhuma busca');
  assert.equal(prepareQuery('me vê uma pizza de calabresa').tokens.join(' '), 'pizza calabresa');
});

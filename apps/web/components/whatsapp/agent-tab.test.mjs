import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('apelidos do cardápio: texto da caixa ↔ lista do atendente com as mesmas regras do servidor', async () => {
  const { aliasText, parseAliases } = await import('./aliases.ts');
  assert.deepEqual(parseAliases(''), []);
  assert.deepEqual(parseAliases('xis = X-Salada\nrefri = Bebidas'), [{ term: 'xis', target: 'X-Salada' }, { term: 'refri', target: 'Bebidas' }]);
  assert.deepEqual(parseAliases('xis=X-Salada\r\n  refri  =  Bebidas  \r\n'), [{ term: 'xis', target: 'X-Salada' }, { term: 'refri', target: 'Bebidas' }], 'Windows/Unix e espaços extras não atrapalham');
  assert.deepEqual(parseAliases('xis\n= sem termo\nx = y\nxis = X-Salada'), [{ term: 'xis', target: 'X-Salada' }], 'linha sem "=" ou lado curto demais é ignorada');
  assert.deepEqual(parseAliases('xis = Pastel de Carne = frito'), [{ term: 'xis', target: 'Pastel de Carne = frito' }], 'um "=" extra faz parte do alvo');
  assert.deepEqual(parseAliases(aliasText([{ term: 'açaí', target: 'Açaí 500ml' }, { term: 'xis', target: 'X-Salada' }])), [{ term: 'açaí', target: 'Açaí 500ml' }, { term: 'xis', target: 'X-Salada' }], 'ida e volta sem perder nada');
  assert.equal(aliasText(undefined), '');
  assert.equal(parseAliases(Array.from({ length: 350 }, (_, i) => `apelido${i} = Alvo ${i}`).join('\n')).length, 300, 'no máximo 300 apelidos, como no schema do servidor');
  assert.equal(parseAliases(`${'t'.repeat(90)} = ${'x'.repeat(120)}`)[0].term.length, 60);
  assert.equal(parseAliases(`${'t'.repeat(90)} = ${'x'.repeat(120)}`)[0].target.length, 80);
});

test('tela do atendente: a caixa de apelidos mostra o que está salvo e explica que a busca já entende o resto sozinha', async () => {
  const { AgentTab } = await import('./agent-tab.tsx');
  const agent = {
    enabled: true, assistantName: '', tone: 'FRIENDLY', emojis: true, instructions: '', allowReservations: true, allowOrders: true, allowOrderChanges: true, autoConfirmReservations: false,
    maxPartySize: 12, maxOrderTotal: 500, orderChangeWindowMinutes: 10, greeting: '', greetingByPeriod: true, awayMessage: '', outsideHoursMessage: '', handoffMessage: '', returnMessage: '',
    showPrices: true, showAddonPrices: true, offerAddons: true, suggestCombos: true, acceptCoupons: true, useLoyalty: true, catalogAliases: [{ term: 'xis', target: 'X-Salada' }, { term: 'refri', target: 'Bebidas' }],
  };
  const html = renderToStaticMarkup(React.createElement(AgentTab, { settings: { agent }, canEdit: true, saving: false, onSave: async () => true }));
  assert.match(html, /Apelidos do cardápio \(opcional\)/);
  assert.match(html, /xis = X-Salada\nrefri = Bebidas/, 'os apelidos salvos aparecem prontos para editar');
  assert.match(html, /Um por linha: como o cliente fala = produto ou categoria/);
  assert.match(html, /A busca do atendente já entende sinônimos comuns, erros de digitação, singular\/plural, sabores, tamanhos e ingredientes do seu catálogo\./);
  const readOnly = renderToStaticMarkup(React.createElement(AgentTab, { settings: { agent }, canEdit: false, saving: false, onSave: async () => true }));
  assert.match(readOnly, /disabled=""[^>]*xis = X-Salada|xis = X-Salada/, 'perfil sem permissão vê, mas não edita');
});

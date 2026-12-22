import assert from 'node:assert/strict';
import test from 'node:test';
import { headerBrand, looksLikeCnpj, looksLikeLegalName } from './tenant-display.ts';

test('nome fantasia: cabeçalho exibe "RM + nome fantasia" cadastrado', () => {
  assert.equal(headerBrand({ tradeName: 'Nosso Sabor Pastelaria', tenantName: '68.299.140 LUCAS FELIPE LTDA', legalName: 'LUCAS FELIPE LTDA' }), 'RM Nosso Sabor Pastelaria');
  assert.equal(headerBrand({ tradeName: 'Hamburgueria', tenantName: 'Outro Nome' }), 'RM Hamburgueria');
  assert.equal(headerBrand({ tradeName: '  Açaí  ', tenantName: 'x' }), 'RM Açaí');
});

test('sem nome fantasia: nunca apresenta CNPJ nem razão social como nome fantasia', () => {
  assert.equal(headerBrand({ tradeName: '', tenantName: '68.299.140 LUCAS FELIPE 12345678000199', legalName: 'LUCAS FELIPE' }), 'RM');
  assert.equal(headerBrand({ tradeName: '   ', tenantName: '12.345.678/0001-90 EMPRESA X', legalName: '' }), 'RM');
  assert.equal(headerBrand({ tradeName: null, tenantName: 'Lucas Felipe Comércio LTDA', legalName: 'Outra Razão' }), 'RM');
  assert.equal(headerBrand({ tenantName: 'LUCAS FELIPE LTDA', legalName: 'Lucas Felipe Ltda' }), 'RM', 'igual à razão social não é nome fantasia');
  assert.equal(headerBrand({ tenantName: '12345678000199', legalName: '' }), 'RM', '14 dígitos soltos são CNPJ');
});

test('sem nome fantasia: usa identificação comercial válida do próprio estabelecimento; sem nada, apenas RM', () => {
  assert.equal(headerBrand({ tenantName: 'Nosso Sabor', legalName: 'Lucas Felipe Ltda' }), 'RM Nosso Sabor');
  assert.equal(headerBrand({ tradeName: null, tenantName: 'Restaurante do Zé' }), 'RM Restaurante do Zé');
  assert.equal(headerBrand({}), 'RM');
  assert.equal(headerBrand({ tradeName: null, tenantName: '   ', legalName: null }), 'RM');
});

test('painel admin preserva o rótulo próprio', () => {
  assert.equal(headerBrand({ master: true, tradeName: 'Qualquer' }), 'RM Painel Admin');
});

test('isolamento: o nome exibido depende só dos dados recebidos (clientes diferentes nunca se misturam)', () => {
  const a = { tradeName: 'Pizzaria A', tenantName: 'A LTDA', legalName: 'A LTDA' };
  const b = { tradeName: 'Açaí B', tenantName: '68.299.140 B LTDA', legalName: 'B LTDA' };
  assert.equal(headerBrand(a), 'RM Pizzaria A');
  assert.equal(headerBrand(b), 'RM Açaí B');
  assert.equal(headerBrand({ tradeName: '', tenantName: '68.299.140 B LTDA', legalName: 'B LTDA' }), 'RM');
});

test('detectores de CNPJ e razão social', () => {
  assert.ok(looksLikeCnpj('68.299.140/0001-00'));
  assert.ok(looksLikeCnpj('68299140000100'));
  assert.ok(looksLikeCnpj('68.299.140 LUCAS FELIPE'));
  assert.ok(!looksLikeCnpj('Nosso Sabor'));
  assert.ok(!looksLikeCnpj('Pizzaria 4 Estações'));
  assert.ok(looksLikeLegalName('LUCAS FELIPE LTDA'));
  assert.ok(looksLikeLegalName('Lucas Felipe S.A.'));
  assert.ok(!looksLikeLegalName('Nosso Sabor Pastelaria'));
});

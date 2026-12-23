import assert from 'node:assert/strict';
import test from 'node:test';
import { SETTINGS_SECTIONS, type TenantSettingsData } from '../settings';
import type { BotEnv } from '../whatsapp-bot';
import { emptyMemory } from './memory';
import { buildSystemPrompt } from './prompt';
import { unbackedClaims, type Executed } from './safety';
import type { AgentSettings } from './types';

// Full default settings (GET /settings applies defaults the same way); a legacy restaurant without the new agent keys parses into them.
const settings = Object.fromEntries(Object.entries(SETTINGS_SECTIONS).map(([key, schema]) => [key, schema.parse({})])) as unknown as TenantSettingsData;

const agent = (change: Partial<AgentSettings> = {}): AgentSettings => ({
  enabled: true, assistantName: 'Léo', tone: 'FRIENDLY', emojis: false, instructions: '', allowReservations: true, allowOrders: true, allowOrderChanges: true,
  autoConfirmReservations: false, maxPartySize: 12, maxOrderTotal: 500, orderChangeWindowMinutes: 10, greeting: '', greetingByPeriod: true, awayMessage: '',
  outsideHoursMessage: '', handoffMessage: '', returnMessage: '', showPrices: true, showAddonPrices: true, offerAddons: true, suggestCombos: true, acceptCoupons: true, useLoyalty: true, catalogAliases: [], capabilities: settings.whatsapp.agent.capabilities, ...change,
});

const env = (open = true) => ({ tenantId: 't1', restaurant: 'Bom Sabor', slug: 'bom-sabor', settings, address: 'Rua X, 10', unitId: null, open, templates: () => ({ key: 'handoff', body: 'uma pessoa vai continuar' }), storeUrl: null }) as unknown as BotEnv;

const build = (change: Partial<AgentSettings> = {}, extra: { open?: boolean; greetingDue?: boolean; returnedFromHandoff?: boolean } = {}) =>
  buildSystemPrompt({ env: env(extra.open ?? true), agent: agent(change), memory: emptyMemory(), now: new Date('2026-12-21T12:00:00Z'), customerName: null, phoneVerified: true, greetingDue: extra.greetingDue ?? false, returnedFromHandoff: extra.returnedFromHandoff, knowledge: [], paymentNames: ['Pix'] });

test('conversa social: saudação segue o horário do restaurante quando não há texto cadastrado', () => {
  assert.match(build({}, { greetingDue: true }), /cumprimente pelo horário do restaurante \(bom dia, boa tarde ou boa noite\)/);
  assert.doesNotMatch(build({ greetingByPeriod: false }, { greetingDue: true }), /bom dia, boa tarde ou boa noite/);
  assert.doesNotMatch(build({}, { greetingDue: false }), /cumprimente/);
});

test('a saudação cadastrada pelo restaurante entra no prompt e vence a saudação por horário', () => {
  const prompt = build({ greeting: 'Boas-vindas ao Bom Sabor!' }, { greetingDue: true });
  assert.match(prompt, /saudação cadastrada do restaurante/);
  assert.match(prompt, /Boas-vindas ao Bom Sabor!/);
});

test('mensagens cadastradas: fora do horário, ausência da equipe e retorno do atendimento humano', () => {
  assert.match(build({ outsideHoursMessage: 'Estamos fechados, mas anoto seu pedido.' }, { open: false }), /Estamos fechados, mas anoto seu pedido\./);
  assert.doesNotMatch(build({ outsideHoursMessage: 'Estamos fechados, mas anoto seu pedido.' }, { open: true }), /Estamos fechados, mas anoto seu pedido\./);
  assert.match(build({ awayMessage: 'Nossa equipe responde até as 22h.' }), /Nossa equipe responde até as 22h\./);
  assert.match(build({ returnMessage: 'Bem-vindo de volta!' }, { returnedFromHandoff: true }), /Bem-vindo de volta!/);
  assert.doesNotMatch(build({}, { returnedFromHandoff: true }), /mensagem cadastrada/);
});

test('chaves comerciais desligadas proíbem preços na conversa e ofertas por conta própria', () => {
  const quiet = build({ showPrices: false, showAddonPrices: false, offerAddons: false, suggestCombos: false });
  assert.match(quiet, /NÃO cite preços de produtos na conversa/);
  assert.match(quiet, /NÃO cite o preço dos adicionais/);
  assert.match(quiet, /NÃO ofereça adicionais/);
  assert.match(quiet, /NÃO sugira combos/);
  const defaultPrompt = build({});
  assert.doesNotMatch(defaultPrompt, /NÃO cite preços/);
  assert.match(defaultPrompt, /sem insistir depois de uma recusa/);
});

test('a schema das configurações aceita restaurantes antigos sem os campos novos (retrocompatível)', () => {
  const legacy = { enabled: true, assistantName: '', tone: 'FRIENDLY', emojis: true, instructions: '', allowReservations: true, allowOrders: true, allowOrderChanges: true, autoConfirmReservations: false, maxPartySize: 12, maxOrderTotal: 500, orderChangeWindowMinutes: 10 };
  const parsed = SETTINGS_SECTIONS.whatsapp.parse({ botEnabled: true, agent: legacy });
  assert.equal(parsed.agent.showPrices, true);
  assert.equal(parsed.agent.useLoyalty, true);
  assert.equal(parsed.agent.acceptCoupons, true);
  assert.equal(parsed.agent.greeting, '');
  assert.equal(parsed.agent.greetingByPeriod, true);
  assert.deepEqual(parsed.agent.catalogAliases, []);
});

test('busca universal no prompt: manda pesquisar o catálogo antes de dizer que não tem, em qualquer segmento', () => {
  const prompt = build({});
  assert.match(prompt, /search_menu/);
  assert.match(prompt, /get_product_details/);
  assert.match(prompt, /Antes de dizer que não tem ou que não entendeu, PESQUISE/);
  assert.match(prompt, /qual for o segmento \(pastelaria, hamburgueria, açaiteria, pizzaria, marmitaria, restaurante, sushi, conveniência\.\.\.\)/);
  assert.match(prompt, /indisponível, diga com clareza e ofereça as alternativas reais/);
});

test('resgate de cashback: a afirmação de cupom exige que a ferramenta tenha executado', () => {
  const executed: Executed[] = [];
  assert.deepEqual(unbackedClaims('Pronto, gerei um cupom de R$ 20 para você!', executed), ['coupon']);
  assert.deepEqual(unbackedClaims('Já resgatei seus pontos e converti em cupom.', executed), ['coupon']);
  const done: Executed[] = [{ tool: 'redeem_loyalty_points', kind: 'WRITE', ok: true, wrote: 'coupon', data: { coupon: { code: 'FID-AB12' } } }];
  assert.deepEqual(unbackedClaims('Pronto, gerei um cupom de R$ 20 para você!', done), [], 'a tool that wrote backs the claim');
  assert.deepEqual(unbackedClaims('Seu saldo é de 500 pontos.', [{ tool: 'get_loyalty_summary', kind: 'READ', ok: true }]), [], 'reading the real balance backs it');
});

test('memória: resgate pendente é uma ação válida do protocolo de confirmação', () => {
  const memory = emptyMemory();
  memory.pending = [{ id: 'r1', action: 'redeem_points', targetId: 'c1', hash: 'h', summary: 'resgatar 200 pontos', proposedAtMessageId: 'm1', expiresAt: new Date(Date.now() + 60_000).toISOString() }];
  assert.equal(memory.pending[0].action, 'redeem_points');
});
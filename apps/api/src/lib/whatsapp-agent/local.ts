import type { PrismaClient } from '@prisma/client';
import { mergeNotes, planIngredientChanges, type IngredientChange } from '../personalization';
import { isNumberWord, quantityOnly, withoutQuantities } from './numbers';
import { quantityIn } from './numbers';
export { quantityIn } from './numbers';
import { canonical, detectTopics, isGreetingOnly, isNo, isOrderConfirmation, isYes } from '../whatsapp-intents';
import { renderTemplate } from '../whatsapp-messages';
import type { BotEnv } from '../whatsapp-bot';
import { chunkMessage } from '../whatsapp-text';
import { pruneMemory, touch, type AgentMemory } from './memory';
import { safeName } from './safety';
import { toolsFor } from './tools';
import { allows, orderBlockers } from './capabilities';
import { rememberCustomer } from './customer';
import { matchZones } from './zones';
import { cartLines, isUnpriced, loadAgentMenu, quoteDraft, type MenuGroup, type MenuProduct } from './tools/menu';
import { catalogItemOf } from './tools/menu';
import { catalogAliasesFor, catalogCovers, isCatalogWord, namesProduct, productKind, rankCatalog, tokenSimilarity } from './catalog-search';
import { CATALOG_STOPWORDS } from './catalog-lexicon';
import { track } from './telemetry';
import type { ToolContext, ToolKind, ToolOutput } from './types';

// Atendente LOCAL (determinístico): assume a conversa quando o atendente de IA não está disponível ou falhou, para o cliente NUNCA cair no menu
// numerado. Ele não tem lógica de vendas própria: fala com as MESMAS ferramentas do agente de IA (cardápio real, motor de preços, cupom,
// personalização, place_order com confirmação em dois passos, entrega/retirada, pagamentos, atendente humano) e guarda tudo na MESMA memória
// persistente (WhatsappConversation.agentMemory), então a conversa continua sem reiniciar quando o motor muda.
// O que não é de pedido (horários, endereço da loja, promoções, reservas, status) continua com o robô clássico, por delegação. A base de conhecimento do dono
// é consultada aqui mesmo, pela mesma ferramenta do agente de IA (search_knowledge), antes de dizer que algo não existe.

export type LocalAction = { tool: string; kind: ToolKind; ok: boolean; args: unknown; result: unknown; summary: string; durationMs: number };
export type LocalSellerArgs = {
  db: PrismaClient; env: BotEnv; now: Date; conversationId: string; messageId: string; text: string;
  memory: AgentMemory; customer: { phone: string | null; name: string | null };
  // The classic bot is in the middle of its own question (a reservation, a cancellation): a "sim" may belong to it.
  classicFlow?: boolean;
  greetingDue?: boolean; dryRun?: boolean;
  saveMemory?(memory: AgentMemory): Promise<void>;
  recordAction?(action: LocalAction): Promise<void>;
};
export type LocalSellerResult = { handled: boolean; replies: string[]; intent: string; handoff?: { reason: string; summary: string }; optOut?: boolean; memory: AgentMemory };

const brl = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`;
const STOP = new Set(['de', 'do', 'da', 'dos', 'das', 'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'com', 'sem', 'para', 'pra', 'por', 'e', 'no', 'na', 'em', 'se', 'que', 'ou', 'meu', 'minha', 'favor', 'ai', 'ae', 'quero', 'queria', 'gostaria', 'vou', 'vamos', 'tem', 'tens', 'voces', 'vcs', 'ta', 'esta', 'sao', 'eu', 'voce', 'mais', 'so', 'ja', 'agora', 'hoje', 'oi', 'ola', 'bom', 'boa', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada', 'valeu', 'pode', 'poderia', 'me', 'mim', 'traz', 'coloca', 'adiciona', 'manda', 'pedir', 'pedido', 'quanto', 'custa', 'preco', 'valor', 'total', 'subtotal', 'fica', 'deu', 'the', 'isso', 'esse', 'essa', 'este', 'esta', 'outro', 'outra', 've', 'ver', 'acrescenta', 'acrescente', 'adicione', 'inclui', 'inclua', 'muda', 'mude', 'troca', 'troque', 'tira', 'tire', 'retira', 'retire', 'remove', 'remova']);
// RM VENDEDOR IA 3.0: Expandido para incluir variações comuns de digitação e gírias
const SOCIAL_WORDS = new Set(['oi', 'oii', 'oie', 'oia', 'oiee', 'ola', 'olaa', 'oka', 'okaa', 'okai', 'eai', 'eae', 'opa', 'opaa', 'salve', 'fala', 'falaa', 'alo', 'alou', 'hey', 'hello', 'hi', 'bom', 'boa', 'dia', 'tarde', 'noite', 'tudo', 'bem', 'td', 'beleza', 'blz', 'blza', 'show', 'showw', 'top', 'topp', 'certo', 'certinho', 'ok', 'okay', 'oks', 'ta', 'tah', 'como', 'vai', 'voce', 'vc', 'vcs', 'esta', 'tambem', 'tbm', 'tmb', 'e', 'eh', 'ai', 'ae', 'obrigado', 'obrigada', 'obgd', 'obgdo', 'valeu', 'vlw', 'brigado', 'brigada', 'de', 'tranquilo', 'tranquila', 'suave', 'sussa', 'legal', 'joia', 'joinha', 'perfeito', 'combinado', 'entendi', 'entendido', 'aham', 'ahan', 'uhum', 'hum', 'hmm', 'hehe', 'haha', 'rs', 'rsrs', 'entao', 'pois', 'ne', 'neh', 'meu', 'minha', 'amigo', 'amiga', 'brother', 'mano', 'cara']);

// "Quero X", "gostaria de um X", "me vê um X": the customer is asking for something, even when X is not in the catalog.
const WISH = /\b(quero|queria|gostaria|vou querer|me ve|me traz|acrescenta|acrescente|inclui|inclua|adiciona|coloca|manda|pede|traz|bota|vou de)\b/;
// "Quero saber/falar/ver...": wants information or help, not a product.
const NOT_A_PRODUCT_WISH = /\b(quero|queria|gostaria)( de| que)? (saber|falar|ver|conhecer|entender|perguntar|tirar|reclamar|agradecer|voces|voce|alguem|ajuda|informacao|informacoes|mudar|trocar|alterar|continuar|receber|trabalhar)\b/;
// Words that go with a request but never name a product.
const REQUEST_NOISE = new Set(['mandar', 'enviar', 'fechar', 'finalizar', 'comprar', 'encomendar', 'comer', 'beber', 'tomar', 'querer', 'pessoa', 'pessoas', 'hora', 'horas', 'domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'semana', 'por', 'favor', 'urgente', 'rapido', 'depois', 'antes', 'tres', 'dois', 'duas', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'unidade', 'unidades', 'verdade', 'alias', 'melhor', 'apenas', 'somente']);
// Long lists are shown in pages; the customer walks through all of them.
const PAGE = 8;
const NEXT_PAGE = /^(mais|ver mais|mostra(r)? mais|proxim[oa]s?|continua(r)?|tem mais|mais opcoes|outras( opcoes)?|quero ver mais)$/;

const flatOf = (text: string) => text.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
// "3x pastel", "2 x coca": the multiplier already is the quantity, the rest names the item.
const withMultiplier = (value: string) => value.replace(/\b(\d{1,3})\s*x\b/g, '$1');
const canonicalWords = (value: string) => flatOf(canonical(value)).split(' ').filter(Boolean);

// Two words name the same thing when the universal search engine's token similarity says so (plural/gender ending, contained word, typos, n-grams).
export function similar(a: string, b: string): boolean {
  const x = flatOf(canonical(a)).replace(/ /g, ''); const y = flatOf(canonical(b)).replace(/ /g, '');
  if (!x || !y) return false;
  return tokenSimilarity(x, y) >= 0.75;
}
export type Scored = { product: MenuProduct; score: number; nameHits: number };
const tieLimit = (top: number) => Math.max(0.05, top * 0.03);
// Universal catalog search (same engine the AI agent's search_menu uses): ranks the real menu for what the customer wrote —
// any segment, synonyms, typos, accents, category, options (flavors/sizes/addons), recipe ingredients, description and the owner's aliases.
export function scoreProducts(products: MenuProduct[], words: string[], aliases: { term: string; target: string }[] = []): Scored[] {
  if (products.length === 0 || words.length === 0) return [];
  const byId = new Map(products.map(product => [product.id, product]));
  const allNames = products.flatMap(product => [product.name, product.category]);
  const ranked = rankCatalog(products.map(product => ({ ...catalogItemOf(product), aliases: catalogAliasesFor(aliases, product, allNames) })), words.join(' '));
  return ranked.hits.map(hit => ({ product: byId.get(hit.id)!, score: hit.score, nameHits: hit.nameHits })).filter(entry => Boolean(entry.product));
}
// Two catalog rows can be the same item typed twice ("Pastel de carne" / "Pastel de Carne", different ids and prices): they are one
// offering for the customer, never a question. Identity is kept by picking one real row (available, regular product, lowest official price).
const productNameKey = (name: string) => canonicalWords(name).join(' ');
const duplicateRank = (a: MenuProduct, b: MenuProduct) =>
  Number(b.available) - Number(a.available) || Number(a.isCombo) - Number(b.isCombo) || (a.promo ?? a.price) - (b.promo ?? b.price) || a.id.localeCompare(b.id);
export function collapseSameName(list: MenuProduct[]): MenuProduct[] {
  const groups = new Map<string, MenuProduct[]>();
  const order: string[] = [];
  for (const product of list) {
    const key = productNameKey(product.name);
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key)!.push(product);
  }
  return order.map(key => {
    const group = groups.get(key)!;
    if (group.length === 1) return group[0];
    const chosen = [...group].sort(duplicateRank)[0];
    track('catalog.duplicate_name', { name: group[0].name, ids: group.map(item => item.id), chosen: chosen.id });
    return chosen;
  });
}
export const pickOne = (scored: Scored[]): MenuProduct | null => {
  if (!scored.length || scored[0].nameHits === 0) return null;
  const top = collapseSameName(scored.filter(item => Math.abs(item.score - scored[0].score) <= tieLimit(scored[0].score)).map(item => item.product));
  return top.length === 1 ? top[0] : null;
};
export const pickAmbiguous = (scored: Scored[]): MenuProduct[] => {
  if (!scored.length || scored[0].nameHits === 0) return [];
  return collapseSameName(scored.filter(item => Math.abs(item.score - scored[0].score) <= tieLimit(scored[0].score)).slice(0, 6).map(item => item.product));
};

const ORDINALS: Record<string, number> = { primeiro: 0, primeira: 0, segundo: 1, segunda: 1, terceiro: 2, terceira: 2, quarto: 3, quarta: 3, quinto: 4, quinta: 4, sexto: 5, sexta: 5 };
// "o segundo", "2", "opção 2": which item of a list the customer just saw is meant.
export function ordinalIndex(flat: string): number | null {
  for (const word of flat.split(' ')) if (word in ORDINALS) return ORDINALS[word];
  const digits = flat.match(/^(?:o |a |opcao |numero )?(\d{1,2})$/);
  if (digits) { const value = Number(digits[1]); return value >= 1 ? value - 1 : null; }
  return null;
}
export const wantsThatOne = (flat: string) => /^(esse|essa|isso|esse mesmo|essa mesma|o mesmo|a mesma|aquele|aquela|desse|dessa)$/.test(flat.trim());

// Descriptive qualifiers that do not distinguish one option from another ("Frango grelhado" vs "Bife acebolado": the protein is the choice).
const OPTION_QUALIFIER = new Set(['grelhado', 'grelhada', 'assado', 'assada', 'frito', 'frita', 'cozido', 'cozida', 'acebolado', 'acebolada', 'empanado', 'empanada', 'caseiro', 'caseira', 'natural', 'tradicional', 'especial', 'casa', 'preparado', 'feito', 'hora', 'artesanal']);
export function pickOptions(group: MenuGroup, words: string[], flat: string, useOrdinal = true): MenuGroup['options'] {
  const ordinal = useOrdinal ? ordinalIndex(flat) : null;
  if (ordinal !== null && group.options[ordinal]) return [group.options[ordinal]];
  const groupWords = new Set(canonicalWords(group.name).filter(word => word.length >= 3 && !STOP.has(word)));
  const out: MenuGroup['options'] = [];
  for (const option of group.options) {
    const allWords = canonicalWords(option.name).filter(word => word.length >= 3 && !STOP.has(word) && !OPTION_QUALIFIER.has(word));
    if (allWords.length === 0) continue;
    // Words that merely repeat the group's own name ("Borda" in "Borda Catupiry") do not distinguish the choices of that group.
    const withoutGroup = allWords.filter(word => !groupWords.has(word));
    const optionWords = withoutGroup.length > 0 ? withoutGroup : allWords;
    // Every distinguishing word of the option must be there ("Queijo" matches "queijo"; "Queijo extra" only with "queijo extra").
    if (optionWords.every(target => words.some(word => similar(word, target)))) out.push(option);
    if (out.length >= Math.max(1, group.max)) break;
  }
  return out;
}

export function weightIn(raw: string, flat: string): number | null {
  const match = flat.match(/\b(\d{1,2})(?:[.,]?(\d{1,2}))?\s*(kg|quilo|quilos)\b/);
  if (match) { const value = Number(`${match[1]}.${match[2] ?? '0'}`); return value > 0 && value <= 50 ? value : null; }
  if (/\bmeio quilo\b/.test(flat)) return 0.5;
  const lone = raw.replace(/\s+/g, '').match(/^(\d{1,2})[.,](\d{1,2})$/);
  if (lone) { const value = Number(`${lone[1]}.${lone[2]}`); return value > 0 && value <= 50 ? value : null; }
  return null;
}

export function paymentWord(flat: string): string | null {
  if (/\bpix\b/.test(flat)) return 'pix';
  if (/\b(cartao de credito|credito)\b/.test(flat)) return 'crédito';
  if (/\b(cartao de debito|debito)\b/.test(flat)) return 'débito';
  if (/\bcartao\b/.test(flat)) return 'cartão';
  if (/\b(dinheiro|especie|cash)\b/.test(flat)) return 'dinheiro';
  if (/\b(vale|voucher|ticket|alimentacao|refeicao)\b/.test(flat)) return 'vale';
  return null;
}

export function cleanAddress(raw: string): string {
  const stripped = raw.replace(/^(meu endereço( é| e)?|endereço( é| e)?|moro (na|no|em)|mora (na|no|em)|entrega (na|no|em)|pode entregar (na|no|em)|é na|e na|na|no|em)\s+/i, '').replace(/[.!?]+$/, '').trim();
  return (stripped || raw).slice(0, 300);
}
// "Tira o de queijo e acrescenta 2 cocas": cada comando é executado, na ordem, sobre o mesmo carrinho.
const COMMAND_SPLIT = /\s*(?:[,;.!]\s*|\s+e\s+)(?=(?:tira|tire|retira|retire|remove|remova|acrescenta|acrescente|adiciona|adicione|coloca|coloque|inclui|inclua|troca|troque|muda|mude)\b)/i;
export async function runLocalSeller(args: LocalSellerArgs): Promise<LocalSellerResult> {
  const clauses = args.memory.order.items.length > 0 ? args.text.split(COMMAND_SPLIT).map(clause => clause.trim()).filter(Boolean) : [];
  if (clauses.length < 2) return runClause(args);
  const results: LocalSellerResult[] = [];
  let memory = args.memory;
  for (const text of clauses) {
    const result = await runClause({ ...args, text, memory });
    memory = result.memory;
    if (!result.handled) continue;
    results.push(result);
    if (result.handoff) break;
  }
  if (results.length === 0) return runClause({ ...args, memory });
  const last = results[results.length - 1];
  // Dos comandos anteriores fica só a confirmação; o resumo atualizado vem do último.
  const confirmations = results.slice(0, -1).map(result => result.replies[0]?.split('\n\n')[0] ?? '').filter(Boolean);
  return { ...last, replies: chunkMessage([...confirmations, ...last.replies].join('\n\n'), 1500).slice(0, 4), memory };
}

async function runClause(args: LocalSellerArgs): Promise<LocalSellerResult> {
  const { env, now } = args;
  const agent = env.settings.whatsapp.agent;
  const dryRun = Boolean(args.dryRun);
  const memory = pruneMemory(args.memory, now);
  await rememberCustomer(args.db, env.tenantId, agent, args.customer.phone, memory);
  const raw = args.text.trim().slice(0, 1000);
  const text = canonical(raw);
  const flat = withMultiplier(flatOf(text));
  const words = flat.split(' ').filter(Boolean);
  const meaningful = words.filter(word => word.length >= 3 && !STOP.has(word) && !isNumberWord(word) && !/^\d+$/.test(word));
  const customerName = safeName(memory.profile.name ?? args.customer.name);
  const firstName = customerName ? customerName.split(' ')[0] : null;
  const who = firstName ? `, ${firstName}` : '';

  const byName = new Map(toolsFor(agent).map(tool => [tool.name, tool]));
  const aliases = agent.catalogAliases ?? [];
  const rankMenu = (list: MenuProduct[], input: string[]) => scoreProducts(list, input, aliases);
  // What the customer is asking for, in words that could name a product; empty when the message is not a request for a product.
  const termsOf = (list: string[]) => list.filter(word => word.length >= 3 && !STOP.has(word) && /^[a-z]+$/.test(word) && !CATALOG_STOPWORDS.has(word) && !REQUEST_NOISE.has(word) && !SOCIAL_WORDS.has(word) && !isNumberWord(word));
  const productTerms = termsOf(words);
  const namesFood = productTerms.some(word => isCatalogWord(word));
  const wishes = WISH.test(flat) && !NOT_A_PRODUCT_WISH.test(flat);
  const requested = (wishes && (namesFood || words.length <= 7)) || (namesFood && words.length <= 4) ? productTerms : [];
  const calledTools = new Set<string>();
  const startedAt = Date.now();
  const ctx: ToolContext = {
    db: args.db, env, agent, now, dryRun, tenantId: env.tenantId, unitId: env.unitId, conversationId: args.conversationId, messageId: args.messageId,
    inboundText: raw, customer: args.customer, memory, saveMemory: async () => { if (!dryRun) await args.saveMemory?.(memory); },
  };

  async function invoke(toolName: string, input: Record<string, unknown> = {}): Promise<ToolOutput> {
    calledTools.add(toolName);
    const tool = byName.get(toolName);
    if (!tool) return { ok: false, error: { code: 'UNKNOWN_TOOL', message: 'Isso não está liberado para o atendimento automático.' }, summary: toolName };
    const started = Date.now();
    const parsed = tool.schema.safeParse(input);
    let out: ToolOutput;
    if (!parsed.success) out = { ok: false, error: { code: 'INVALID_ARGS', message: 'Argumentos inválidos.' }, summary: `${toolName}: argumentos inválidos` };
    else {
      try { out = await tool.run(ctx, parsed.data as never); }
      catch { out = { ok: false, error: { code: 'TOOL_ERROR', message: 'Erro interno ao executar. Tente de novo; se persistir, chame um atendente.' }, summary: `${toolName}: erro` }; }
    }
    if (!dryRun && args.recordAction) await args.recordAction({ tool: toolName, kind: tool.kind, ok: out.ok, args: parsed.success ? parsed.data : input, result: out.ok ? { summary: out.summary, ...(out.wrote ? { data: out.data } : {}) } : { error: out.error }, summary: out.summary.slice(0, 300), durationMs: Date.now() - started }).catch(() => undefined);
    return out;
  }

  const lead: string[] = [];
  const finish = (intent: string, reply: string | string[], extra: Partial<LocalSellerResult> = {}): LocalSellerResult => {
    const all = [...lead, ...(Array.isArray(reply) ? reply : [reply])].filter(part => part && part.trim());
    return { handled: true, intent, replies: all.flatMap(part => chunkMessage(part, 1500)).slice(0, 4), memory, ...extra };
  };
  const clearLocal = () => { memory.local = { awaiting: undefined, candidates: [], productId: undefined, groupId: undefined, optionIds: [], quantity: undefined, weightKg: undefined, lineId: undefined, swapLineId: undefined, misses: 0, remove: [], points: undefined }; };

  let menuCache: MenuProduct[] | null = null;
  const menu = async () => (menuCache ??= await loadAgentMenu(ctx));
  let zonesCache: { id: string; name: string; fee: unknown; neighborhoods: string[] }[] | null = null;
  const zones = async () => (zonesCache ??= await args.db.deliveryZone.findMany({ where: { tenantId: env.tenantId, active: true, ...(env.unitId ? { OR: [{ unitId: env.unitId }, { unitId: null }] } : {}) }, select: { id: true, name: true, fee: true, neighborhoods: true }, orderBy: { name: 'asc' }, take: 60 }));
  const handoffText = () => renderTemplate(agent.handoffMessage.trim() || env.templates('handoff').body, { nome: firstName ?? 'cliente', restaurante: env.restaurant });
  type PayMethod = { id?: string; name: string; type?: string; allowsChange?: boolean };
  async function paymentMethods(): Promise<PayMethod[]> {
    const out = await invoke('list_payment_methods', {});
    return (out.ok ? (out.data as { methods?: PayMethod[] } | undefined)?.methods : undefined) ?? [];
  }
  const numbered = (names: string[]) => names.map((name, index) => `${index + 1}. ${name}`).join('\n');
  const paymentList = async () => `Aceitamos:\n${numbered((await paymentMethods()).map(method => method.name))}\nPode responder com o número ou o nome.`;
  const notPermitted = () => `Não consigo concluir o pedido por aqui: o estabelecimento não liberou ${orderBlockers(agent).join(', ')}.${allows(agent, 'humanHandoff') ? ' Se quiser, digite *atendente* que uma pessoa ajuda você.' : ''}`;
  const zoneQuestion = (labels: string[]) => (labels.length === 1 ? `Você quer dizer *${labels[0]}*, certo?` : `Qual destes é o seu bairro?\n${numbered(labels)}`);

  async function missingPrompt(missing: string[]): Promise<string> {
    const first = missing[0];
    if (!first) return 'Quer fechar o pedido agora?';
    if (first === 'itens do pedido') return 'O que você gostaria de pedir?';
    if (first === 'entrega ou retirada') return 'É para entrega ou você prefere retirar no local?';
    if (first === 'endereço de entrega') return 'Me passa o endereço de entrega completo (rua, número e bairro)?';
    if (first === 'bairro/região de entrega') return 'Qual o bairro da entrega?';
    if (first === 'forma de pagamento' || first === 'forma de pagamento válida') return orderBlockers(agent).length > 0 ? notPermitted() : `Como prefere pagar? ${await paymentList()}`;
    if (first === 'nome do cliente') return 'Como posso te chamar?';
    if (first === 'telefone de contato') return 'Me passa um número de telefone de contato, por favor?';
    return `Ainda falta: ${first}.`;
  }

  type QuoteView = { ok: boolean; lines: string[]; totals: string[]; short: string; missing: string[] };
  async function quoteView(): Promise<QuoteView> {
    const quoted = await quoteDraft(ctx);
    if (!quoted.ok) return { ok: false, lines: [], totals: [], short: '', missing: [] };
    const q = quoted.quote; const draft = memory.order;
    const lines = cartLines(q.lines);
    const totals: string[] = [`Subtotal: ${brl(q.subtotal)}`];
    if (q.discount > 0) totals.push(`Desconto${q.coupon ? ` (${q.coupon.code})` : ''}: −${brl(q.discount)}`);
    if (draft.fulfillment === 'DELIVERY') totals.push(`Entrega${memory.delivery.zoneName ? ` (${memory.delivery.zoneName})` : ''}: ${q.deliveryFee === 0 ? 'grátis' : q.deliveryFee === null ? 'a confirmar' : brl(q.deliveryFee)}`);
    if (q.total !== null) totals.push(`*Total: ${brl(q.total)}*`);
    return { ok: true, lines, totals, short: q.total !== null ? `Total: ${brl(q.total)}` : `Subtotal: ${brl(q.subtotal)}`, missing: q.missing };
  }

  async function cartReply(intro: string, options: { full?: boolean; askNext?: boolean } = {}): Promise<string> {
    const view = await quoteView();
    const parts: string[] = [intro];
    if (view.ok && view.lines.length) parts.push(options.full ? `*Seu pedido:*\n${view.lines.join('\n')}\n${view.totals.join('\n')}` : view.short);
    if (view.ok && options.askNext !== false) parts.push(await missingPrompt(view.missing));
    return parts.filter(Boolean).join('\n\n');
  }
  function describeChoice(product: MenuProduct, optionIds: string[], quantity: number, weightKg?: number): string {
    const names = optionIds.map(id => product.groups.flatMap(group => group.options).find(option => option.id === id)?.name).filter((name): name is string => Boolean(name));
    return `${quantity}${weightKg ? ` (${weightKg} kg)` : 'x'} ${product.name}${names.length ? ` (${names.join(', ')})` : ''}`;
  }
const HALF_SIGNAL = /\b(meio a meio|meia a meia|metade|dois sabores|2 sabores|meia |meio )\b/;
const HALF_OPTION_STOP = new Set(['meia', 'meio', 'metade', 'sabores', 'sabor', 'dois', 'duas', 'inteira', 'inteiro', 'pizza']);

function groupQuestion(product: MenuProduct, group: MenuGroup, already: string[] = []): string {
    const label = group.name.split(' — ')[0].toLowerCase();
    const remaining = group.options.filter(option => !already.includes(option.id));
    const list = (remaining.length ? remaining : group.options).slice(0, 10);
    const options = list.map(option => `${option.name}${option.price ? ` (+${brl(option.price)})` : ''}`).join(', ');
    if (already.length > 0 && group.max > 1) {
      const chosen = already.map(id => group.options.find(option => option.id === id)?.name).filter(Boolean).join(', ');
      const rule = group.pricingMode === 'HIGHEST' ? ' (vale o maior valor)' : group.pricingMode === 'AVERAGE' ? ' (média dos sabores)' : '';
      return `Já anotei ${chosen}. Qual o outro ${group.name.toLowerCase()} do ${product.name}?${rule} Temos: ${options}.`;
    }
    const rule = group.pricingMode === 'HIGHEST' ? ' (vale o maior valor)' : group.pricingMode === 'AVERAGE' ? ' (média dos escolhidos)' : '';
    return `Qual ${label} do ${product.name}?${rule} Temos: ${options}.`;
  }
  function addonQuestion(product: MenuProduct, groups: MenuGroup[]): string {
    const options = groups.slice(0, 3).flatMap(group => group.options.slice(0, 6)).map(option => `${option.name}${option.price ? ` (+${brl(option.price)})` : ''}`).join(', ');
    return `Quer adicionar algum adicional no ${product.name}? Temos: ${options}. Se não quiser, é só dizer "não".`;
  }
  async function awaitingQuestion(): Promise<string | null> {
    const state = memory.local;
    if (!state.awaiting) return null;
    const products = await menu();
    if (state.awaiting === 'PRODUCT_CONFIRM' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (product) return `Quer que eu adicione *${product.name}* ao pedido?`;
    }
    if (state.awaiting === 'REDEEM') return 'Quantos pontos você quer usar? Pode dizer só o número (ex.: 200).';
    if (state.awaiting === 'PRODUCT' && state.candidates.length) {
      const candidates = state.candidates.map(id => products.find(product => product.id === id)).filter((product): product is MenuProduct => Boolean(product));
      if (candidates.length) return `Temos: ${candidates.map(product => `${product.name}${product.available ? '' : ' (indisponível)'}${product.promo !== null ? ` (${brl(product.promo)})` : ''}`).join(', ')}. Qual você prefere?`;
    }
    if (state.awaiting === 'OPTION' && state.productId && state.groupId) {
      const product = products.find(item => item.id === state.productId); const group = product?.groups.find(item => item.id === state.groupId);
      if (product && group) return groupQuestion(product, group, state.optionIds.filter(id => group.options.some(option => option.id === id)));
    }
    if (state.awaiting === 'ADDON' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (product) return addonQuestion(product, product.groups.filter(group => group.min === 0 && group.max > 0));
    }
    if (state.awaiting === 'WEIGHT' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (product) return `Qual peso de ${product.name} você quer? (ex.: 0,5 kg ou 1 kg)`;
    }
    if (state.awaiting === 'ZONE' && state.zoneLabels?.length) return zoneQuestion(state.zoneLabels);
    if (state.awaiting === 'CHANGE') return 'Vai precisar de troco? Se sim, para quanto?';
    if (state.awaiting === 'ADDRESS' && memory.profile.addresses[0]) return `Entrego em *${memory.profile.addresses[0]}*?`;
    if (state.awaiting === 'SWAP') return 'Por qual item você quer trocar? Me diz o nome, por favor.';
    return null;
  }
  async function nextStepQuestion(): Promise<string> { return (await awaitingQuestion()) ?? await missingPrompt((await quoteView()).missing); }
  function pendingSummary(): string {
    const items = memory.order.items.map(item => `${item.quantity}x ${item.name}${item.optionNames.length ? ` [${item.optionNames.join(', ')}]` : ''}`).join('; ');
    const open = memory.local.awaiting ? ' Tinha uma pergunta em aberto sobre o pedido.' : '';
    return `Cliente disse: "${raw.slice(0, 200)}". Carrinho: ${items || '(vazio)'}.${open}`.slice(0, 700);
  }
  async function addPendingToCart(product: MenuProduct, extraOptionIds: string[], options: { quiet?: boolean } = {}): Promise<string> {
    const state = memory.local;
    const optionIds = [...new Set([...state.optionIds, ...extraOptionIds])];
    const quantity = Math.max(1, Math.min(99, state.quantity ?? 1));
    const weightKg = state.weightKg; const swapLineId = state.swapLineId;
    const added = await invoke('update_order_draft', { addItems: [{ productId: product.id, quantity, ...(weightKg ? { weightKg } : {}), optionIds, ...(state.remove.length ? { removeIngredients: state.remove } : {}) }] });
    const label = describeChoice(product, optionIds, quantity, weightKg);
    if (!added.ok) { clearLocal(); return `Não consegui adicionar ${product.name}: ${added.error?.message ?? 'tente de novo.'}`; }
    if (swapLineId) await invoke('update_order_draft', { removeItems: [{ lineId: swapLineId }] });
    clearLocal();
    return cartReply(`Anotei: ${label} ✅`, { askNext: !options.quiet && !memory.order.queue?.length });
  }
  async function completePending(product: MenuProduct, extraOptionIds: string[]): Promise<LocalSellerResult> {
    return finish('local_order', await addPendingToCart(product, extraOptionIds));
  }
  async function advancePending(product: MenuProduct, wantedHalf = false): Promise<LocalSellerResult> {
    const state = memory.local;
    for (const group of product.groups) {
      if (group.min <= 0) continue;
      const inGroup = state.optionIds.filter(id => group.options.some(option => option.id === id));
      const needed = wantedHalf && group.max >= 2 && group.options.length >= 2 && /sabor|recheio|metade|pizza/i.test(`${group.name} ${product.name} ${product.category}`) ? Math.max(group.min, 2) : group.min;
      if (inGroup.length < needed) { memory.local.awaiting = 'OPTION'; memory.local.groupId = group.id; memory.local.misses = 0; return finish('local_order', groupQuestion(product, group, inGroup)); }
    }
    if (product.byWeight && !state.weightKg) { memory.local.awaiting = 'WEIGHT'; memory.local.misses = 0; return finish('local_order', `${product.name} é vendido por quilo (${brl(product.promo ?? product.price)}/kg). Qual peso você quer?`); }
    const optional = product.groups.filter(group => group.min === 0 && group.max > 0 && group.options.some(option => !state.optionIds.includes(option.id)));
    const chosenOptional = optional.flatMap(group => state.optionIds.filter(id => group.options.some(option => option.id === id)));
    if (optional.length > 0 && ctx.agent.offerAddons && chosenOptional.length === 0 && state.awaiting !== 'ADDON') {
      memory.local.awaiting = 'ADDON'; memory.local.misses = 0;
      return finish('local_order', addonQuestion(product, optional));
    }
    return completePending(product, []);
  }
  async function startProduct(product: MenuProduct, messageWords: string[], options: { swapLineId?: string; quantity?: number; flat?: string } = {}): Promise<LocalSellerResult> {
    if (!product.available) return unavailableReply(product);
    if (isUnpriced(product)) { clearLocal(); return finish('local_order', `Temos *${product.name}*, mas ele está sem preço cadastrado, então não consigo vender por aqui. ${allows(agent, 'humanHandoff') ? 'Digite *atendente* para saber o valor, ou me diga outro item.' : 'Quer escolher outro item?'}`); }
    if (!allows(agent, 'buildCart')) { clearLocal(); return finish('local_order', notPermitted()); }
    const said = options.flat ?? flat;
    const quantity = Math.max(1, Math.min(99, options.quantity ?? quantityIn(words) ?? 1));
    clearLocal();
    memory.local.productId = product.id; memory.local.quantity = quantity; memory.local.swapLineId = options.swapLineId;
    const chosen: string[] = [];
    const optWords = messageWords.filter(word => !HALF_OPTION_STOP.has(word));
    for (const group of product.groups) for (const option of pickOptions(group, optWords.length ? optWords : messageWords, said, false)) if (!chosen.includes(option.id)) chosen.push(option.id);
    memory.local.optionIds = chosen;
    const removalTexts = [...said.matchAll(/\bsem\s+(.{3,25}?)(?=\s+e\s+sem\b|\s*$)/g)].map(match => match[1]);
    memory.local.remove = removalTexts.length ? product.recipeIngredients.filter(ingredient => removalTexts.some(textPart => canonicalWords(ingredient).some(word => word.length >= 3 && textPart.includes(word)))) : [];
    const wantsHalf = HALF_SIGNAL.test(said);
    if (wantsHalf && !product.groups.some(group => group.max >= 2 && group.min > 0)) {
      const multi = (await menu()).find(item => item.available && item.id !== product.id && item.category === product.category && item.groups.some(group => group.max >= 2 && group.min > 0));
      if (multi) return startProduct(multi, messageWords, { ...options, flat: said });
      clearLocal();
      return finish('local_order', `*${product.name}* é vendido com 1 sabor apenas (não tem opção meio a meio cadastrada). Quer pedir *${product.name}* inteira ou escolher outro item?`);
    }
    return advancePending(product, wantsHalf);
  }
  // "Um x-bacon, duas batatas e uma coca" → one text per item. A part only starts a new item when it brings its own quantity/article or names a kind of
  // product; otherwise it belongs to the item before it ("carne e queijo", "sem cebola e com bacon").
  function splitItems(products: MenuProduct[]): string[] {
    // "Pizza grande metade calabresa e metade mussarela" is ONE item (half-and-half), never two separate items.
    if (HALF_SIGNAL.test(flat) && !/[,;\n+]/.test(raw)) return [];
    // "Quero 3 pastéis, sendo 2 de carne e 1 de queijo": the product noun carries to each flavor part ("2 pastéis de carne").
    let source = raw;
    const sendo = raw.match(/^(.*?)[,;]?\s+sendo\s+(.+)$/i);
    if (sendo) {
      const base = termsOf(flatOf(canonical(sendo[1])).split(' ')).filter(word => !isNumberWord(word));
      const tail = sendo[2].split(/\s+e\s+/i).map(piece => {
        const list = withMultiplier(flatOf(canonical(piece))).trim().split(' ').filter(Boolean);
        if (base.length === 0 || !list.length || !(/^\d{1,3}$/.test(list[0]) || isNumberWord(list[0]))) return piece;
        return `${list[0]} ${base.join(' ')} ${list.slice(1).join(' ')}`;
      }).join(' e ');
      source = `${sendo[1]} | ${tail}`;
    }
    const parts: string[] = [];
    for (const piece of source.split(/[,;\n+|]|\s+e\s+|\s+mais\s+/i)) {
      const part = withMultiplier(flatOf(canonical(piece)));
      if (!part) continue;
      const list = part.split(' ').filter(word => !/^(quero|queria|e|mais|tambem)$/.test(word));
      const terms = termsOf(list);
      const counted = /^\d{1,3}$/.test(list[0] ?? '') || Boolean(isNumberWord(list[0] ?? ''));
      const connector = list[counted ? 1 : 0] ?? '';
      const own = terms.length > 0 && (counted ? !/^(com|sem)$/.test(connector) : !/^(com|sem|de)$/.test(connector)) && (counted || list.some(namesProduct));
      // Sabores diferentes do mesmo produto ("um de carne e de queijo") são itens diferentes.
      const previous = parts[parts.length - 1] ?? '';
      const base = previous && list[0] === 'de' ? termsOf(previous.split(/\s+de\s+/)[0].split(' ')) : [];
      const product = base.length ? pickOne(rankMenu(products, base)) : null;
      const otherFlavor = Boolean(product?.groups.some(group => {
        if (group.max !== 1) return false;
        const before = pickOptions(group, previous.split(' '), previous, false); const said = pickOptions(group, list, part, false);
        return before.length === 1 && said.length === 1 && before[0].id !== said[0].id;
      }));
      // Cardápio com um produto por sabor: "de queijo" depois de "pastel de carne" é outro produto.
      const named = base.length ? pickOne(rankMenu(products, [...base, ...terms]))?.id : undefined;
      const otherProduct = Boolean(named && named !== pickOne(rankMenu(products, termsOf(previous.split(' '))))?.id);
      if (otherFlavor || otherProduct) parts.push(`um ${base.join(' ')} ${part}`);
      else if (parts.length === 0 || own) parts.push(part); else if (terms.length > 0 || /\b(com|sem)\b/.test(part)) parts[parts.length - 1] += ` ${part}`;
    }
    // "Dois pastéis de queijo e três de carne": o trecho sem produto ("três de carne") herda o produto do trecho anterior.
    for (let index = 1; index < parts.length; index += 1) {
      const list = parts[index].split(' ');
      if (list[1] !== 'de' || !(/^\d{1,3}$/.test(list[0]) || isNumberWord(list[0])) || pickAmbiguous(rankMenu(products, termsOf(list))).length > 0) continue;
      const base = termsOf(parts[index - 1].split(/\s+de\s+/)[0].split(' '));
      if (base.length) parts[index] = `${list[0]} ${base.join(' ')} ${list.slice(1).join(' ')}`;
    }
    const known = parts.filter(part => pickAmbiguous(rankMenu(products, termsOf(part.split(' ')))).length > 0);
    return known.length > 0 && parts.every(part => termsOf(part.split(' ')).length > 0) ? parts.slice(0, 10) : [];
  }
  async function serveNextItem(): Promise<LocalSellerResult> {
    const [part, ...rest] = memory.order.queue ?? [];
    memory.order.queue = rest.length ? rest : undefined;
    memory.order.updatedAt = touch(now);
    const products = await menu();
    const list = (part ?? '').split(' ').filter(Boolean);
    const useful = list.filter(word => word.length >= 3 && !STOP.has(word) && !isNumberWord(word) && !/^\d+$/.test(word));
    const quantity = quantityIn(list) ?? 1;
    const scored = rankMenu(products, useful);
    const one = pickOne(scored);
    if (one) return startProduct(one, useful, { quantity, flat: part });
    const several = matching(products, useful);
    if (several.length > 1) { const reply = productListReply(several, { ask: true, steps: [useful.join(' ')] }); memory.local.quantity = quantity; return reply; }
    const name = termsOf(list).slice(0, 4).join(' ');
    await invoke('report_unanswered', { question: raw.slice(0, 200) });
    const text = `Não temos *${name}* no nosso cardápio 😕`;
    return finish('local_order', memory.order.queue?.length ? text : `${text}\n${await nextStepQuestion()}`);
  }
  // Everything that matches as well as the best one: by name when the name matched, otherwise (category, ingredient, description) what is comparably close.
  function matching(list: MenuProduct[], input: string[]): MenuProduct[] {
    const scored = rankMenu(list, input);
    if (scored.length === 0) return [];
    const floor = scored[0].nameHits > 0 ? scored[0].score - tieLimit(scored[0].score) : scored[0].score * 0.6;
    return collapseSameName(scored.filter(item => item.score >= floor).map(item => item.product));
  }
  // Registers the address/neighborhood. An approximate name is confirmed first; an unregistered one follows the owner's rule.
  async function applyDelivery(said: string, options: { address?: string; neighborhoodOnly?: boolean } = {}): Promise<LocalSellerResult> {
    const zoneList = await zones();
    const byZone = !['SINGLE', 'UNMAPPED'].includes(env.settings.fulfillment.deliveryFeeMode) && zoneList.length > 0;
    const found = matchZones(zoneList, said);
    const out = await invoke('update_order_draft', { fulfillment: 'DELIVERY', ...(options.address ? { address: options.address } : {}), ...(found.exact ? { neighborhood: found.exact.zone.name } : {}) });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui anotar o endereço.');
    if (byZone && !found.exact && found.candidates.length > 0) {
      const labels = [...new Set(found.candidates.map(item => item.label))].slice(0, 6);
      clearLocal(); memory.local.awaiting = 'ZONE'; memory.local.zoneLabels = labels;
      return finish('local_order', [options.address ? `Anotei a entrega em ${options.address} ✅` : '', zoneQuestion(labels)].filter(Boolean).join('\n'));
    }
    if (byZone && !found.exact && options.neighborhoodOnly) return unmappedZone(said);
    const quoted = await quoteDraft(ctx);
    const fee = quoted.ok ? quoted.quote.deliveryFee : null;
    const feeLine = fee === null ? null : fee === 0 ? 'A entrega sai *grátis*.' : `Taxa de entrega${found.exact ? ` (${found.exact.zone.name})` : ''}: ${brl(fee)}.`;
    const intro = [options.address ? `Anotei a entrega em ${options.address} ✅` : `Entrega no bairro ${found.exact?.label ?? said} ✅`, feeLine].filter(Boolean).join(' ');
    if (memory.order.items.length > 0) return finish('local_order', await cartReply(intro));
    const needZone = quoted.ok && quoted.quote.missing.includes('bairro/região de entrega');
    return finish('local_order', `${intro}\n${needZone ? 'Qual o bairro da entrega?' : 'O que você gostaria de pedir?'}`);
  }
  async function unmappedZone(said: string): Promise<LocalSellerResult> {
    clearLocal();
    const name = said.replace(/^(bairro|no|na|em|é)\s+/i, '').trim().slice(0, 80);
    if (allows(agent, 'freeUnmappedDelivery')) {
      const out = await invoke('update_order_draft', { neighborhood: name });
      if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui anotar o bairro.');
      track('delivery.unmapped', { free: true });
      return finish('local_order', await cartReply(`O bairro ${name} ainda não tem taxa cadastrada, então a entrega sai *grátis* ✅`));
    }
    const names = (await zones()).slice(0, 12).map(zone => zone.name);
    return finish('local_order', `Não encontrei *${name}* entre os bairros que atendemos 😕 Entregamos em: ${names.join(', ')}.\nÉ algum desses${allows(agent, 'takePickup') && env.settings.fulfillment.allowPickup ? ', ou prefere retirar no local' : ''}?`);
  }
  // Short answers to a question about the delivery or the change ("sim", "o segundo", "para 50").
  async function resolveDetails(): Promise<LocalSellerResult | null> {
    const state = memory.local;
    if (state.awaiting === 'ZONE' && state.zoneLabels?.length) {
      const labels = state.zoneLabels; const index = ordinalIndex(flat);
      const picked = labels.length === 1 && isYes(flat) ? labels[0] : index !== null && labels[index] ? labels[index] : matchZones(await zones(), raw).exact?.label;
      clearLocal();
      if (picked) return applyDelivery(picked);
      if (!isNo(flat) && !/\bnenhum\b/.test(flat)) return null;
      // "Não, é no Centro Sul": the correction is already in the answer.
      const other = raw.replace(/^\s*(n[aã]o|nenhum( deles| desses)?)[\s,.!]*/i, '').replace(/[.!]+$/, '').trim();
      return other.length >= 3 ? applyDelivery(other, { neighborhoodOnly: true }) : finish('local_order', 'Certo! Então me diz o nome do seu bairro, por favor.');
    }
    if (state.awaiting === 'ADDRESS') {
      const saved = memory.profile.addresses[0];
      clearLocal();
      if (saved && isYes(flat)) return applyDelivery(saved, { address: saved });
      return isNo(flat) && words.length <= 3 ? finish('local_order', 'Me passa então o endereço de entrega completo (rua, número e bairro)?') : null;
    }
    if (state.awaiting === 'CHANGE') {
      const value = flat.match(/\b(\d{1,5})(?:\s(\d{2}))?\b/);
      clearLocal();
      if (value) {
        const changeFor = Number(`${value[1]}.${value[2] ?? '0'}`);
        const quoted = await quoteDraft(ctx); const total = quoted.ok ? quoted.quote.total ?? quoted.quote.goods : 0;
        if (changeFor < total) { memory.local.awaiting = 'CHANGE'; return finish('local_order', `O pedido está em ${brl(total)}. O troco é para quanto?`); }
        const out = await invoke('update_order_draft', { changeFor });
        return finish('local_order', out.ok ? await cartReply(`Certo, troco para ${brl(changeFor)} ✅`) : out.error?.message ?? 'Não consegui anotar o troco.');
      }
      if (isNo(flat) || /\b(sem troco|trocado|certinho|nao precisa)\b/.test(flat)) return finish('local_order', await cartReply('Combinado, sem troco ✅'));
      if (isYes(flat)) { memory.local.awaiting = 'CHANGE'; return finish('local_order', 'Para quanto é o troco?'); }
    }
    return null;
  }
  // The customer is answering what the cart still needs: the payment by number or name, the neighborhood, an address without the word "rua".
  async function answerMissing(products: MenuProduct[]): Promise<LocalSellerResult | null> {
    if (memory.order.items.length === 0 || memory.local.awaiting || /\?/.test(raw)) return null;
    const missing = (await quoteView()).missing[0];
    if (missing === 'forma de pagamento' || missing === 'forma de pagamento válida') {
      if (orderBlockers(agent).length > 0 || words.length > 6) return null;
      const methods = await paymentMethods(); const index = words.length <= 3 ? ordinalIndex(flat) : null;
      if (index !== null && !methods[index]) return finish('local_order', `Essa opção não existe. ${await paymentList()}`);
      const picked = index !== null ? methods[index] : methods.find(method => { const name = canonicalWords(method.name).join(' '); return name === flat || (name.length >= 4 && ` ${flat} `.includes(` ${name} `)); });
      return picked ? handlePayment(picked) : null;
    }
    const free = words.length <= 12 && detectTopics(text).length === 0 && !isYes(flat) && !isNo(flat) && !quantityOnly(flat) && !/^(tira|remove|troca|adiciona|coloca|quero|mais|cancela|fecha|pode|sem|com)\b/.test(flat) && !pickOne(rankMenu(products, meaningful));
    if (missing === 'bairro/região de entrega' && free && words.length <= 6) return applyDelivery(raw.replace(/[.!]+$/, '').trim(), { neighborhoodOnly: true });
    if (missing === 'endereço de entrega' && free && words.length >= 2 && /\d/.test(flat)) return handleAddress();
    return null;
  }
  async function resolveAwaiting(): Promise<LocalSellerResult | 'again' | null> {
    const state = memory.local;
    if (!state.awaiting) return null;
    const products = await menu();
    // A new subject (hours, address, menu, status, promotions, delivery/payment questions) is answered first and the open question waits:
    // "Tem pastel?" → "qual o horário de vocês?" must answer the hours, not repeat the item confirmation.
    const topicsNow = detectTopics(text).map(item => item.topic);
    const asksInfo = /\?/.test(raw) || /\b(qual|quais|quanto|quantos|como|onde|tem|tens|voces|vcs|funciona|funcionam|aceita|aceitam)\b/.test(flat);
    const otherSubject = topicsNow.some(topic => ['hours', 'order_status', 'reservation_status', 'reserve', 'cancel_existing', 'menu', 'promo'].includes(topic))
      || (topicsNow.includes('address') && /\b(voces|fica|ficam|restaurante|onde)\b/.test(flat))
      || (topicsNow.includes('delivery') && asksInfo)
      || (topicsNow.includes('payment') && asksInfo);
    if (otherSubject) return 'again';
    const negative = isNo(flat) || /\b(nada|sem nada|dispenso|passo|deixa|so isso|nenhum|nenhuma|nao quero)\b/.test(flat);
    if (state.awaiting === 'REDEEM') {
      const wanted = quantityIn(words);
      if (wanted) { const points = wanted * (/\bmil\b/.test(flat) ? 1000 : 1); return redeemPointsReply(points); }
      if (negative) { clearLocal(); return finish('local_order', `Tudo bem${who}! Não fiz nenhum resgate.`); }
      state.misses += 1;
      if (state.misses >= 2) { clearLocal(); return 'again'; }
      return finish('local_order', 'Quantos pontos você quer usar? Pode dizer só o número (ex.: 200).');
    }
    if (state.awaiting === 'PRODUCT_CONFIRM' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (!product) { clearLocal(); return 'again'; }
      const confirms = isYes(flat) || wantsThatOne(flat) || (/^(quero|pode|manda|bora|claro|adiciona|coloca|bota|vai)\b/.test(flat) && !/\b(pedido|cardapio)\b/.test(flat));
      if (confirms) return startProduct(product, meaningful);
      if (negative) { clearLocal(); return finish('local_order', `Tudo bem${who}! Quer ver outra coisa do cardápio?`); }
      const another = pickOne(rankMenu(products, meaningful));
      if (another && another.id !== product.id) { clearLocal(); return startProduct(another, meaningful); }
      // Outra intenção (iniciar pedido, cardápio, cancelar...): solta a confirmação do item e deixa o fluxo normal responder.
      clearLocal();
      return 'again';
    }
    if (state.awaiting === 'PRODUCT' && state.candidates.length) {
      // The list is searched again from what was asked, so every product of a huge catalog can be reached, not only the page on screen.
      const steps = state.listTerms ?? []; const offset = state.listOffset ?? 0;
      const page = state.candidates.map(id => products.find(product => product.id === id)).filter((product): product is MenuProduct => Boolean(product));
      const candidates = steps.length > 0 ? steps.reduce((list, step) => matching(list, step.split(' ')), products) : page;
      if (steps.length > 0 && NEXT_PAGE.test(flat)) {
        const kept = { quantity: state.quantity, swapLineId: state.swapLineId };
        if (offset + PAGE >= candidates.length) return finish('local_order', 'Essas foram todas as opções. Qual você prefere? Pode dizer o número ou o nome.');
        const reply = productListReply(candidates, { ask: true, steps, offset: offset + PAGE });
        Object.assign(memory.local, kept);
        return reply;
      }
      // Items are numbered across pages ("12" is the 12th); "o segundo" is the second one on screen.
      const typed = flat.match(/^(?:o |a |opcao |numero |item )?(\d{1,5})$/);
      const spoken = ordinalIndex(flat);
      const ordinal = typed ? Number(typed[1]) - 1 : spoken === null ? null : spoken + offset;
      // "Quero dois pastéis" → list → "carne": still two. A lone "2" picks the second of the list, it is not a quantity.
      const quantity = (ordinal === null ? quantityIn(words) : null) ?? state.quantity ?? 1;
      if (ordinal !== null && candidates[ordinal]) return startProduct(candidates[ordinal], meaningful, { swapLineId: state.swapLineId, quantity });
      if (wantsThatOne(flat) && candidates.length === 1) return startProduct(candidates[0], meaningful, { swapLineId: state.swapLineId, quantity });
      const several = splitItems(candidates);
      if (several.length > 1 && new Set(several.map(part => pickOne(rankMenu(candidates, termsOf(part.split(' '))))?.id).filter(Boolean)).size > 1) {
        clearLocal(); memory.order.queue = several; memory.order.updatedAt = touch(now);
        return serveNextItem();
      }
      const chosen = pickOne(rankMenu(candidates, meaningful));
      if (chosen) return startProduct(chosen, meaningful, { swapLineId: state.swapLineId, quantity });
      // "Carne" with two meat options in the list: keep only those and ask again.
      const narrowed = pickAmbiguous(rankMenu(candidates, meaningful)).length > 0 ? matching(candidates, meaningful) : [];
      if (narrowed.length > 1 && narrowed.length < candidates.length) {
        const swapLineId = state.swapLineId;
        const reply = productListReply(narrowed, { ask: true, steps: steps.length > 0 ? [...steps, meaningful.join(' ')] : undefined });
        memory.local.swapLineId = swapLineId; memory.local.quantity = quantity;
        return reply;
      }
      // Asked for something else (one product, several, or one that does not exist): answer that instead of repeating the list.
      const elsewhere = rankMenu(products, meaningful);
      if (pickOne(elsewhere) || (narrowed.length === 0 && (pickAmbiguous(elsewhere).length > 0 || (requested.length > 0 && namesFood)))) { clearLocal(); return 'again'; }
      state.misses += 1;
      if (state.misses >= 3) { clearLocal(); return 'again'; }
      return finish('local_order', `Temos: ${page.map(product => `${product.name}${product.available ? '' : ' (indisponível)'}`).join(', ')}. Qual você prefere?`);
    }
    if (state.awaiting === 'OPTION' && state.productId && state.groupId) {
      const product = products.find(item => item.id === state.productId);
      const group = product?.groups.find(item => item.id === state.groupId);
      if (!product || !group) { clearLocal(); return 'again'; }
      // "Um de cada" answering "Qual sabor?": one line of the item for every available option of the group.
      // "Dois de queijo e três de carne": cada trecho traz a própria quantidade e o próprio sabor, e vira uma linha do carrinho.
      const portions = group.max === 1 ? raw.split(/[,;+\n]|\s+e\s+|\s+mais\s+/i).map(piece => {
        const list = canonicalWords(piece); const found = pickOptions(group, list, list.join(' '), false);
        return { quantity: quantityIn(list), option: found.length === 1 ? found[0] : null };
      }).filter((portion): portion is { quantity: number; option: MenuGroup['options'][number] } => Boolean(portion.quantity && portion.option)) : [];
      const each = /\bde cada\b/.test(flat) && group.max === 1 && group.options.length >= 2;
      if (each || portions.length >= 2) {
        const otherGroups = state.optionIds.filter(id => !group.options.some(option => option.id === id));
        const same = Math.max(1, Math.min(99, state.quantity ?? 1));
        const weightKg = state.weightKg; const swapLineId = state.swapLineId; const remove = state.remove;
        const lines = each ? group.options.slice(0, 12).map(option => ({ option, quantity: same })) : portions.map(portion => ({ option: portion.option, quantity: Math.min(99, portion.quantity) }));
        const labels = lines.map(line => describeChoice(product, [...otherGroups, line.option.id], line.quantity, weightKg));
        let failed: string | null = null;
        for (const { option, quantity } of lines) {
          const added = await invoke('update_order_draft', { addItems: [{ productId: product.id, quantity, ...(weightKg ? { weightKg } : {}), optionIds: [...new Set([...otherGroups, option.id])], ...(remove.length ? { removeIngredients: remove } : {}) }] });
          if (!added.ok) { failed = added.error?.message ?? 'tente de novo.'; break; }
        }
        if (failed) return finish('local_order', `Não consegui adicionar ${product.name}: ${failed}`);
        if (swapLineId) await invoke('update_order_draft', { removeItems: [{ lineId: swapLineId }] });
        clearLocal();
        return finish('local_order', await cartReply(`Anotei: ${labels.join(', ')} ✅`, { askNext: !memory.order.queue?.length }));
      }
      const picked = pickOptions(group, words.filter(word => !HALF_OPTION_STOP.has(word)), flat);
      if (picked.length) {
        // "Quero três pastéis de carne" respondendo "Qual sabor?": a quantidade dita agora vale. Um número sozinho continua sendo a opção da lista.
        const said = ordinalIndex(flat) === null && !HALF_SIGNAL.test(flat) ? quantityIn(words) : null;
        if (said) state.quantity = Math.min(99, said);
        const before = state.optionIds.filter(id => group.options.some(option => option.id === id));
        const merged = [...new Set([...before, ...picked.map(option => option.id)])];
        if (merged.length > group.max) return finish('local_order', `Em ${group.name.toLowerCase()} de ${product.name} dá para escolher no máximo ${group.max} opção(ões). ${groupQuestion(product, group, before)}`);
        const otherGroups = state.optionIds.filter(id => !group.options.some(option => option.id === id));
        memory.local.optionIds = [...otherGroups, ...merged];
        memory.local.groupId = undefined; memory.local.misses = 0;
        const stillNeedsSecond = HALF_SIGNAL.test(flat) && merged.length < 2 && group.max >= 2;
        return advancePending(product, stillNeedsSecond);
      }
      if (negative) { clearLocal(); return finish('local_order', 'Tudo bem, deixei esse item de lado. Quer escolher outra coisa?'); }
      if (pickOne(rankMenu(products, meaningful))) { clearLocal(); return 'again'; }
      state.misses += 1;
      if (state.misses >= 3) { clearLocal(); return 'again'; }
      return finish('local_order', groupQuestion(product, group, state.optionIds.filter(id => group.options.some(option => option.id === id))));
    }
    if (state.awaiting === 'ADDON' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (!product) { clearLocal(); return 'again'; }
      const optional = product.groups.filter(group => group.min === 0 && group.max > 0);
      if (negative) return completePending(product, []);
      const picked = optional.flatMap(group => pickOptions(group, words, flat));
      if (picked.length) return completePending(product, picked.map(option => option.id));
      if (/\b(pode fechar|fechar|finalizar|troca|tira|remove|quanto|total)\b/.test(flat)) {
        lead.push(await addPendingToCart(product, [], { quiet: true }));
        return 'again';
      }
      // "Quero uma coca" instead of an add-on: the item being configured goes to the cart and the new request is served too.
      if (requested.length > 0 && pickAmbiguous(rankMenu(products, requested)).length > 0) {
        lead.push(await addPendingToCart(product, [], { quiet: true }));
        return 'again';
      }
      if (/^(sim|claro|pode|quero|manda|vai|bora|ok|beleza)\b/.test(flat)) {
        state.misses += 1;
        if (state.misses >= 2) return completePending(product, []);
        return finish('local_order', addonQuestion(product, optional));
      }
      return completePending(product, []);
    }
    if (state.awaiting === 'WEIGHT' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (!product) { clearLocal(); return 'again'; }
      const kg = weightIn(raw, flat);
      if (kg) { memory.local.weightKg = kg; return advancePending(product); }
      state.misses += 1;
      if (state.misses >= 2) { clearLocal(); return 'again'; }
      return finish('local_order', `Qual peso de ${product.name} você quer? (ex.: 0,5 kg ou 1 kg)`);
    }
    if (state.awaiting === 'SWAP' && state.lineId) {
      const chosen = pickOne(rankMenu(products, meaningful));
      if (chosen) { const lineId = state.lineId; clearLocal(); return startProduct(chosen, meaningful, { swapLineId: lineId }); }
      if (negative) { clearLocal(); return finish('local_order', 'Tudo bem, mantive o item como estava. Quer mudar mais alguma coisa?'); }
      state.misses += 1;
      if (state.misses >= 2) { clearLocal(); return 'again'; }
      return finish('local_order', 'Por qual item você quer trocar? Me diz o nome, por favor.');
    }
    clearLocal();
    return null;
  }
  async function socialReply(): Promise<LocalSellerResult> {
    const asksHow = /\b(tudo bem|tudo bom|tudo certo|tudo tranquilo|tudo beleza|como vai|como voce|como esta|beleza|de boa|tranquilo|suave|tudo joia)\b/.test(flat);
    const thanks = /\b(obrigad|valeu|brigad|agradec)\w*/.test(flat);
    // RM VENDEDOR IA 3.0: Reconhecer respostas de continuidade social
    const socialResponse = /^(estou bem|to bem|tudo bem|tudo certo|tudo otimo|tudo joia|beleza|tranquilo|de boa|ok|okay|sim|tudo|isso mesmo|legal|show|top|perfeito|certinho|combinado|entendi)$/i.test(flat);
    const hasWork = memory.order.items.length > 0 || Boolean(memory.local.awaiting) || memory.pending.some(item => item.action === 'place_order');
    const firstContact = Boolean(args.greetingDue) && !hasWork;
    const intro = firstContact ? ` Eu sou o atendimento do ${env.restaurant}.` : '';
    let line: string;
    if (thanks) line = `Por nada${who}! 💛`;
    else if (asksHow) line = `Tudo ótimo por aqui${who}! 😊 E com você?`;
    else if (socialResponse && !firstContact) line = `Que bom${who}! 😊`; // RM VENDEDOR IA 3.0: resposta de continuidade (depois da pergunta "tudo bem?")
    else if (/^bom dia\b/.test(flat)) line = `Bom dia${who}! 😊${intro}`;
    else if (/^boa tarde\b/.test(flat)) line = `Boa tarde${who}! 😊${intro}`;
    else if (/^boa noite\b/.test(flat)) line = `Boa noite${who}! 😊${intro}`;
    else line = `Oi${who}! 👋${intro}`;
    const next = hasWork ? await nextStepQuestion() : 'Está pensando em pedir alguma coisa hoje?';
    return finish('local_social', `${line}\n${next}`);
  }

  // "Confirmo" again after the order exists: the customer gets the same order back, never a second one nor a "não entendi".
  async function alreadyPlaced(): Promise<LocalSellerResult | null> {
    const last = memory.order;
    if (args.classicFlow || last.items.length > 0 || memory.local.awaiting || !last.lastOrderId || !last.lastOrderAt || now.getTime() - Date.parse(last.lastOrderAt) > 2 * 3_600_000) return null;
    if (!isOrderConfirmation(flat, raw) || !/\b(sim|isso|confirm\w+|fech\w+|finaliza\w*|conclui\w*|corret[oa]|pode mandar)\b/.test(flat)) return null;
    const order = await args.db.order.findFirst({ where: { id: last.lastOrderId, tenantId: env.tenantId, status: { not: 'CANCELLED' } }, select: { id: true } });
    return order ? finish('local_order_placed', `Seu pedido *${last.lastOrderNumber}* já está registrado${who} ✅ Não precisa confirmar de novo.`) : null;
  }

  async function resolvePendingConfirmation(): Promise<LocalSellerResult | null> {
    // A question asked after the summary ("quer que eu adicione a Coca?") owns the next answer: that "sim" is not the order's.
    if (memory.local.awaiting) return null;
    if (isOrderConfirmation(flat, raw)) {
      const out = await invoke('place_order', { confirmation: raw });
      const data = (out.ok ? out.data : undefined) as { status?: string; ref?: string; total?: number; estimatedMinutes?: number | null; whatTheCustomerMustSee?: string; awaitingAcceptance?: boolean } | undefined;
      if (out.ok && data?.status === 'PLACED') {
        const eta = data.estimatedMinutes ? ` Previsão: cerca de ${data.estimatedMinutes} min.` : '';
        return finish('local_order_placed', `Pronto${who}! Pedido *${data.ref}* registrado ✅${eta}\nTotal: ${brl(Number(data.total ?? 0))}${data.awaitingAcceptance ? '\nO restaurante ainda vai aceitar o pedido.' : ''}\nVamos avisar por aqui a cada etapa. Obrigado! 💛`);
      }
      if (out.ok && data?.status === 'NEEDS_CUSTOMER_CONFIRMATION') return finish('local_order_confirm', `${String(data.whatTheCustomerMustSee ?? '').trim()}\n\nConfirma? Responda *sim*.`);
      return finish('local_order', `Não consegui fechar o pedido: ${out.error?.message ?? out.summary}`);
    }
    if (isNo(flat) || /\b(muda|mudar|corrige|corrigir|espera|esquece|nao era|troca|tira|adiciona|coloca)\b/.test(flat)) {
      memory.pending = memory.pending.filter(item => item.action !== 'place_order');
      if (isNo(flat) || /\b(muda|mudar|corrige|corrigir|nao era)\b/.test(flat)) return finish('local_order', `Sem problema${who}! O que você quer mudar no pedido?`);
      return null;
    }
    return null;
  }

  async function closeOrder(): Promise<LocalSellerResult> {
    if (memory.order.items.length === 0) return finish('local_order', 'Ainda não tem nada no pedido. O que você gostaria de pedir?');
    if (orderBlockers(agent).length > 0) return finish('local_order', notPermitted());
    const out = await invoke('place_order', {});
    const data = (out.ok ? out.data : undefined) as { status?: string; whatTheCustomerMustSee?: string } | undefined;
    if (out.ok && data?.status === 'NEEDS_CUSTOMER_CONFIRMATION') {
      clearLocal();
      return finish('local_order_confirm', `${String(data.whatTheCustomerMustSee ?? '').trim()}\n\nConfirma? Responda *sim* que eu já envio para a cozinha.`);
    }
    const code = out.error?.code;
    if (code === 'MISSING_INFO') {
      const view = await quoteView();
      return finish('local_order', view.ok ? await missingPrompt(view.missing) : 'Ainda falta informação para fechar o pedido.');
    }
    if (code === 'ORDER_ABOVE_LIMIT') {
      const summary = pendingSummary();
      const handoffOut = await invoke('request_human_handoff', { reason: 'Pedido acima do limite do atendimento automático', summary });
      return finish('handoff', `Esse pedido precisa ser fechado por uma pessoa. Já chamei um atendente para concluir com você. 🙋`, { handoff: handoffOut.handoff ?? { reason: 'pedido acima do limite', summary } });
    }
    if (code === 'ORDER_RULE') return finish('local_order', `${out.error?.message ?? ''} Quer acrescentar mais alguma coisa?`);
    return finish('local_order', `Não consegui fechar o pedido agora: ${out.error?.message ?? 'tente de novo em instantes.'}`);
  }
  async function handleAddress(): Promise<LocalSellerResult> {
    return applyDelivery(raw, { address: cleanAddress(raw) });
  }

  async function handlePayment(chosen?: PayMethod): Promise<LocalSellerResult> {
    if (!allows(agent, 'listPayments') || !allows(agent, 'choosePayment')) return finish('local_order', notPermitted());
    const asking = /\?/.test(raw) || /\b(aceita|aceitam|quais|tem como|da pra|posso pagar|formas de pagamento|quais formas|como pago)\b/.test(flat);
    const changeMatch = flat.match(/\btroco (?:para|pra|de)\s*(?:r\$)?\s*(\d{1,4})(?:[.,](\d{1,2}))?\b/) ?? flat.match(/\b(?:pago|pagar) com (?:nota de )?(\d{1,4})(?:[.,](\d{1,2}))?\b/);
    const changeFor = changeMatch ? Number(`${changeMatch[1]}.${changeMatch[2] ?? '0'}`) : undefined;
    const method = chosen?.id ?? chosen?.name ?? paymentWord(flat);
    if (asking && !method && !changeFor) return finish('local_order', await paymentList());
    if (!method && !changeFor) return finish('local_order', `Qual destas formas de pagamento você prefere? ${await paymentList()}`);
    const input: Record<string, unknown> = {};
    if (method) input.paymentMethod = method;
    if (changeFor && changeFor > 0) input.changeFor = changeFor;
    const out = await invoke('update_order_draft', input);
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui anotar essa forma de pagamento.');
    const view = out.data as { payment?: string | null; changeFor?: number | null };
    const label = view.payment ?? method ?? 'pagamento';
    const intro = `Combinado${who}: pagamento em *${label}*${changeFor ? ` (troco para ${brl(changeFor)})` : ''} ✅`;
    if (memory.order.items.length === 0) return finish('local_order', `${intro}\nO que você gostaria de pedir?`);
    // Cash: whether change is needed is asked once, before the order is closed.
    const paid = (await paymentMethods()).find(item => item.name === view.payment);
    if (!changeFor && (paid?.type === 'CASH' ? paid.allowsChange !== false : /dinheiro/i.test(label))) {
      clearLocal(); memory.local.awaiting = 'CHANGE';
      return finish('local_order', `${await cartReply(intro, { askNext: false })}\n\nVai precisar de troco? Se sim, para quanto?`);
    }
    return finish('local_order', await cartReply(intro));
  }

  async function handleCoupon(code: string | null): Promise<LocalSellerResult> {
    if (!ctx.agent.acceptCoupons) return finish('local_order', 'Não consigo aplicar cupom por aqui. Se precisar, posso chamar um atendente.');
    if (!code) return finish('local_order', 'Qual é o código do cupom?');
    const out = await invoke('update_order_draft', { couponCode: code });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui aplicar esse cupom.');
    const data = out.data as { coupon?: { code: string; discount?: number } | null; couponRejected?: string; discount?: number };
    if (data.couponRejected) return finish('local_order', `${data.couponRejected} O pedido segue sem o cupom.`);
    if (data.coupon) return finish('local_order', await cartReply(`Cupom *${data.coupon.code}* aplicado ✅ Desconto: ${brl(Number(data.coupon.discount ?? data.discount ?? 0))}`, { full: true }));
    return finish('local_order', await cartReply('Cupom aplicado ✅', { full: true }));
  }

  async function handleFulfillment(): Promise<LocalSellerResult> {
    const wantsPickup = /\b(retirada|retirar|retiro|buscar|vou buscar|passo (ai|la)|pego (ai|la)|no local|balcao|takeaway)\b/.test(flat);
    const wantsDelivery = /\b(entrega(?!r)|entregar|delivery|em casa|motoqueiro|motoboy|traz(er)? (em casa|aqui|pra mim))\b/.test(flat);
    if (wantsPickup && wantsDelivery) return finish('local_order', 'Você prefere receber em casa (entrega) ou retirar no local?');
    const fulfillment = wantsPickup ? 'TAKEAWAY' : 'DELIVERY';
    if (fulfillment === 'DELIVERY' && !env.settings.fulfillment.allowDelivery) return finish('local_order', 'No momento não estamos fazendo entrega. Posso anotar para retirada no local?');
    if (fulfillment === 'TAKEAWAY' && !env.settings.fulfillment.allowPickup) return finish('local_order', 'No momento não estamos com retirada no local. Posso anotar para entrega?');
    const out = await invoke('update_order_draft', { fulfillment });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui anotar isso.');
    const intro = fulfillment === 'TAKEAWAY' ? 'Combinado, retirada no local ✅' : 'Combinado, entrega em casa ✅';
    if (memory.order.items.length === 0) return finish('local_order', `${intro}\nO que você gostaria de pedir?`);
    if (fulfillment === 'DELIVERY' && !memory.delivery.address && memory.profile.addresses[0]) {
      clearLocal(); memory.local.awaiting = 'ADDRESS';
      return finish('local_order', `${intro}\n\nEntrego em *${memory.profile.addresses[0]}*?`);
    }
    return finish('local_order', await cartReply(intro));
  }
  async function handleDeliveryQuestion(): Promise<LocalSellerResult> {
    const zoneList = await zones();
    const hit = zoneList.find(zone => [zone.name, ...zone.neighborhoods].some(label => { const clean = canonicalWords(label).join(' '); return clean.length >= 3 && flat.includes(clean); }));
    const fee = env.settings.fulfillment.deliveryFeeMode === 'SINGLE' || env.settings.fulfillment.deliveryFeeMode === 'UNMAPPED' ? Number(env.settings.fulfillment.singleFee) : hit ? Number(hit.fee) : null;
    const lines: string[] = [];
    if (hit && fee !== null) lines.push(`Entrega no ${hit.name}: ${brl(fee)}.`);
    else if (fee !== null) lines.push(`Taxa de entrega: ${brl(fee)}.`);
    else if (zoneList.length) lines.push(`Regiões atendidas: ${zoneList.slice(0, 8).map(zone => `${zone.name} (${brl(Number(zone.fee))})`).join(', ')}.`);
    const free = env.settings.fulfillment.freeDeliveryMin;
    if (free > 0) lines.push(`Entrega grátis acima de ${brl(free)}.`);
    const intro = lines.join(' ').trim();
    return finish('local_order', await cartReply(intro || 'A taxa depende do bairro — me diz o seu?'));
  }

  async function handleIngredient(): Promise<LocalSellerResult | null> {
    const draft = memory.order;
    if (draft.items.length === 0) return null;
    const target = [...draft.items].reverse().find(item => meaningful.some(word => canonicalWords(item.name).some(nameWord => similar(word, nameWord)))) ?? [...draft.items].reverse()[0];
    const product = (await menu()).find(item => item.id === target.productId);
    if (!product || product.recipeIngredients.length === 0) return null;
    const ingredientIn = (candidate: string) => candidate ? product.recipeIngredients.find(ingredient => canonicalWords(ingredient).some(word => word.length >= 3 && candidate.includes(word))) : undefined;
    const changes: IngredientChange[] = [];
    const substitute = flat.match(/\b(?:troca(r)?|substitui(r)?|muda(r)?)\s+(.{3,25}?)\s+por\s+(.{3,25}?)$/);
    if (substitute) {
      const from = ingredientIn(substitute[4] ?? '');
      if (from) changes.push({ kind: 'SUBSTITUTE', ingredient: from, substitute: (substitute[5] ?? '').trim() });
    } else {
      const removal = flat.match(/\bsem\s+(.{3,25})$/) ?? flat.match(/\b(?:tira(r)?|retira(r)?|remove(r)?|exclui(r)?)\s+(?:a |o |as |os |la |ele |ela )?(.{3,25})$/);
      const candidate = removal ? (removal[removal.length - 1] ?? '') : '';
      // "Tira o pastel de queijo" nomeia um item do carrinho: é remoção do item, não de um ingrediente.
      if (draft.items.some(item => canonicalWords(item.name).some(word => word.length >= 3 && candidate.includes(word)))) return null;
      const from = candidate ? ingredientIn(candidate) : undefined;
      if (from) changes.push({ kind: 'REMOVE', ingredient: from });
    }
    if (changes.length === 0) return null;
    const catalog = changes.some(change => change.kind === 'SUBSTITUTE')
      ? (await args.db.ingredient.findMany({ where: { tenantId: env.tenantId, active: true }, select: { name: true }, take: 1000 })).map(row => row.name) : undefined;
    const plan = planIngredientChanges({ rules: { allowIngredientRemoval: product.allowIngredientRemoval, allowIngredientSubstitution: product.allowIngredientSubstitution }, recipeIngredients: product.recipeIngredients, catalogIngredientNames: catalog, changes });
    if (!plan.ok) return finish('local_order', plan.message);
    const before = target.notes;
    target.notes = mergeNotes(target.notes, plan.notes);
    draft.updatedAt = touch(now);
    memory.pending = memory.pending.filter(item => item.action !== 'place_order');
    const quoted = await quoteDraft(ctx);
    if (!quoted.ok) { target.notes = before; return finish('local_order', quoted.message); }
    return finish('local_order', await cartReply(`Anotado no ${product.name}: ${plan.notes.join(', ')} ✅`, { full: true }));
  }

  // Todas as linhas que combinam igualmente bem com o que foi dito (produto, sabor, tamanho), da mais recente para a mais antiga.
  function matchingLines(input: string[]): (typeof memory.order.items) {
    const scoredLines = [...memory.order.items].reverse().map(item => {
      const names = canonicalWords([item.name, ...item.optionNames].join(' '));
      return { item, score: input.filter(word => names.some(name => similar(word, name))).length };
    });
    const best = Math.max(0, ...scoredLines.map(line => line.score));
    return best === 0 ? [] : scoredLines.filter(line => line.score === best).map(line => line.item);
  }
  function lineFor(input: string[]): (typeof memory.order.items)[number] | null {
    return matchingLines(input)[0] ?? [...memory.order.items].reverse()[0] ?? null;
  }
  async function adjustExisting(line: (typeof memory.order.items)[number], step: number, verb = 'Adicionei mais'): Promise<LocalSellerResult> {
    const next = Math.max(1, Math.min(99, line.quantity + step));
    const out = await invoke('update_order_draft', { setQuantity: [{ lineId: line.id, quantity: next }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
    return finish('local_order', await cartReply(`${verb} ${step}x ${line.name}. Agora são ${next}x ${line.name} ✅`));
  }
  async function handleDecrease(): Promise<LocalSellerResult | null> {
    const target = lineFor(meaningful);
    if (!target) return null;
    const step = quantityIn(words) ?? 1;
    const next = target.quantity - step;
    if (next <= 0) {
      const out = await invoke('update_order_draft', { removeItems: [{ lineId: target.id }] });
      if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui remover esse item.');
      if (memory.order.items.length === 0) return finish('local_order', `Removi ${target.name}. O pedido ficou vazio. O que você quer pedir?`);
      return finish('local_order', await cartReply(`Removi ${step}x ${target.name}. O pedido agora tem ${memory.order.items.map(item => `${item.quantity}x ${item.name}`).join(', ')} ✅`));
    }
    const out = await invoke('update_order_draft', { setQuantity: [{ lineId: target.id, quantity: next }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
    return finish('local_order', await cartReply(`Removi ${step}x ${target.name}. Agora são ${next}x ${target.name} ✅`));
  }

  async function handleRemove(): Promise<LocalSellerResult> {
    const draft = memory.order;
    const best = matchingLines(meaningful);
    const describe = (item: (typeof draft.items)[number]) => `${item.name}${item.optionNames.length ? ` (${item.optionNames.join(', ')})` : ''}`;
    if (new Set(best.map(describe)).size > 1) return finish('local_order', `Qual deles você quer tirar: ${best.map(describe).reverse().join(' ou ')}? Me diga o sabor ou o tamanho.`);
    const target = best[0] ?? [...draft.items].reverse()[0];
    if (!target) return finish('local_order', 'Não tem nada no pedido ainda. O que você quer pedir?');
    const out = await invoke('update_order_draft', { removeItems: [{ lineId: target.id }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui remover esse item.');
    if (memory.order.items.length === 0) return finish('local_order', `Pronto, removi: ${target.name}. O pedido ficou vazio. O que você quer pedir?`);
    return finish('local_order', await cartReply(`Pronto, removi: ${target.name} ✅`));
  }
  async function handleSwap(): Promise<LocalSellerResult | null> {
    const draft = memory.order;
    const products = await menu();
    const porAt = words.indexOf('por');
    const last = lineFor(porAt > 0 ? termsOf(words.slice(0, porAt)) : meaningful) ?? undefined;
    // "Troca dois de carne por queijo": what comes after "por" is the replacement; what comes before says the line and how many.
    const porIndex = words.indexOf('por');
    const beforeWords = porIndex > 0 ? words.slice(0, porIndex) : [];
    const afterWords = porIndex > 0 ? words.slice(porIndex + 1) : [];
    const afterTerms = termsOf(afterWords);
    if (porIndex > 0 && afterTerms.length > 0) {
      const replacement = pickOne(scoreProducts(products, afterTerms));
      const source = lineFor(termsOf(beforeWords).filter(word => !/^(troca|trocar|tirar|tira|muda|mudar|substitui|substituir)$/.test(word)));
      if (replacement && source) {
        const qty = Math.max(1, Math.min(99, quantityIn(beforeWords) ?? source.quantity));
        if (qty >= source.quantity) return startProduct(replacement, afterTerms, { swapLineId: source.id, quantity: qty, flat: afterWords.join(' ') });
        const restQty = source.quantity - qty;
        const adjusted = await invoke('update_order_draft', { setQuantity: [{ lineId: source.id, quantity: restQty }] });
        if (!adjusted.ok) return finish('local_order', adjusted.error?.message ?? 'Não consegui mudar a quantidade.');
        return startProduct(replacement, afterTerms, { quantity: qty, flat: afterWords.join(' ') });
      }
    }
    const replacement = pickOne(scoreProducts(products, meaningful));
    if (replacement && last) return startProduct(replacement, meaningful, { swapLineId: last.id, quantity: last.quantity });
    const current = last ? products.find(product => product.id === last.productId) : undefined;
    if (current && last) {
      // "Troca dois de carne por queijo": the words after "por" choose the new option, not the word of the current one.
      const targetWords = porIndex > 0 && afterWords.length ? afterWords : words;
      const picked = current.groups.flatMap(group => pickOptions(group, targetWords, targetWords.join(' ')));
      if (picked.length) {
        const before = { optionIds: [...last.optionIds], optionNames: [...last.optionNames] };
        let nextIds = [...last.optionIds];
        for (const group of current.groups) {
          const inGroup = picked.filter(option => group.options.some(item => item.id === option.id));
          if (inGroup.length === 0) continue;
          nextIds = nextIds.filter(id => !group.options.some(option => option.id === id));
          nextIds.push(...inGroup.map(option => option.id));
        }
        const swapQty = Math.max(1, Math.min(last.quantity, quantityIn(beforeWords) ?? last.quantity));
        if (swapQty < last.quantity) {
          memory.pending = memory.pending.filter(item => item.action !== 'place_order');
          const added = await invoke('update_order_draft', { addItems: [{ productId: current.id, quantity: swapQty, ...(last.weightKg ? { weightKg: last.weightKg } : {}), optionIds: nextIds }] });
          if (!added.ok) return finish('local_order', added.error?.message ?? 'Não consegui trocar o item.');
          const reduced = await invoke('update_order_draft', { setQuantity: [{ lineId: last.id, quantity: last.quantity - swapQty }] });
          if (!reduced.ok) return finish('local_order', reduced.error?.message ?? 'Não consegui trocar o item.');
          draft.updatedAt = touch(now);
          const quoted = await quoteDraft(ctx);
          if (!quoted.ok) return finish('local_order', quoted.message);
          return finish('local_order', await cartReply(`Trocado ✅ ${describeChoice(current, nextIds, swapQty, last.weightKg)} no lugar de ${swapQty}x ${last.name}${last.optionNames.length ? ` [${last.optionNames.join(', ')}]` : ''}`, { full: true }));
        }
        last.optionIds = nextIds;
        last.optionNames = nextIds.map(id => current.groups.flatMap(group => group.options).find(option => option.id === id)?.name).filter((name): name is string => Boolean(name));
        draft.updatedAt = touch(now);
        memory.pending = memory.pending.filter(item => item.action !== 'place_order');
        const quoted = await quoteDraft(ctx);
        if (!quoted.ok) { last.optionIds = before.optionIds; last.optionNames = before.optionNames; return finish('local_order', quoted.message); }
        return finish('local_order', await cartReply(`Trocado ✅ Agora é ${describeChoice(current, last.optionIds, last.quantity, last.weightKg)}`, { full: true }));
      }
    }
    const qty = quantityIn(words);
    if (qty && last) {
      const out = await invoke('update_order_draft', { setQuantity: [{ lineId: last.id, quantity: qty }] });
      if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
      return finish('local_order', await cartReply(`Alterado para ${qty}x ${last.name} ✅`));
    }
    if (last) {
      memory.local = { awaiting: 'SWAP', candidates: [], productId: undefined, groupId: undefined, optionIds: [], quantity: undefined, weightKg: undefined, lineId: last.id, swapLineId: undefined, misses: 0, remove: [] };
      return finish('local_order', `Por qual item você quer trocar o ${last.name}? Me diz o nome, por favor.`);
    }
    return null;
  }

  async function handleMore(): Promise<LocalSellerResult | null> {
    const draft = memory.order;
    const products = await menu();
    const named = pickOne(scoreProducts(products, meaningful));
    const step = Math.max(1, Math.min(99, quantityIn(words) ?? 1));
    if (named) {
      // Só soma na linha que tem o sabor/tamanho dito; outra combinação vira item novo.
      const said = named.groups.flatMap(group => pickOptions(group, words, flat, false)).map(option => option.id);
      const same = [...draft.items].reverse().find(item => item.productId === named.id && said.every(option => item.optionIds.includes(option)));
      if (same) return adjustExisting(same, step);
      return startProduct(named, meaningful, { quantity: step });
    }
    const last = [...draft.items].reverse()[0];
    if (!last) return null;
    return adjustExisting(last, step, 'Certinho, adicionei mais');
  }

  async function handleSetQuantity(value: number): Promise<LocalSellerResult | null> {
    const last = [...memory.order.items].reverse()[0];
    if (!last) return null;
    const out = await invoke('update_order_draft', { setQuantity: [{ lineId: last.id, quantity: value }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
    return finish('local_order', await cartReply(`Atualizado: ${value}x ${last.name} ✅`));
  }

  async function productInfoReply(product: MenuProduct): Promise<LocalSellerResult> {
    if (!product.available) return unavailableReply(product);
    const extra = product.description ? ` ${product.description.slice(0, 120)}` : '';
    const combo = product.isCombo && product.comboComponents?.length ? ` (${product.comboComponents.map(item => `${item.quantity}x ${item.name}`).join(' + ')})` : '';
    clearLocal();
    if (isUnpriced(product) || orderBlockers(agent).length > 0) return finish('local_order', `Temos *${product.name}*${withPrice(product)}.${combo}${extra}`);
    memory.local.awaiting = 'PRODUCT_CONFIRM'; memory.local.productId = product.id; memory.local.misses = 0;
    return finish('local_order', `Temos *${product.name}*${withPrice(product)}.${combo}${extra}\nQuer que eu adicione ao pedido?`);
  }
  async function unavailableReply(product: MenuProduct): Promise<LocalSellerResult> {
    const products = await menu();
    const alternatives = products.filter(item => item.available && item.id !== product.id && (item.category === product.category || rankMenu([item], canonicalWords(product.name)).length > 0)).slice(0, 4);
    clearLocal();
    const suffix = alternatives.length ? `\nMas temos disponível: ${alternatives.map(item => `${item.name}${agent.showPrices && !isUnpriced(item) ? ` (${brl(item.promo ?? item.price)})` : ''}`).join(', ')}. Quer algum desses?` : '\nQuer que eu veja outra opção do cardápio?';
    return finish('local_order', `Temos *${product.name}*, mas está indisponível no momento 😕${suffix}`);
  }
  // Price as the owner wants it shown; an unregistered price is said, never invented.
  const priceText = (product: MenuProduct) => (isUnpriced(product) ? 'preço a consultar' : !agent.showPrices ? '' : product.price <= 0 ? 'preço conforme a opção' : `${product.promo !== null ? `~${brl(product.price)}~ *${brl(product.promo)}*` : brl(product.price)}${product.byWeight ? '/kg' : ''}`);
  const withPrice = (product: MenuProduct, separator = ' — ') => { const price = priceText(product); return price ? `${separator}${price}` : ''; };
  function productListReply(list: MenuProduct[], options: { ask?: boolean; intro?: string; steps?: string[]; offset?: number } = {}): LocalSellerResult {
    list = collapseSameName(list);
    const offset = options.offset ?? 0; const page = list.slice(offset, offset + PAGE);
    const lines = page.map((product, index) => `${offset + index + 1}. ${product.name}${withPrice(product)}${product.available ? '' : ' (indisponível)'}`);
    if (options.ask) {
      clearLocal();
      memory.local.awaiting = 'PRODUCT'; memory.local.candidates = page.map(product => product.id); memory.local.misses = 0;
      if (options.steps?.length) { memory.local.listTerms = options.steps.map(step => step.slice(0, 80)).slice(-12); memory.local.listOffset = offset; }
    }
    const more = list.length > PAGE && options.steps?.length ? `\n_Mostrando ${offset + 1} a ${offset + page.length} de ${list.length}._${offset + PAGE < list.length ? ' Diga *mais* para ver as próximas, ou um sabor/ingrediente para filtrar.' : ''}` : '';
    return finish('local_order', `${options.intro ?? 'Temos:'}\n${lines.join('\n')}${more}\nQual você prefere?`);
  }
  // Something was asked for and the catalog has nothing like it: the owner's official answer first, then an honest "we don't have it" with real options.
  async function missingProductReply(terms: string[]): Promise<LocalSellerResult> {
    const knowledge = await invoke('search_knowledge', { query: raw });
    const found = knowledge.ok ? (knowledge.data as { found?: boolean; entries?: { title: string; answer: string }[] } | undefined) : undefined;
    if (found?.found && found.entries?.length) { track('local.knowledge', { entries: found.entries.length }); return finish('local_knowledge', found.entries[0].answer); }
    if ((await menu()).length === 0) {
      track('catalog.empty_warning', { tenantId: ctx.tenantId, unitId: ctx.unitId });
      return finish('no_products', `Desculpe${who}, ainda não temos produtos cadastrados para pedir por aqui. 😕\nSe quiser, digite *atendente* que uma pessoa ajuda você.`);
    }
    return notFoundReply(terms);
  }
  // Produto que não existe no catálogo: diz com honestidade e mostra o que existe de verdade (categorias reais do cardápio), sem inventar
  // item nem alternativa falsa. A pergunta fica registrada para o dono ensinar o robô (mesma ferramenta do agente de IA).
  async function notFoundReply(terms: string[]): Promise<LocalSellerResult> {
    const products = await menu();
    const query = terms.slice(0, 4).join(' ');
    track('catalog.miss', { via: 'local', tokens: terms.length });
    if (raw.length >= 3) await invoke('report_unanswered', { question: raw.slice(0, 200) });
    if (products.length === 0) return finish('local_not_found', 'Ainda não temos itens cadastrados no cardápio por aqui. Quer que eu chame um atendente?');
    const categories = [...new Set(products.filter(item => item.available).map(item => item.category))].filter(Boolean).slice(0, 8);
    const asked = query ? `Não temos *${query}* no nosso cardápio 😕` : 'Não encontrei isso no nosso cardápio 😕';
    return finish('local_not_found', `${asked}${categories.length ? ` Temos: ${categories.join(', ')}.` : ''}\nMe diga o que você gostaria de pedir.`);
  }
  // "Pode mandar o mesmo pedido da outra vez?": rebuilds the draft from the customer's own last order (get_my_orders), validating each line with the real catalog.
  async function repeatLastOrder(): Promise<LocalSellerResult> {
    const mine = await invoke('get_my_orders', { limit: 1 });
    const orders = (mine.ok ? (mine.data as { orders?: { ref: string; kind: string; items: { name: string; productId?: string; quantity: number; optionIds?: string[] }[] }[] } | undefined)?.orders : undefined) ?? [];
    const last = orders[0];
    if (!last || !last.items?.length) return finish('local_order', `Não encontrei nenhum pedido anterior neste número${who}. Me diga o que você gostaria de pedir?`);
    if (memory.order.items.length > 0) await invoke('update_order_draft', { clear: true });
    const added: string[] = []; const failed: string[] = [];
    for (const item of last.items) {
      if (!item.productId) { failed.push(item.name); continue; }
      const out = await invoke('update_order_draft', { addItems: [{ productId: item.productId, quantity: Math.max(1, Number(item.quantity) || 1), optionIds: (item.optionIds ?? []).slice(0, 20) }] });
      if (out.ok) added.push(`${Number(item.quantity) || 1}x ${item.name}`); else failed.push(`${item.name} (${out.error?.message ?? 'indisponível'})`);
    }
    if (added.length === 0) return finish('local_order', `Não consegui repetir o pedido anterior: ${failed.join('; ')}. Quer escolher outra coisa?`);
    await invoke('update_order_draft', { fulfillment: last.kind === 'entrega' ? 'DELIVERY' : 'TAKEAWAY' });
    const intro = [`Separei de novo o seu pedido anterior (${last.ref}) ✅`, ...(failed.length ? [`Não consegui incluir: ${failed.join('; ')}.`] : []), 'Confira:'].join(' ');
    return finish('local_order', await cartReply(intro, { full: true }));
  }
  async function cancelDraft(): Promise<LocalSellerResult> {
    await invoke('update_order_draft', { clear: true });
    clearLocal();
    return finish('local_order', `Pronto${who}, cancelei o que estávamos montando. Quando quiser, começamos de novo. 🍽️`);
  }
  async function loyaltyBalanceReply(): Promise<LocalSellerResult> {
    const out = await invoke('get_loyalty_summary', {});
    if (!out.ok) {
      const code = out.error?.code;
      if (code === 'LOYALTY_DISABLED') return finish('local_order', 'O programa de pontos/cashback deste restaurante está desativado no momento.');
      if (code === 'PHONE_UNVERIFIED') return finish('local_order', 'Não consigo consultar seus pontos por este contato. Quer que eu chame um atendente?');
      return finish('local_order', `Ainda não encontrei pontos no seu cadastro${who}. Os pontos passam a valer depois do primeiro pedido concluído. 💛`);
    }
    const data = out.data as { balance: number; valueInMoney: number; minRedeemPoints: number; segmentLabel: string; birthdayThisMonth: boolean };
    const parts = [data.balance > 0 ? `Você tem *${data.balance} ponto(s)* (~${brl(Number(data.valueInMoney))}) no cashback.` : 'Você ainda não tem pontos de cashback acumulados.'];
    if (data.balance >= data.minRedeemPoints) parts.push(`Pode resgatar a partir de ${data.minRedeemPoints} pontos — quer usar agora?`);
    parts.push(`Seu perfil: ${data.segmentLabel.toLowerCase()}.`);
    if (data.birthdayThisMonth) parts.push('E feliz aniversário! 🎉');
    return finish('local_order', parts.join(' '));
  }
  function redeemOutcome(out: ToolOutput, points: number): LocalSellerResult {
    const data = (out.ok ? out.data : undefined) as { status?: string; whatTheCustomerMustSee?: string; coupon?: { code: string; value: number }; balance?: number; appliedToDraft?: boolean } | undefined;
    if (out.ok && data?.status === 'NEEDS_CUSTOMER_CONFIRMATION') {
      clearLocal(); memory.local.awaiting = 'REDEEM'; memory.local.points = points; memory.local.misses = 0;
      return finish('local_order_confirm', `${String(data.whatTheCustomerMustSee ?? '').trim()}\n\nConfirma? Responda *sim*.`);
    }
    if (out.ok && data?.status === 'REDEEMED') {
      clearLocal();
      return finish('local_order', `Pronto${who}! Cupom *${data.coupon?.code}* de ${brl(Number(data.coupon?.value ?? 0))} gerado ✅${data.appliedToDraft ? ' e já aplicado no seu pedido.' : ` Seu saldo agora é ${data.balance ?? 0} ponto(s).`}`);
    }
    return finish('local_order', `Não consegui resgatar: ${out.error?.message ?? out.summary}`);
  }
  async function redeemPointsReply(points: number | null): Promise<LocalSellerResult> {
    if (points === null) {
      const summary = await invoke('get_loyalty_summary', {});
      if (!summary.ok) return loyaltyBalanceReply();
      const data = summary.data as { balance: number; minRedeemPoints: number };
      clearLocal(); memory.local.awaiting = 'REDEEM'; memory.local.misses = 0;
      return finish('local_order', `Você tem ${data.balance} ponto(s) e o resgate mínimo é ${data.minRedeemPoints}. Quantos pontos você quer usar?`);
    }
    return redeemOutcome(await invoke('redeem_loyalty_points', { points }), points);
  }


  async function handle(): Promise<LocalSellerResult | null> {
    // 1. comando legal de descadastro (funciona mesmo sem IA)
    if (/^(parar|stop|sair|cancelar mensagens|nao quero receber( mensagens| avisos)?)$/.test(flat)) return finish('opt_out', 'Tudo bem! Você não receberá mais mensagens automáticas. Para voltar a receber, envie *voltar*.', { optOut: true });
    // 2. atendente humano a qualquer momento
    if (/\b(atendente|atendimento humano|humano|gerente|gerencia|responsavel|dono|dona|proprietario|ouvidoria|reclamacao|reclamar|falar com (alguem|uma pessoa|pessoa|o dono|a dona|a gerencia)|(quero|preciso de) ajuda(?! (a|para|pra|com) (escolher|pedir|decidir))|nao resolveu|problema (no|com o) (meu )?pedido)\b/.test(flat) || /^(ajuda|me ajuda|socorro)$/.test(flat)) {
      if (!allows(agent, 'humanHandoff')) return finish('local_not_permitted', `Por aqui o atendimento é só automático${who}.${env.settings.company.phone ? ` Para falar com a equipe, ligue para ${env.settings.company.phone}.` : ''} Posso ajudar com mais alguma coisa?`);
      const summary = pendingSummary();
      const out = await invoke('request_human_handoff', { reason: 'O cliente pediu para falar com uma pessoa', summary });
      return finish('handoff', handoffText(), { handoff: out.handoff ?? { reason: 'pedido do cliente', summary } });
    }
    // 3. reservas continuam com o robô clássico (fluxo próprio, já testado)
    if (/\b(reserva|reservar|reservei|reservas|mesa|mesas|agendar|agendamento)\b/.test(flat)) return null;
    // 4. o resumo oficial já foi mostrado: o cliente está confirmando (ou corrigindo) o pedido
    if (memory.pending.some(item => item.action === 'place_order')) {
      const pendingOutcome = await resolvePendingConfirmation();
      if (pendingOutcome) return pendingOutcome;
    }
    // 4b. resgate de pontos proposto: mesma confirmação em dois passos
    if (memory.pending.some(item => item.action === 'redeem_points')) {
      const points = memory.local.points;
      if (isYes(flat) && points) return redeemOutcome(await invoke('redeem_loyalty_points', { points, confirmation: raw }), points);
      if (isNo(flat)) { memory.pending = memory.pending.filter(item => item.action !== 'redeem_points'); clearLocal(); return finish('local_order', `Sem problema${who}! Não fiz o resgate.`); }
    }
    const placed = await alreadyPlaced();
    if (placed) return placed;
    if (memory.order.items.length > 0 && /\b(o que (eu )?(pedi|tem no (meu )?(pedido|carrinho))|(liste|lista|mostra|mostrar|ver|conferir|revisar) (o que|o |meu |o meu )|meu carrinho|valor total|quero conferir)\b/.test(flat) && !/\b(fechar|finalizar)\b/.test(flat)) {
      const summary = await cartReply(`Claro${who}! Aqui está o seu pedido:`, { full: true, askNext: false });
      return finish('local_cart', `${summary}\n\n${await nextStepQuestion()}`);
    }
    if (/^(sim|sim quero|quero sim|claro|claro que sim)$/.test(flat) && memory.order.items.length === 0 && !memory.local.awaiting && memory.pending.length === 0 && !args.classicFlow) return finish('local_order', `Que bom${who}! 😊 O que você gostaria de pedir?`);
    // 5. conversa social: cumprimento, "tudo bem?", agradecimento, "ok"...
    if (isGreetingOnly(text) || (words.length > 0 && words.length <= 6 && words.every(word => SOCIAL_WORDS.has(word)))) return socialReply();
    // 6. "sim" para um carrinho que já está completo fecha o pedido
    if (!memory.local.awaiting && isOrderConfirmation(flat, raw) && memory.order.items.length > 0) {
      const view = await quoteView();
      if (view.ok && view.missing.length === 0) return closeOrder();
      if (view.ok && isYes(flat)) return finish('local_order', view.missing[0] === 'entrega ou retirada' ? `Claro${who}! 😊 Só preciso confirmar. É para entrega ou você prefere retirar no local?` : await missingPrompt(view.missing));
    }
    // Sem consulta de produtos liberada, nada do catálogo é lido nem comentado (nem pelo robô clássico).
    if (!allows(agent, 'searchProducts')) return requested.length > 0 || detectTopics(text).some(item => ['menu', 'order', 'promo'].includes(item.topic)) ? finish('local_not_permitted', `Não consigo consultar os produtos por aqui${who}.${allows(agent, 'humanHandoff') ? ' Digite *atendente* que uma pessoa ajuda você.' : ''}`) : null;
    if (!agent.allowOrders && memory.order.items.length === 0 && !memory.local.awaiting && (requested.length === 0 || detectTopics(text).length > 0)) return detectTopics(text).some(item => item.topic === 'order') ? finish('local_not_permitted', notPermitted()) : null;
    // 7. pergunta em aberto do atendente (sabor, adicional, peso, troca, qual produto...): o cliente está respondendo
    const details = await resolveDetails();
    if (details) return details;
    const awaitingOutcome = await resolveAwaiting();
    if (awaitingOutcome && awaitingOutcome !== 'again') return awaitingOutcome;
    const answered = await answerMissing(await menu());
    if (answered) return answered;

    const draft = memory.order;
    const hasDraft = draft.items.length > 0;
    const products = await menu();
    const topics = detectTopics(text).map(item => item.topic);
    const scored = rankMenu(products, meaningful);
    const target = pickOne(scored);
    const ambiguous = pickAmbiguous(scored);
    const orderVerb = /\b(quero|queria|vou querer|me ve|me traz|adiciona|coloca|manda|pede|traz|bota|vou de)\b/.test(flat);
    // "Quero dois de queijo": sem o nome do produto, o sabor/adicional dito aponta o produto quando só um combina
    const byOption = !target && scored.length > 0 && scored[0].score > 0 && scored.filter(item => Math.abs(item.score - scored[0].score) <= tieLimit(scored[0].score)).length === 1 ? scored[0].product : null;
    const asking = /\?/.test(raw) || /\b(tem|tens|voces tem|vcs tem|quais|qual|quanto|quantos|existe|disponivel|aceita|aceitam|da pra|tem como)\b/.test(flat);
    const asksAvailability = /^(tem|tens|voces tem|vc tem|vcs tem|voce tem|vendem|vende|voces vendem|vc vendem|vcs vendem|existe|trabalham com)\b/.test(flat);

    const startSignals = /\b(quero (fazer )?(um |meu )?pedido|quero pedir|vou pedir|quero comprar|fazer (um )?pedido|bora pedir|vamos pedir|quero encomendar|encomendar|quero comer algo|quero algo|quero pedir algo)\b/.test(flat);
    const wantsClose = /\b(pode fechar|fechar (o |esse |meu )?pedido|finalizar (o |esse |meu )?pedido|finaliza|e isso( mesmo)?|so isso( mesmo)?|era isso|acabou|quero fechar|fechou|pode finalizar|ja pode fechar|bora fechar|vamos fechar|fecha pra mim)\b/.test(flat) || /^(fechar|fecha|finalizar|fechado|pronto|isso)$/.test(flat)
      // "Pode mandar" closes; "pode mandar uma coca" adds.
      || (/\b(manda ver|pode mandar)\b/.test(flat) && !target && ambiguous.length === 0);
    const streetWord = /(^|\s)(rua|avenida|av|travessa|alameda|praca|estrada|rodovia|beco|passagem|condominio|logradouro)(\s|$)/.test(flat);
    const zoneList = hasDraft || streetWord || /\b(bairro|endereco|moro|mora|entrega)\b/.test(flat) ? await zones() : [];
    const zoneHit = zoneList.some(zone => [zone.name, ...zone.neighborhoods].some(label => { const clean = canonicalWords(label).join(' '); return clean.length >= 3 && flat.includes(clean); }));
    const addressLike = streetWord || /\b(meu endereco|endereco|moro (na|no|em)|mora (na|no|em))\b/.test(flat) || (zoneHit && words.length <= 4 && !target);
    const couponMatch = raw.match(/\bcupom\s*[:#]?\s*([a-z0-9][a-z0-9-]{2,20})\b/i);
    const paymentLike = /\b(vou pagar|vou de|pago|pagar|prefiro pagar|forma de pagamento|no pix|no cartao|em dinheiro|na entrega|na retirada|troco para|pago com)\b/.test(flat) && /\b(pix|cartao|credito|debito|dinheiro|especie|vale|voucher|troco|pagamento|pagar|pago)\b/.test(flat);
    const paymentDirect = Boolean(paymentWord(flat)) && (hasDraft || paymentLike);
    const wantsPickup = /\b(retirada|retirar|retiro|buscar|vou buscar|passo (ai|la)|pego (ai|la)|no local|balcao|takeaway)\b/.test(flat);
    const wantsDelivery = /\b(entrega(?!r)|entregar|delivery|em casa|motoqueiro|motoboy|traz(er)? (em casa|aqui|pra mim)|com a entrega)\b/.test(flat);
    const removeVerb = /\b(tira(r)?|retira(r)?|retire|remove(r)?|apaga(r)?|exclui(r)?|nao quero mais)\b/.test(flat) && !/\bpedido\b/.test(flat);
    const swapVerb = /\b(troca(r)?|substitui(r)?|muda(r)? (por|para|pra)|mude (por|para|pra)|em vez de|no lugar de)\b/.test(flat);
    const moreVerb = /\b(acrescenta|acrescente|inclui|inclua|mais (?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|cem|\d{1,3})|mais\b|outro|outra|repete|de novo|denovo|adiciona|coloca|bota|manda|traz)\b/.test(flat) && (/\bmais\b/.test(flat) || /\b(outro|outra|repete|de novo|denovo)\b/.test(flat) || /\b(acrescenta|acrescente|inclui|inclua|adiciona|coloca|bota|manda|traz)\s+(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|cem|\d{1,3})\b/.test(flat));
    const asksTotal = /\b(quanto (fica|deu|ta|esta|vai dar|foi|sai|ficou)|total|subtotal|valor total|resumo( do pedido)?|carrinho|quanto ficou)\b/.test(flat);
    const literalQuantity = quantityOnly(flat);
    const repeatSignal = /\b(mesmo|igual|igualzinho)\b.*\b(pedido|anterior|outra vez|antes|de sempre|da outra vez)\b|\b(pedido|tudo)\b.*\b(de novo|denovo|igual|anterior|de sempre|da outra vez)\b|\b(o|do) de sempre\b|\bpedido de sempre\b|\bmesmo pedido\b|\brepete(r)? (o |meu )?pedido\b|\bpedir (o )?mesmo\b/.test(flat);
    const cancelPhrase = /\b(cancela(r)? (tudo|isso|o pedido|esse pedido|o que eu pedi)|quero cancelar( tudo| isso| o pedido)?|desisti?|desistir|deixa (pra|para) la|esquece (o pedido|isso|o que eu pedi)|nao quero mais (nada|o pedido)|limpa (o )?(carrinho|pedido)|zera (o )?pedido)\b/.test(flat) || /^(cancela|cancelar|desisti|desistir)$/.test(flat);
    const asksLoyalty = /\b(pontos|cashback|fidelidade|saldo de pontos)\b/.test(flat);
    const wantsRedeem = /\b(usar|resgatar|trocar|resgate|converter|utilizar|quero usar)\b.*\b(pontos|cashback)\b|\b(pontos|cashback)\b.*\b(usar|resgatar|trocar|resgate|converter|utilizar)\b/.test(flat);
    const pointsWanted = (() => { const explicit = flat.match(/\b(\d{1,6})\s*(pontos?|de cashback)\b/); if (explicit) return Number(explicit[1]); const big = words.find(word => /^\d{3,6}$/.test(word)); return big ? Number(big) : null; })();
    // perguntas informativas: o robô clássico responde com os dados reais, em qualquer momento (o carrinho continua guardado)
    if (topics.includes('hours') || topics.includes('order_status') || topics.includes('reservation_status') || topics.includes('reserve') || topics.includes('cancel_existing')) return null;
    if (topics.includes('address') && (!addressLike || /\b(voces|fica|ficam|restaurante|onde)\b/.test(flat))) return null;
    if (topics.includes('menu') && !startSignals && !target) return null;
    if (topics.includes('promo') && !couponMatch && !target) return null;
    if (topics.includes('delivery') && !hasDraft && !addressLike && !startSignals && !target) return null;
    if (topics.includes('payment') && !hasDraft && !paymentLike && !target) return null;
    if (asking && !hasDraft && !target && scored.length === 0 && !startSignals && !wantsClose && !repeatSignal && !asksLoyalty && !cancelPhrase && !memory.local.awaiting) {
      // Somente perguntas explícitas de disponibilidade ("tem X?", "vocês vendem X?") entram aqui. Qualquer outra pergunta sem produto
      // (ex.: "e sábado?" depois do horário, "vocês fazem festa...", retomada de reserva) segue com o robô clássico, que tem o contexto.
      if (asksAvailability && !topics.includes('order')) {
        // Primeiro a base de conhecimento do dono (resposta oficial, mesma ferramenta do agente de IA); sem ela, diz com honestidade
        // que não temos e mostra as categorias reais do catálogo (nunca inventa produto nem alternativa).
        return missingProductReply(meaningful.filter(word => !CATALOG_STOPWORDS.has(word)));
      }
      return null;
    }
    // cancelar o que está sendo montado (pedido já registrado continua com o fluxo próprio de cancelamento)
    if (cancelPhrase && !hasDraft) return null;
    if (cancelPhrase) return cancelDraft();
    // repetir o último pedido do próprio cliente ("igual ao anterior", "o mesmo pedido da outra vez")
    if (repeatSignal) return repeatLastOrder();
    // cashback / pontos: saldo real e resgate com confirmação (mesmas ferramentas do agente de IA)
    if (wantsRedeem) return redeemPointsReply(pointsWanted);
    if (asksLoyalty) return loyaltyBalanceReply();
    // fechar o pedido
    if (wantsClose) {
      if (!hasDraft) return finish('local_order', 'Ainda não tem nada no pedido. O que você gostaria de pedir?');
      return closeOrder();
    }
    // vários itens na mesma mensagem: cada um é atendido, na ordem; o que precisar de escolha (sabor, tamanho) espera a resposta sem perder os demais
    if (!removeVerb && !swapVerb && !addressLike && !couponMatch && (wishes || !asking)) {
      const parts = splitItems(products);
      if (parts.length > 1) { draft.queue = parts; return serveNextItem(); }
    }
    // iniciar o pedido (venda pelo WhatsApp, sem link como substituto do atendimento)
    // "Quero pedir um pastel" already says what: only an open "quero fazer um pedido" gets the question back.
    if (startSignals && !hasDraft && !memory.local.awaiting && requested.length === 0) {
      if (target) return startProduct(target, meaningful);
      const categories = [...new Set(products.map(product => product.category))].filter(Boolean).slice(0, 8);
      return finish('local_order', `Claro${who}! O que você gostaria de pedir?${categories.length ? ` Temos: ${categories.join(', ')}.` : ''}`);
    }
    // endereço de entrega
    if (addressLike) return handleAddress();
    // forma de pagamento escolhida
    if (paymentDirect) return handlePayment();
    // cupom
    if (couponMatch) return handleCoupon(couponMatch[1].toUpperCase());
    // entrega ou retirada
    if (hasDraft && (wantsDelivery || wantsPickup)) return handleFulfillment();
    if (!hasDraft && (wantsDelivery || wantsPickup) && /\b(quero|prefiro|vou|pode ser|manda|vamos de|melhor|escolho|e para|eh para)\b/.test(flat)) return handleFulfillment();
    // dúvida sobre taxa/condições de entrega com o carrinho em andamento
    if (hasDraft && topics.includes('delivery') && !wantsDelivery && !wantsPickup) return handleDeliveryQuestion();
    // dúvida sobre formas de pagamento com o carrinho em andamento
    if (hasDraft && topics.includes('payment')) return handlePayment();
    // total, subtotal, resumo do carrinho
    if (asksTotal && hasDraft) {
      if (/\bcom a entrega\b/.test(flat) && draft.fulfillment !== 'DELIVERY') await invoke('update_order_draft', { fulfillment: 'DELIVERY' });
      return finish('local_order', await cartReply(`Claro${who}! Aqui está o seu pedido:`, { full: true }));
    }
    // alterações no carrinho
    if (hasDraft) {
      const ingredient = await handleIngredient();
      if (ingredient) return ingredient;
      if (swapVerb) { const swap = await handleSwap(); if (swap) return swap; }
      const decreaseVerb = /\b(tira(r)?|retira(r)?|retire|remove(r)?|menos|diminui(r)?)\s+(um|uma|dois|duas|tres|\d{1,2})\b/.test(flat) || /\b(uma|um) (menos|a menos)\b/.test(flat);
      if (decreaseVerb) { const decreased = await handleDecrease(); if (decreased) return decreased; }
      if (removeVerb) return handleRemove();
      if (moreVerb) { const more = await handleMore(); if (more) return more; }
      if (literalQuantity) { const qtyOutcome = await handleSetQuantity(quantityIn(words) ?? 1); if (qtyOutcome) return qtyOutcome; }
    }
    // Pediu um tipo de produto que a casa não tem ("pizza de frango" onde só há pastel de frango): nunca entra no carrinho por engano,
    // o que combina com o resto do pedido é oferecido como alternativa.
    const allNames = products.flatMap(item => [item.name, item.category]);
    const missingKind = products.length > 0 && productTerms.some(word => productKind(word)) ? (items => productTerms.find(word => productKind(word) && !catalogCovers(items, word)))(products.map(product => ({ ...catalogItemOf(product), aliases: catalogAliasesFor(aliases, product, allNames) }))) : undefined;
    if (missingKind) {
      const related = scored.filter(item => item.product.available && item.nameHits > 0).slice(0, 4).map(item => item.product);
      if (related.length === 0) return missingProductReply([missingKind]);
      await invoke('report_unanswered', { question: raw.slice(0, 200) });
      return productListReply(related, { ask: true, intro: `Não temos *${missingKind}* no nosso cardápio 😕 Mas temos:` });
    }
    // "Quero um pastel de cada sabor": one of every matching available flavor, in the requested quantity.
    if (/\bde cada\b/.test(flat) && (wishes || orderVerb)) {
      const eachTerms = meaningful.filter(word => !/^(cada|sabor|sabores|tipo|tipos|variedade|variedades|maneira|modo)$/.test(word));
      const eachQty = Math.max(1, Math.min(99, quantityIn(words) ?? 1));
      const each = matching(products, eachTerms.length ? eachTerms : meaningful).filter(product => product.available && !isUnpriced(product)).slice(0, 12);
      if (each.length >= 2) {
        const added: string[] = []; const problems: string[] = [];
        for (const product of each) {
          const out = await invoke('update_order_draft', { addItems: [{ productId: product.id, quantity: eachQty, optionIds: [] }] });
          if (out.ok) added.push(`${eachQty}x ${product.name}`); else problems.push(product.name);
        }
        if (added.length > 0) return finish('local_order', await cartReply(`Adicionei um de cada: ${added.join(', ')} ✅${problems.length ? ` (${problems.join(', ')} precisa escolher as opções)` : ''}`));
        return productListReply(each, { ask: true, steps: [meaningful.join(' ')] });
      }
    }
    // produto: informar ou adicionar
    const chosenTarget = target ?? (orderVerb && !asking ? byOption : null);
    if (chosenTarget) {
      if (!chosenTarget.available) return unavailableReply(chosenTarget);
      const wantsAdd = !asking || orderVerb;
      if (!wantsAdd) return productInfoReply(chosenTarget);
      return startProduct(chosenTarget, meaningful);
    }
    if (ambiguous.length > 1) { const reply = productListReply(matching(products, meaningful), { ask: true, steps: [meaningful.join(' ')] }); memory.local.quantity = quantityIn(words) ?? undefined; return reply; }
    // algo do cardápio foi citado sem ser pelo nome do produto (ex.: "tem de carne?" → sabor Carne): informa com os dados reais
    if (scored.length > 0) {
      const options = matching(products, meaningful);
      return options.length === 1 ? productInfoReply(options[0]) : productListReply(options, { ask: true, steps: [meaningful.join(' ')] });
    }
    // Pediu algo que não existe no catálogo ("quero pastel" numa casa sem pastel): isso foi entendido, então a resposta é "não temos" com opções reais,
    // nunca "não entendi" nem a contagem de incompreensões que termina em atendente humano.
    if (requested.length > 0) return missingProductReply(requested);
    // nada reconhecido: com pedido em andamento, recupera de forma natural (sem menu); depois de 3 tentativas, chama uma pessoa
    if (hasDraft) {
      memory.local.misses = Math.min(5, memory.local.misses + 1);
      if (memory.local.misses >= 3 && allows(agent, 'humanHandoff')) {
        const summary = pendingSummary();
        const out = await invoke('request_human_handoff', { reason: 'Não consegui entender o cliente depois de várias tentativas', summary });
        return finish('handoff', handoffText(), { handoff: out.handoff ?? { reason: 'não entendi o cliente', summary } });
      }
      return finish('local_order', `Não entendi bem 🤔 ${await nextStepQuestion()}`);
    }
    return null;
  }

  const outcome = await handle();
  // The item in question is settled: the others asked for in the same message come next, until one needs an answer from the customer.
  if (outcome?.intent === 'local_order' && memory.order.queue?.length && !memory.local.awaiting) {
    const said = [...outcome.replies];
    while (memory.order.queue?.length && !memory.local.awaiting) { lead.length = 0; said.push(...(await serveNextItem()).replies); }
    outcome.replies = chunkMessage(said.join('\n\n'), 1500).slice(0, 4);
  }
  track('local.turn', { intent: outcome?.intent ?? 'local_unhandled', handled: Boolean(outcome?.handled), tools: [...calledTools].slice(0, 8), dryRun, ms: Date.now() - startedAt });
  
  // RM VENDEDOR IA 3.0: Fallback conversacional melhorado quando nada é reconhecido
  if (!outcome || !outcome.handled) {
    // O que o robô clássico já responde (horário, endereço, cardápio, status do pedido/reserva, reservas, promoções, entrega, pagamento, agradecimento...)
    // continua delegado, como antes: este fallback só cobre mensagens que ninguém entendeu.
    if (detectTopics(text).length > 0) return { handled: false, replies: [], intent: 'local_unhandled', memory };
    const products = await menu();
    const hasQuestion = /\?/.test(raw);
    
    // Se catálogo vazio, avisar claramente
    if (products.length === 0) {
      track('catalog.empty_warning', { tenantId: ctx.tenantId, unitId: ctx.unitId });
      return finish('local_unclear',
        `Desculpe${who}, ainda não temos produtos cadastrados no sistema. 🤔\n\n` +
        `Digite *atendente* que uma pessoa ajuda você.`
      );
    }
    
    // Se é uma pergunta sem resposta conhecida, oferecer opções claras
    if (hasQuestion) {
      const categories = [...new Set(products.map(p => p.category))].filter(Boolean).slice(0, 6);
      return finish('local_help',
        `Posso ajudar com:\n` +
        `• *Ver cardápio* - digite "cardápio" ou "menu"\n` +
        `• *Fazer pedido* - me diga o que quer pedir\n` +
        `• *Horário* - digite "horário"\n` +
        `• *Entrega* - digite "entrega"\n` +
        `• *Falar com atendente* - digite "atendente"\n\n` +
        (categories.length ? `Temos: ${categories.join(', ')}.` : '')
      );
    }
    
    // Resposta genérica mais clara e acionável
    const categories = [...new Set(products.map(p => p.category))].filter(Boolean).slice(0, 5);
    return finish('local_unclear',
      `Desculpe${who}, não entendi bem. Você quer fazer um pedido? 🛍️\n\n` +
      (categories.length ? `Temos: ${categories.join(', ')}.\n\n` : '') +
      `Digite *cardápio* para ver tudo ou *atendente* para falar com alguém.`
    );
  }
  
  if (!dryRun && args.saveMemory) await Promise.resolve(args.saveMemory(memory)).catch(() => undefined);
  return outcome;
}

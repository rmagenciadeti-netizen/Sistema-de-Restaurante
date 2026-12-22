import type { PrismaClient } from '@prisma/client';
import { mergeNotes, planIngredientChanges, type IngredientChange } from '../personalization';
import { canonical, detectTopics, isGreetingOnly, isNo, isYes } from '../whatsapp-intents';
import { renderTemplate } from '../whatsapp-messages';
import type { BotEnv } from '../whatsapp-bot';
import { chunkMessage } from '../whatsapp-text';
import { pruneMemory, touch, type AgentMemory } from './memory';
import { safeName } from './safety';
import { toolsFor } from './tools';
import { loadAgentMenu, quoteDraft, type MenuGroup, type MenuProduct } from './tools/menu';
import type { ToolContext, ToolKind, ToolOutput } from './types';

// Atendente LOCAL (determinístico): assume a conversa quando o atendente de IA não está disponível ou falhou, para o cliente NUNCA cair no menu
// numerado. Ele não tem lógica de vendas própria: fala com as MESMAS ferramentas do agente de IA (cardápio real, motor de preços, cupom,
// personalização, place_order com confirmação em dois passos, entrega/retirada, pagamentos, atendente humano) e guarda tudo na MESMA memória
// persistente (WhatsappConversation.agentMemory), então a conversa continua sem reiniciar quando o motor muda.
// O que não é de pedido (horários, endereço da loja, promoções, reservas, status, base de conhecimento) continua com o robô clássico, por delegação.

export type LocalAction = { tool: string; kind: ToolKind; ok: boolean; args: unknown; result: unknown; summary: string; durationMs: number };
export type LocalSellerArgs = {
  db: PrismaClient; env: BotEnv; now: Date; conversationId: string; messageId: string; text: string;
  memory: AgentMemory; customer: { phone: string | null; name: string | null };
  greetingDue?: boolean; dryRun?: boolean;
  saveMemory?(memory: AgentMemory): Promise<void>;
  recordAction?(action: LocalAction): Promise<void>;
};
export type LocalSellerResult = { handled: boolean; replies: string[]; intent: string; handoff?: { reason: string; summary: string }; optOut?: boolean; memory: AgentMemory };

const brl = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`;
const STOP = new Set(['de', 'do', 'da', 'dos', 'das', 'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'com', 'sem', 'para', 'pra', 'por', 'e', 'no', 'na', 'em', 'se', 'que', 'ou', 'meu', 'minha', 'favor', 'ai', 'ae', 'quero', 'queria', 'gostaria', 'vou', 'vamos', 'tem', 'tens', 'voces', 'vcs', 'ta', 'esta', 'sao', 'eu', 'voce', 'mais', 'so', 'ja', 'agora', 'hoje', 'oi', 'ola', 'bom', 'boa', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada', 'valeu', 'pode', 'poderia', 'me', 'mim', 'traz', 'coloca', 'adiciona', 'manda', 'pedir', 'pedido', 'quanto', 'custa', 'preco', 'valor', 'total', 'subtotal', 'fica', 'deu', 'the', 'isso', 'esse', 'essa', 'este', 'esta', 'outro', 'outra']);
const SOCIAL_WORDS = new Set(['oi', 'oii', 'oie', 'ola', 'eai', 'eae', 'opa', 'salve', 'fala', 'alo', 'hey', 'hello', 'hi', 'bom', 'boa', 'dia', 'tarde', 'noite', 'tudo', 'bem', 'td', 'beleza', 'blz', 'show', 'top', 'certo', 'ok', 'okay', 'ta', 'como', 'vai', 'voce', 'vc', 'esta', 'tambem', 'tbm', 'e', 'ai', 'ae', 'obrigado', 'obrigada', 'valeu', 'vlw', 'brigado', 'brigada', 'de', 'tranquilo', 'tranquila', 'suave', 'legal', 'joia', 'perfeito', 'combinado', 'entendi', 'aham', 'uhum', 'hehe', 'rs', 'entao', 'pois', 'eh', 'ne', 'meu', 'minha', 'amigo', 'amiga']);
const NUMBER_WORDS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 };

const flatOf = (text: string) => text.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const canonicalWords = (value: string) => flatOf(canonical(value)).split(' ').filter(Boolean);

// Two words name the same thing when they are equal, differ only by a short plural/gender ending or (long words) by typos in the tail.
export function similar(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (a.startsWith(b) && a.length - b.length <= 2) return true;
  if (b.startsWith(a) && b.length - a.length <= 2) return true;
  const max = Math.min(a.length, b.length);
  if (max < 6) return false;
  let prefix = 0;
  while (prefix < max && a[prefix] === b[prefix]) prefix += 1;
  return prefix >= max - 2;
}
export type Scored = { product: MenuProduct; score: number; nameHits: number };
export function scoreProducts(products: MenuProduct[], words: string[]): Scored[] {
  const out: Scored[] = [];
  for (const product of products) {
    const nameWords = canonicalWords(product.name);
    const categoryWords = canonicalWords(product.category);
    const optionWords = product.groups.flatMap(group => group.options.map(option => option.name)).flatMap(canonicalWords);
    let score = 0; let nameHits = 0;
    for (const word of words) {
      if (nameWords.some(target => similar(word, target))) { score += 4; nameHits += 1; }
      else if (optionWords.some(target => similar(word, target))) score += 1;
      else if (categoryWords.some(target => similar(word, target))) score += 1.5;
    }
    if (score > 0) out.push({ product, score, nameHits });
  }
  return out.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
}
export const pickOne = (scored: Scored[]): MenuProduct | null => {
  if (!scored.length || scored[0].nameHits === 0) return null;
  const top = scored.filter(item => Math.abs(item.score - scored[0].score) < 0.01);
  return top.length === 1 ? top[0].product : null;
};
export const pickAmbiguous = (scored: Scored[]): MenuProduct[] => {
  if (!scored.length || scored[0].nameHits === 0) return [];
  return scored.filter(item => Math.abs(item.score - scored[0].score) < 0.01).slice(0, 6).map(item => item.product);
};

export function pickOptions(group: MenuGroup, words: string[], flat: string): MenuGroup['options'] {
  const numeric = /^\d{1,2}$/.test(flat) ? Number(flat) - 1 : -1;
  if (numeric >= 0 && group.options[numeric]) return [group.options[numeric]];
  const out: MenuGroup['options'] = [];
  for (const option of group.options) {
    const optionWords = canonicalWords(option.name).filter(word => word.length >= 3 && !STOP.has(word));
    // Every significant word of the option must be there ("Queijo" matches "queijo"; "Queijo extra" only with "queijo extra").
    if (optionWords.length > 0 && optionWords.every(target => words.some(word => similar(word, target)))) out.push(option);
    if (out.length >= Math.max(1, group.max)) break;
  }
  return out;
}

export function quantityIn(words: string[]): number | null {
  for (const word of words) {
    if (/^\d{1,2}$/.test(word)) { const value = Number(word); if (value >= 1 && value <= 99) return value; }
    if (NUMBER_WORDS[word]) return NUMBER_WORDS[word];
  }
  return null;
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
export async function runLocalSeller(args: LocalSellerArgs): Promise<LocalSellerResult> {
  const { env, now } = args;
  const agent = env.settings.whatsapp.agent;
  const dryRun = Boolean(args.dryRun);
  const memory = pruneMemory(args.memory, now);
  const raw = args.text.trim().slice(0, 1000);
  const text = canonical(raw);
  const flat = flatOf(text);
  const words = flat.split(' ').filter(Boolean);
  const meaningful = words.filter(word => word.length >= 3 && !STOP.has(word));
  const customerName = safeName(memory.profile.name ?? args.customer.name);
  const firstName = customerName ? customerName.split(' ')[0] : null;
  const who = firstName ? `, ${firstName}` : '';

  const byName = new Map(toolsFor(agent).map(tool => [tool.name, tool]));
  const ctx: ToolContext = {
    db: args.db, env, agent, now, dryRun, tenantId: env.tenantId, unitId: env.unitId, conversationId: args.conversationId, messageId: args.messageId,
    inboundText: raw, customer: args.customer, memory, saveMemory: async () => { if (!dryRun) await args.saveMemory?.(memory); },
  };

  async function invoke(toolName: string, input: Record<string, unknown> = {}): Promise<ToolOutput> {
    const tool = byName.get(toolName);
    if (!tool) return { ok: false, error: { code: 'UNKNOWN_TOOL', message: `A ferramenta ${toolName} não está disponível.` }, summary: toolName };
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
  const clearLocal = () => { memory.local = { awaiting: undefined, candidates: [], productId: undefined, groupId: undefined, optionIds: [], quantity: undefined, weightKg: undefined, lineId: undefined, swapLineId: undefined, misses: 0, remove: [] }; };

  let menuCache: MenuProduct[] | null = null;
  const menu = async () => (menuCache ??= await loadAgentMenu(ctx));
  let zonesCache: { id: string; name: string; fee: unknown; neighborhoods: string[] }[] | null = null;
  const zones = async () => (zonesCache ??= await args.db.deliveryZone.findMany({ where: { tenantId: env.tenantId, active: true, ...(env.unitId ? { OR: [{ unitId: env.unitId }, { unitId: null }] } : {}) }, select: { id: true, name: true, fee: true, neighborhoods: true }, orderBy: { name: 'asc' }, take: 60 }));
  const handoffText = () => renderTemplate(agent.handoffMessage.trim() || env.templates('handoff').body, { nome: firstName ?? 'cliente', restaurante: env.restaurant });
  async function paymentNames(): Promise<string[]> {
    const out = await invoke('list_payment_methods', {});
    const methods = (out.ok ? (out.data as { methods?: { name: string }[] } | undefined)?.methods : undefined) ?? [];
    return methods.map(method => method.name);
  }

  async function missingPrompt(missing: string[]): Promise<string> {
    const first = missing[0];
    if (!first) return 'Quer fechar o pedido agora?';
    if (first === 'itens do pedido') return 'O que você gostaria de pedir?';
    if (first === 'entrega ou retirada') return 'É para entrega ou você prefere retirar no local?';
    if (first === 'endereço de entrega') return 'Me passa o endereço de entrega completo (rua, número e bairro)?';
    if (first === 'bairro/região de entrega') return 'Qual o bairro da entrega?';
    if (first === 'forma de pagamento' || first === 'forma de pagamento válida') return `Como prefere pagar? Aceitamos: ${(await paymentNames()).join(', ')}.`;
    if (first === 'nome do cliente') return 'Como posso te chamar?';
    if (first === 'telefone de contato') return 'Me passa um número de telefone de contato, por favor?';
    return `Ainda falta: ${first}.`;
  }

  type QuoteView = { ok: boolean; lines: string[]; totals: string[]; short: string; missing: string[] };
  async function quoteView(): Promise<QuoteView> {
    const quoted = await quoteDraft(ctx);
    if (!quoted.ok) return { ok: false, lines: [], totals: [], short: '', missing: [] };
    const q = quoted.quote; const draft = memory.order;
    const lines = q.lines.map(line => `${line.quantity}${line.weightKg ? ` (${line.weightKg} kg)` : 'x'} ${line.name}${line.options.length ? ` [${line.options.join(', ')}]` : ''}${line.notes ? ` (${line.notes})` : ''} — ${brl(line.total)}`);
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
  function groupQuestion(product: MenuProduct, group: MenuGroup): string {
    const options = group.options.slice(0, 10).map(option => `${option.name}${option.price ? ` (+${brl(option.price)})` : ''}`).join(', ');
    return `Qual ${group.name.toLowerCase()} do ${product.name}? Temos: ${options}.`;
  }
  function addonQuestion(product: MenuProduct, groups: MenuGroup[]): string {
    const options = groups.slice(0, 3).flatMap(group => group.options.slice(0, 6)).map(option => `${option.name}${option.price ? ` (+${brl(option.price)})` : ''}`).join(', ');
    return `Quer adicionar algum adicional no ${product.name}? Temos: ${options}. Se não quiser, é só dizer "não".`;
  }
  async function awaitingQuestion(): Promise<string | null> {
    const state = memory.local;
    if (!state.awaiting) return null;
    const products = await menu();
    if (state.awaiting === 'PRODUCT' && state.candidates.length) {
      const candidates = state.candidates.map(id => products.find(product => product.id === id)).filter((product): product is MenuProduct => Boolean(product));
      if (candidates.length) return `Temos: ${candidates.map(product => `${product.name}${product.promo !== null ? ` (${brl(product.promo)})` : ''}`).join(', ')}. Qual você prefere?`;
    }
    if (state.awaiting === 'OPTION' && state.productId && state.groupId) {
      const product = products.find(item => item.id === state.productId); const group = product?.groups.find(item => item.id === state.groupId);
      if (product && group) return groupQuestion(product, group);
    }
    if (state.awaiting === 'ADDON' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (product) return addonQuestion(product, product.groups.filter(group => group.min === 0 && group.max > 0));
    }
    if (state.awaiting === 'WEIGHT' && state.productId) {
      const product = products.find(item => item.id === state.productId);
      if (product) return `Qual peso de ${product.name} você quer? (ex.: 0,5 kg ou 1 kg)`;
    }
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
    return cartReply(`Anotei: ${label} ✅`, { askNext: !options.quiet });
  }
  async function completePending(product: MenuProduct, extraOptionIds: string[]): Promise<LocalSellerResult> {
    return finish('local_order', await addPendingToCart(product, extraOptionIds));
  }
  async function advancePending(product: MenuProduct): Promise<LocalSellerResult> {
    const state = memory.local;
    for (const group of product.groups) {
      if (group.min <= 0) continue;
      const have = state.optionIds.filter(id => group.options.some(option => option.id === id)).length;
      if (have < group.min) { memory.local.awaiting = 'OPTION'; memory.local.groupId = group.id; memory.local.misses = 0; return finish('local_order', groupQuestion(product, group)); }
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
  async function startProduct(product: MenuProduct, messageWords: string[], options: { swapLineId?: string; quantity?: number } = {}): Promise<LocalSellerResult> {
    const quantity = Math.max(1, Math.min(99, options.quantity ?? quantityIn(words) ?? 1));
    clearLocal();
    memory.local.productId = product.id; memory.local.quantity = quantity; memory.local.swapLineId = options.swapLineId;
    const chosen: string[] = [];
    for (const group of product.groups) for (const option of pickOptions(group, messageWords, flat)) if (!chosen.includes(option.id)) chosen.push(option.id);
    memory.local.optionIds = chosen;
    const removalTexts = [...flat.matchAll(/\bsem\s+(.{3,25}?)(?=\s+e\s+sem\b|\s*$)/g)].map(match => match[1]);
    memory.local.remove = removalTexts.length ? product.recipeIngredients.filter(ingredient => removalTexts.some(textPart => canonicalWords(ingredient).some(word => word.length >= 3 && textPart.includes(word)))) : [];
    return advancePending(product);
  }
  async function resolveAwaiting(): Promise<LocalSellerResult | 'again' | null> {
    const state = memory.local;
    if (!state.awaiting) return null;
    const products = await menu();
    const negative = isNo(flat) || /\b(nada|sem nada|dispenso|passo|deixa|so isso|nenhum|nenhuma|nao quero)\b/.test(flat);
    if (state.awaiting === 'PRODUCT' && state.candidates.length) {
      const candidates = state.candidates.map(id => products.find(product => product.id === id)).filter((product): product is MenuProduct => Boolean(product));
      const chosen = pickOne(scoreProducts(candidates, meaningful));
      if (chosen) return startProduct(chosen, meaningful, { swapLineId: state.swapLineId });
      if (pickOne(scoreProducts(products, meaningful))) { clearLocal(); return 'again'; }
      state.misses += 1;
      if (state.misses >= 3) { clearLocal(); return 'again'; }
      return finish('local_order', `Temos: ${candidates.map(product => product.name).join(', ')}. Qual você prefere?`);
    }
    if (state.awaiting === 'OPTION' && state.productId && state.groupId) {
      const product = products.find(item => item.id === state.productId);
      const group = product?.groups.find(item => item.id === state.groupId);
      if (!product || !group) { clearLocal(); return 'again'; }
      const picked = pickOptions(group, words, flat);
      if (picked.length) {
        memory.local.optionIds = [...new Set([...state.optionIds, ...picked.map(option => option.id)])];
        memory.local.groupId = undefined; memory.local.misses = 0;
        return advancePending(product);
      }
      if (negative) { clearLocal(); return finish('local_order', 'Tudo bem, deixei esse item de lado. Quer escolher outra coisa?'); }
      if (pickOne(scoreProducts(products, meaningful))) { clearLocal(); return 'again'; }
      state.misses += 1;
      if (state.misses >= 3) { clearLocal(); return 'again'; }
      return finish('local_order', groupQuestion(product, group));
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
      const chosen = pickOne(scoreProducts(products, meaningful));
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
    const hasWork = memory.order.items.length > 0 || Boolean(memory.local.awaiting) || memory.pending.some(item => item.action === 'place_order');
    const firstContact = Boolean(args.greetingDue) && !hasWork;
    const intro = firstContact ? ` Eu sou o atendimento do ${env.restaurant}.` : '';
    let line: string;
    if (thanks) line = `Por nada${who}! 💛`;
    else if (asksHow) line = `Tudo ótimo por aqui${who}! 😊 E com você?`;
    else if (/^bom dia\b/.test(flat)) line = `Bom dia${who}! 😊${intro}`;
    else if (/^boa tarde\b/.test(flat)) line = `Boa tarde${who}! 😊${intro}`;
    else if (/^boa noite\b/.test(flat)) line = `Boa noite${who}! 😊${intro}`;
    else line = `Oi${who}! 👋${intro}`;
    const next = hasWork ? await nextStepQuestion() : 'Está pensando em pedir alguma coisa hoje?';
    return finish('local_social', `${line}\n${next}`);
  }

  async function resolvePendingConfirmation(): Promise<LocalSellerResult | null> {
    if (isYes(flat)) {
      const out = await invoke('place_order', { confirmation: raw });
      const data = (out.ok ? out.data : undefined) as { status?: string; ref?: string; total?: number; estimatedMinutes?: number | null; whatTheCustomerMustSee?: string } | undefined;
      if (out.ok && data?.status === 'PLACED') {
        const eta = data.estimatedMinutes ? ` Previsão: cerca de ${data.estimatedMinutes} min.` : '';
        return finish('local_order_placed', `Pronto${who}! Pedido *${data.ref}* registrado ✅${eta}\nTotal: ${brl(Number(data.total ?? 0))}\nVamos avisar por aqui a cada etapa. Obrigado! 💛`);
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
    const out = await invoke('place_order', {});
    const data = (out.ok ? out.data : undefined) as { status?: string; whatTheCustomerMustSee?: string } | undefined;
    if (out.ok && data?.status === 'NEEDS_CUSTOMER_CONFIRMATION') {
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
    const zoneList = await zones();
    const hit = zoneList.find(zone => [zone.name, ...zone.neighborhoods].some(label => { const clean = canonicalWords(label).join(' '); return clean.length >= 3 && flat.includes(clean); }));
    const address = cleanAddress(raw);
    const out = await invoke('update_order_draft', { fulfillment: 'DELIVERY', address, ...(hit ? { neighborhood: hit.name } : {}) });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui anotar o endereço.');
    const quoted = await quoteDraft(ctx);
    const fee = quoted.ok ? quoted.quote.deliveryFee : null;
    const feeLine = fee === null || fee === undefined ? null : fee === 0 ? 'A entrega sai *grátis*.' : `Taxa de entrega${hit ? ` (${hit.name})` : ''}: ${brl(Number(fee))}.`;
    const intro = [`Anotei a entrega em ${address} ✅`, feeLine].filter(Boolean).join(' ');
    if (memory.order.items.length > 0) return finish('local_order', await cartReply(intro));
    const needZone = quoted.ok && quoted.quote.missing.includes('bairro/região de entrega');
    return finish('local_order', `${intro}\n${needZone ? 'Qual o bairro da entrega?' : 'O que você gostaria de pedir?'}`);
  }

  async function handlePayment(): Promise<LocalSellerResult> {
    const names = await paymentNames();
    const asking = /\?/.test(raw) || /\b(aceita|aceitam|quais|tem como|da pra|posso pagar|formas de pagamento|quais formas|como pago)\b/.test(flat);
    const changeMatch = flat.match(/\btroco (?:para|pra|de)\s*(?:r\$)?\s*(\d{1,4})(?:[.,](\d{1,2}))?\b/) ?? flat.match(/\b(?:pago|pagar) com (?:nota de )?(\d{1,4})(?:[.,](\d{1,2}))?\b/);
    const changeFor = changeMatch ? Number(`${changeMatch[1]}.${changeMatch[2] ?? '0'}`) : undefined;
    const method = paymentWord(flat);
    if (asking && !method && !changeFor) return finish('local_order', `Aceitamos: ${names.join(', ')}. Qual você prefere?`);
    if (!method && !changeFor) return finish('local_order', `Não entendi a forma de pagamento 🤔 Aceitamos: ${names.join(', ')}.`);
    const input: Record<string, unknown> = {};
    if (method) input.paymentMethod = method;
    if (changeFor && changeFor > 0) input.changeFor = changeFor;
    const out = await invoke('update_order_draft', input);
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui anotar essa forma de pagamento.');
    const view = out.data as { payment?: string | null; changeFor?: number | null };
    const label = view.payment ?? method ?? 'pagamento';
    const intro = `Combinado${who}: pagamento em *${label}*${changeFor ? ` (troco para ${brl(changeFor)})` : ''} ✅`;
    if (memory.order.items.length === 0) return finish('local_order', `${intro}\nO que você gostaria de pedir?`);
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
    const ingredientIn = (candidate: string) => product.recipeIngredients.find(ingredient => canonicalWords(ingredient).some(word => word.length >= 3 && candidate.includes(word)));
    const changes: IngredientChange[] = [];
    const substitute = flat.match(/\b(?:troca(r)?|substitui(r)?|muda(r)?)\s+(.{3,25}?)\s+por\s+(.{3,25}?)$/);
    if (substitute) {
      const from = ingredientIn(substitute[2]);
      if (from) changes.push({ kind: 'SUBSTITUTE', ingredient: from, substitute: substitute[3].trim() });
    } else {
      const removal = flat.match(/\bsem\s+(.{3,25})$/) ?? flat.match(/\b(?:tira(r)?|retira(r)?|remove(r)?|exclui(r)?)\s+(?:a |o |as |os |la |ele |ela )?(.{3,25})$/);
      const candidate = removal ? (removal[removal.length - 1] ?? '') : '';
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

  async function handleDecrease(): Promise<LocalSellerResult | null> {
    const last = [...memory.order.items].reverse()[0];
    if (!last) return null;
    const step = quantityIn(words) ?? 1;
    const next = last.quantity - step;
    if (next > 0) {
      const out = await invoke('update_order_draft', { setQuantity: [{ lineId: last.id, quantity: next }] });
      if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
      return finish('local_order', await cartReply(`Agora são ${next}x ${last.name} ✅`));
    }
    return null;
  }

  async function handleRemove(): Promise<LocalSellerResult> {
    const draft = memory.order;
    const target = [...draft.items].reverse().find(item => meaningful.some(word => canonicalWords(item.name).some(nameWord => similar(word, nameWord)))) ?? [...draft.items].reverse()[0];
    if (!target) return finish('local_order', 'Não tem nada no pedido ainda. O que você quer pedir?');
    const out = await invoke('update_order_draft', { removeItems: [{ lineId: target.id }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui remover esse item.');
    if (memory.order.items.length === 0) return finish('local_order', `Pronto, removi: ${target.name}. O pedido ficou vazio. O que você quer pedir?`);
    return finish('local_order', await cartReply(`Pronto, removi: ${target.name} ✅`));
  }
  async function handleSwap(): Promise<LocalSellerResult | null> {
    const draft = memory.order;
    const products = await menu();
    const last = [...draft.items].reverse()[0];
    const replacement = pickOne(scoreProducts(products, meaningful));
    if (replacement && last) return startProduct(replacement, meaningful, { swapLineId: last.id, quantity: last.quantity });
    const current = last ? products.find(product => product.id === last.productId) : undefined;
    if (current && last) {
      const picked = current.groups.flatMap(group => pickOptions(group, words, flat));
      if (picked.length) {
        const before = { optionIds: [...last.optionIds], optionNames: [...last.optionNames] };
        let nextIds = [...last.optionIds];
        for (const group of current.groups) {
          const inGroup = picked.filter(option => group.options.some(item => item.id === option.id));
          if (inGroup.length === 0) continue;
          nextIds = nextIds.filter(id => !group.options.some(option => option.id === id));
          nextIds.push(...inGroup.map(option => option.id));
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
    if (named) return startProduct(named, meaningful);
    const last = [...draft.items].reverse()[0];
    if (!last) return null;
    const step = quantityIn(words) ?? 1;
    const next = Math.max(1, Math.min(99, last.quantity + step));
    const out = await invoke('update_order_draft', { setQuantity: [{ lineId: last.id, quantity: next }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
    return finish('local_order', await cartReply(`Certinho, agora são ${next}x ${last.name} ✅`));
  }

  async function handleSetQuantity(value: number): Promise<LocalSellerResult | null> {
    const last = [...memory.order.items].reverse()[0];
    if (!last) return null;
    const out = await invoke('update_order_draft', { setQuantity: [{ lineId: last.id, quantity: value }] });
    if (!out.ok) return finish('local_order', out.error?.message ?? 'Não consegui mudar a quantidade.');
    return finish('local_order', await cartReply(`Atualizado: ${value}x ${last.name} ✅`));
  }

  async function productInfoReply(product: MenuProduct): Promise<LocalSellerResult> {
    const price = product.promo !== null ? `~${brl(product.price)}~ *${brl(product.promo)}*` : brl(product.price);
    const extra = product.description ? ` ${product.description.slice(0, 120)}` : '';
    return finish('local_order', `Temos *${product.name}* — ${price}${product.byWeight ? '/kg' : ''}.${extra}\nQuer que eu adicione ao pedido?`);
  }
  function productListReply(list: MenuProduct[]): LocalSellerResult {
    const lines = list.map(product => `• ${product.name} — ${product.promo !== null ? `~${brl(product.price)}~ *${brl(product.promo)}*` : brl(product.price)}${product.byWeight ? '/kg' : ''}`);
    return finish('local_order', `Temos:\n${lines.join('\n')}\nQual você prefere?`);
  }

  async function handle(): Promise<LocalSellerResult | null> {
    // 1. comando legal de descadastro (funciona mesmo sem IA)
    if (/^(parar|stop|sair|cancelar mensagens|nao quero receber( mensagens| avisos)?)$/.test(flat)) return finish('opt_out', 'Tudo bem! Você não receberá mais mensagens automáticas. Para voltar a receber, envie *voltar*.', { optOut: true });
    // 2. atendente humano a qualquer momento
    if (/\b(atendente|atendimento humano|humano|gerente|gerencia|responsavel|dono|dona|proprietario|ouvidoria|reclamacao|reclamar|falar com (alguem|uma pessoa|pessoa|o dono|a dona|a gerencia))\b/.test(flat)) {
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
    // 5. conversa social: cumprimento, "tudo bem?", agradecimento, "ok"...
    if (isGreetingOnly(text) || (words.length > 0 && words.length <= 6 && words.every(word => SOCIAL_WORDS.has(word)))) return socialReply();
    // 6. "sim" para um carrinho que já está completo fecha o pedido
    if (isYes(flat) && memory.order.items.length > 0) {
      const view = await quoteView();
      if (view.ok && view.missing.length === 0) return closeOrder();
    }
    if (!agent.allowOrders) return null;
    // 7. pergunta em aberto do atendente (sabor, adicional, peso, troca, qual produto...): o cliente está respondendo
    const awaitingOutcome = await resolveAwaiting();
    if (awaitingOutcome && awaitingOutcome !== 'again') return awaitingOutcome;

    const draft = memory.order;
    const hasDraft = draft.items.length > 0;
    const products = await menu();
    const topics = detectTopics(text).map(item => item.topic);
    const scored = scoreProducts(products, meaningful);
    const target = pickOne(scored);
    const ambiguous = pickAmbiguous(scored);
    const orderVerb = /\b(quero|queria|vou querer|me ve|me traz|adiciona|coloca|manda|pede|traz|bota|vou de)\b/.test(flat);
    // "Quero dois de queijo": sem o nome do produto, o sabor/adicional dito aponta o produto quando só um combina
    const byOption = !target && scored.length > 0 && scored[0].score > 0 && scored.filter(item => Math.abs(item.score - scored[0].score) < 0.01).length === 1 ? scored[0].product : null;
    const asking = /\?/.test(raw) || /\b(tem|tens|voces tem|vcs tem|quais|qual|quanto|quantos|existe|disponivel|aceita|aceitam|da pra|tem como)\b/.test(flat);
    const startSignals = /\b(quero (fazer )?(um |meu )?pedido|quero pedir|vou pedir|quero comprar|fazer (um )?pedido|bora pedir|vamos pedir|quero encomendar|encomendar|quero comer algo|quero algo|quero pedir algo)\b/.test(flat);
    const wantsClose = /\b(pode fechar|fechar (o |esse |meu )?pedido|finalizar (o |esse |meu )?pedido|finaliza|e isso( mesmo)?|so isso( mesmo)?|era isso|acabou|manda ver|pode mandar|quero fechar|fechou|pode finalizar|ja pode fechar|bora fechar|vamos fechar|fecha pra mim)\b/.test(flat) || /^(fechar|fecha|finalizar|fechado|pronto|isso)$/.test(flat);
    const streetWord = /(^|\s)(rua|avenida|av|travessa|alameda|praca|estrada|rodovia|beco|passagem|condominio|logradouro)(\s|$)/.test(flat);
    const zoneList = hasDraft || streetWord || /\b(bairro|endereco|moro|mora|entrega)\b/.test(flat) ? await zones() : [];
    const zoneHit = zoneList.some(zone => [zone.name, ...zone.neighborhoods].some(label => { const clean = canonicalWords(label).join(' '); return clean.length >= 3 && flat.includes(clean); }));
    const addressLike = streetWord || /\b(meu endereco|endereco|moro (na|no|em)|mora (na|no|em))\b/.test(flat) || (zoneHit && words.length <= 4 && !target);
    const couponMatch = raw.match(/\bcupom\s*[:#]?\s*([a-z0-9][a-z0-9-]{2,20})\b/i);
    const paymentLike = /\b(vou pagar|vou de|pago|pagar|prefiro pagar|forma de pagamento|no pix|no cartao|em dinheiro|na entrega|na retirada|troco para|pago com)\b/.test(flat) && /\b(pix|cartao|credito|debito|dinheiro|especie|vale|voucher|troco|pagamento|pagar|pago)\b/.test(flat);
    const paymentDirect = Boolean(paymentWord(flat)) && (hasDraft || paymentLike);
    const wantsPickup = /\b(retirada|retirar|retiro|buscar|vou buscar|passo (ai|la)|pego (ai|la)|no local|balcao|takeaway)\b/.test(flat);
    const wantsDelivery = /\b(entrega(?!r)|entregar|delivery|em casa|motoqueiro|motoboy|traz(er)? (em casa|aqui|pra mim)|com a entrega)\b/.test(flat);
    const removeVerb = /\b(tira(r)?|remove(r)?|apaga(r)?|exclui(r)?|nao quero mais)\b/.test(flat) && !/\bpedido\b/.test(flat);
    const swapVerb = /\b(troca(r)?|substitui(r)?|muda(r)? por|em vez de|no lugar de)\b/.test(flat);
    const moreVerb = /\b(mais um|mais uma|mais dois|mais duas|mais tres|mais \d{1,2}|outro|outra|repete|de novo|denovo|adiciona mais|coloca mais|bota mais|manda mais|traz mais)\b/.test(flat);
    const asksTotal = /\b(quanto (fica|deu|ta|esta|vai dar|foi|sai|ficou)|total|subtotal|valor total|resumo( do pedido)?|carrinho|quanto ficou)\b/.test(flat);
    const literalQuantity = /^(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|\d{1,2})$/.test(flat);
    // perguntas informativas: o robô clássico responde com os dados reais, em qualquer momento (o carrinho continua guardado)
    if (topics.includes('hours') || topics.includes('order_status') || topics.includes('reservation_status') || topics.includes('reserve') || topics.includes('cancel_existing')) return null;
    if (topics.includes('address') && (!addressLike || /\b(voces|fica|ficam|restaurante|onde)\b/.test(flat))) return null;
    if (topics.includes('menu') && !startSignals && !target) return null;
    if (topics.includes('promo') && !couponMatch && !target) return null;
    if (topics.includes('delivery') && !hasDraft && !addressLike && !startSignals && !target) return null;
    if (topics.includes('payment') && !hasDraft && !paymentLike && !target) return null;
    if (asking && !hasDraft && !target && scored.length === 0 && !startSignals && !wantsClose && !memory.local.awaiting) return null;
    // fechar o pedido
    if (wantsClose) {
      if (!hasDraft) return finish('local_order', 'Ainda não tem nada no pedido. O que você gostaria de pedir?');
      return closeOrder();
    }
    // iniciar o pedido (venda pelo WhatsApp, sem link como substituto do atendimento)
    if (startSignals && !hasDraft && !memory.local.awaiting) {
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
      const decreaseVerb = /\b(tira(r)?|remove(r)?|menos|diminui(r)?)\s+(um|uma|dois|duas|tres|\d{1,2})\b/.test(flat) || /\b(uma|um) (menos|a menos)\b/.test(flat);
      if (decreaseVerb) { const decreased = await handleDecrease(); if (decreased) return decreased; }
      if (removeVerb) return handleRemove();
      if (moreVerb) { const more = await handleMore(); if (more) return more; }
      if (literalQuantity) { const qtyOutcome = await handleSetQuantity(quantityIn(words) ?? 1); if (qtyOutcome) return qtyOutcome; }
    }
    // produto: informar ou adicionar
    const chosenTarget = target ?? (orderVerb && !asking ? byOption : null);
    if (chosenTarget) {
      const wantsAdd = !asking || orderVerb;
      if (!wantsAdd) return productInfoReply(chosenTarget);
      return startProduct(chosenTarget, meaningful);
    }
    if (ambiguous.length > 1) {
      if (asking && !hasDraft) return productListReply(ambiguous);
      clearLocal();
      memory.local.awaiting = 'PRODUCT'; memory.local.candidates = ambiguous.map(product => product.id); memory.local.misses = 0;
      return finish('local_order', `Temos: ${ambiguous.map(product => `${product.name}${product.promo !== null ? ` (${brl(product.promo)})` : ''}`).join(', ')}. Qual você prefere?`);
    }
    // algo do cardápio foi citado sem ser pelo nome do produto (ex.: "tem de carne?" → sabor Carne): informa com os dados reais
    if (scored.length > 0) {
      const options = scored.slice(0, 4).map(item => item.product);
      return options.length === 1 ? productInfoReply(options[0]) : productListReply(options);
    }
    // nada reconhecido: com pedido em andamento, recupera de forma natural (sem menu); depois de 3 tentativas, chama uma pessoa
    if (hasDraft) {
      memory.local.misses = Math.min(5, memory.local.misses + 1);
      if (memory.local.misses >= 3) {
        const summary = pendingSummary();
        const out = await invoke('request_human_handoff', { reason: 'Não consegui entender o cliente depois de várias tentativas', summary });
        return finish('handoff', handoffText(), { handoff: out.handoff ?? { reason: 'não entendi o cliente', summary } });
      }
      return finish('local_order', `Não entendi bem 🤔 ${await nextStepQuestion()}`);
    }
    return null;
  }

  const outcome = await handle();
  if (!outcome || !outcome.handled) return { handled: false, replies: [], intent: 'local_unhandled', memory };
  if (!dryRun && args.saveMemory) await Promise.resolve(args.saveMemory(memory)).catch(() => undefined);
  return outcome;
}

import type { UserRole } from '@prisma/client';
import { ROLE_GROUPS, SCREEN_BY_HREF, accessNotice, explainScreen, topicById, viewerParts, type GuideResponse, type Viewer } from '../guide/engine';
import type { EffectiveAccess } from '../access/effective';
import { screenAccess } from '../access/screen-access';
import { PROCEDURES } from '../guide/procedures';
import { ROLE_LABELS } from '../guide/types';
import type { Insights } from '../insights';
import { PERIOD_INTENT, type Intent, type SalesPeriod } from '../intelligence';
import { localParts } from '../scheduling';
import { SALES_NOTE, answerData, answerSalesPeriods, isDataIntent, isOperational, type DataAnswer } from './analytics';
import { classify, optionsFor, type Decision, type SpecialistDomain } from './classify';
import { bump, parseContext, type AssistantContext, type IntentClass } from './context';
import { AREAS, FIRST_STEPS, VOCABULARY, areaQuestion, linksOf, menuPathOfHref, pathOf, type Area, type Concept, type Link } from './knowledge';
import { CAPABILITY_CHIPS, capabilitiesText, parseSocial, socialPrefix, socialReply, type SocialEnv } from './social';
import type { ScreenHit } from './screens';
import { canonical, firstName, lowerFirst, pick } from './text';

// The RM Assistente conversation engine. One message in, one reply out:
//   1. social phrases are separated from the request ("bom dia, tudo bem? quanto vendi hoje?");
//   2. the request is classified (classify.ts) BEFORE anything runs;
//   3. only then does the matching flow run — social (no data at all), teaching (no data), or a data query (permission and license first).
// It never writes anything: the assistant teaches, consults and explains; whoever acts is the user, on the screen.
export type DataAccess = { ok: true } | { ok: false; reason: 'ROLE' | 'LICENSE' };
export type SpecialistAnswer = { text: string; notes: string[]; denied: string | null };
export type Deps = {
  now: Date; timezone: string; role: UserRole;
  // Effective permissions of the user: what the assistant says about access follows the real group, not just the role label.
  access?: EffectiveAccess;
  userName(): Promise<string | null>;
  // Contracted modules of the company (null = no license row, everything open); only used to tell which lessons the plan includes.
  modules(): Promise<string[] | null>;
  // Permission AND license for the restaurant's numbers, decided on the server from the signed session.
  dataAccess(): Promise<DataAccess>;
  // Real indicators of the restaurant; only called when the classified intent needs them.
  insights(): Promise<Insights>;
  // Domain specialists of the SUPER IA (their own permission and license rules apply).
  specialist?(question: string, domain: SpecialistDomain): Promise<SpecialistAnswer>;
  onRoleDenied?(): Promise<void>;
};
export type ChatInput = { message: string; page?: string; topicId?: string; context?: unknown };
export type AssistantReply = {
  reply: string; intent: IntentClass; topic: string; confidence: 'high' | 'medium' | 'low';
  notes: string[]; links: Link[]; suggestions: string[]; related: { id: string; title: string }[];
  needsClarification: boolean; denied: 'ROLE' | 'LICENSE' | null; usedData: boolean; context: AssistantContext; generatedAt: string;
};

type Draft = {
  intent: IntentClass; topic: string; text: string; confidence?: 'high' | 'medium' | 'low';
  notes?: string[]; hrefs?: string[]; links?: Link[]; suggestions?: string[]; dataSuggestions?: string[]; related?: { id: string; title: string }[];
  offer?: AssistantContext['offer']; awaiting?: AssistantContext['awaiting']; last?: AssistantContext['last'] | 'keep';
  usedData?: boolean; denied?: 'ROLE' | 'LICENSE'; clarification?: boolean; social?: string[];
};

const FINANCE_DENIED = 'Você não possui permissão para consultar informações do módulo Financeiro. Solicite autorização ao administrador responsável.';
const SCOPE_NOTE = 'Eu só consulto e oriento: não altero cadastros, valores, pedidos nem lançamentos — quem faz a alteração é você, na tela.';
const lessonOf = (id: string) => PROCEDURES.find(procedure => procedure.id === id);
const shortTitle = (title: string) => title.replace(/\s*\(.*?\)/g, '').trim();
export const lessonQuestion = (id: string) => { const lesson = lessonOf(id); return lesson ? `Como ${lowerFirst(shortTitle(lesson.title))}?` : ''; };
const unique = <T>(items: T[]) => [...new Set(items)];

// What each calculation does, for "como você chegou nesse número?".
const HOW_CALCULATED: Partial<Record<Intent, string>> = {
  SALES_TODAY: 'Somo os pedidos concluídos de hoje, no fuso horário do restaurante. Pedidos abertos, em preparo ou cancelados não entram.',
  SALES_YESTERDAY: 'Somo os pedidos concluídos de ontem, no fuso horário do restaurante.', SALES_WEEK: 'Somo os pedidos concluídos dos últimos 7 dias (hoje incluído) e comparo com os 7 dias anteriores.',
  SALES_MONTH: 'Somo os pedidos concluídos do dia 1º até hoje e comparo com o mesmo período do mês passado.', SALES_LAST_MONTH: 'Somo os pedidos concluídos do mês anterior inteiro.',
  SALES_SUMMARY: 'Cada linha soma os pedidos concluídos do período, no fuso horário do restaurante.', AVG_TICKET: 'Divido o faturamento do mês pelo número de pedidos concluídos no mês.',
  PROFIT: 'Lucro bruto = faturamento dos produtos que têm custo cadastrado − o custo desses produtos (custo × quantidade vendida). Resultado operacional = faturamento do mês − despesas pagas no mês. Produtos sem custo ficam de fora e eu aviso a cobertura.',
  TOP_PRODUCTS: 'Ordeno os produtos pela quantidade vendida nos últimos 30 dias (pedidos concluídos).', WORST_PRODUCTS: 'Listo os produtos ativos com menor quantidade vendida nos últimos 30 dias.',
  BEST_MARGIN: 'Margem = (preço − custo) ÷ preço, só para produtos ativos com custo cadastrado.', EXPENSES: 'Somo as despesas já pagas (com baixa registrada) no mês e comparo com o mês anterior, por categoria.',
  RESTOCK: 'Comparo o saldo de cada insumo com o estoque mínimo que você cadastrou; só entram insumos que têm mínimo preenchido.', FORECAST: 'Uso a média de cada dia da semana nas últimas semanas. É uma estimativa e exige pelo menos 14 dias com vendas.',
  GOAL: 'Comparo o faturamento do mês com a meta e divido o que falta pelos dias que restam no mês.', PAYABLES: 'Somo as contas a pagar em aberto que já venceram ou vencem dentro da janela configurada em RM Inteligência.',
  DELAYED_ORDERS: 'Conto os pedidos abertos ou em preparo há mais tempo que o limite configurado em RM Inteligência.', DIAGNOSIS: 'Aplico regras sobre os seus números reais (tendência de vendas, margem, despesas, estoque crítico, pedidos atrasados) e listo o que merece atenção.',
};
const HOW_FALLBACK = 'Os números vêm direto dos pedidos, lançamentos financeiros e estoque registrados no seu restaurante — nada é inventado e o que é previsão eu aviso que é estimativa.';

const SALES_FAMILY = new Set<Intent>(['SALES_TODAY', 'SALES_YESTERDAY', 'SALES_WEEK', 'SALES_MONTH', 'SALES_LAST_MONTH', 'SALES_SUMMARY']);
const PERIOD_LABEL: Record<SalesPeriod, string> = { today: 'de hoje', yesterday: 'de ontem', week: 'da semana', month: 'do mês', lastMonth: 'do mês passado' };
const PERIOD_QUESTION: Record<SalesPeriod, string> = { today: 'Quanto vendi hoje?', yesterday: 'Quanto vendi ontem?', week: 'Quanto vendi esta semana?', month: 'Quanto vendi neste mês?', lastMonth: 'Quanto vendi no mês passado?' };

export async function converse(input: ChatInput, deps: Deps): Promise<AssistantReply> {
  const context = parseContext(input.context);
  const message = input.message.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  const canon = canonical(message, VOCABULARY);
  const once = <T>(load: () => Promise<T>) => { let pending: Promise<T> | null = null; return () => (pending ??= load()); };
  const d: Deps = { ...deps, userName: once(deps.userName), modules: once(deps.modules), dataAccess: once(deps.dataAccess), insights: once(deps.insights) };
  const hour = Math.floor(localParts(deps.now, deps.timezone).minutes / 60);
  const pending = Boolean(context.offer || context.awaiting);

  const socialEnv = async (needsName: boolean, needsData: boolean): Promise<SocialEnv> => ({
    name: needsName ? firstName(await d.userName()) : null, hour, greeted: context.greeted, counts: context.counts, pending, now: deps.now, timezone: deps.timezone,
    dataAllowed: needsData ? (await d.dataAccess()).ok : false, roleLabel: ROLE_LABELS[deps.role] ?? null,
  });

  const finish = async (draft: Draft, prefix = ''): Promise<AssistantReply> => {
    const access = draft.dataSuggestions?.length ? await d.dataAccess() : null;
    const modules = draft.hrefs?.length ? await d.modules() : null;
    const fromHrefs = (draft.hrefs ?? []).filter(href => canOpen(href, viewerOf(deps), modules)).flatMap(href => linksOf([href]));
    const links = [...(draft.links ?? []), ...fromHrefs].filter((link, index, all) => all.findIndex(other => other.href === link.href) === index).slice(0, 4);
    const suggestions = unique([...(draft.suggestions ?? []), ...(access?.ok ? draft.dataSuggestions ?? [] : [])]).slice(0, 5);
    const unknown = draft.intent === 'UNKNOWN';
    const last = draft.last === 'keep' || draft.last === undefined ? context.last : draft.last;
    const counts = bump(context.counts, draft.social ?? []);
    if (unknown) counts.UNKNOWN = (context.counts.UNKNOWN ?? 0) + 1; else delete counts.UNKNOWN;
    const next: AssistantContext = {
      turn: Math.min(context.turn + 1, 100_000), greeted: true, ...(last ? { last } : {}),
      ...(draft.offer ? { offer: draft.offer } : {}), ...(draft.awaiting ? { awaiting: draft.awaiting } : {}), counts,
    };
    return {
      reply: [prefix, draft.text].filter(Boolean).join('\n\n'), intent: draft.intent, topic: draft.topic, confidence: draft.confidence ?? 'high', notes: unique(draft.notes ?? []).slice(0, 4), links, suggestions,
      related: draft.related ?? [], needsClarification: Boolean(draft.clarification), denied: draft.denied ?? null, usedData: Boolean(draft.usedData), context: next, generatedAt: deps.now.toISOString(),
    };
  };

  // A lesson picked directly (related-lesson buttons send its id together with its title).
  if (input.topicId) {
    const guide = topicById(input.topicId, viewerOf(deps), await d.modules());
    if (guide) return finish(lessonDraft(guide, 'training', context));
  }

  const social = parseSocial(canon, message, { pending });

  // ---- purely social: no lesson, no tool, no query ----
  if (social.pure) {
    if (pending && social.acts.length === 1 && social.acts[0] === 'AFFIRM' && context.offer) return runOffer(context.offer, context, d, finish);
    const needsName = social.acts.some(act => act === 'GREETING' || act === 'GOODBYE');
    // Greetings and similar replies may carry suggestion buttons; the numbers' buttons are only offered to those who may see them.
    const needsData = social.acts.some(act => ['CAPABILITIES', 'IDENTITY', 'COMPLAINT', 'GREETING', 'WELLBEING_ASK', 'WELLBEING_TELL', 'MOOD_DOWN', 'APOLOGY'].includes(act));
    const reply = socialReply(social, await socialEnv(needsName, needsData));
    return finish({ intent: 'SOCIAL', topic: social.acts[0] ?? 'ACK', text: reply.text, suggestions: reply.suggestions, last: 'keep', social: social.acts, offer: reply.offer });
  }

  const hasSocialPrefix = social.acts.length > 0;
  const prefix = hasSocialPrefix ? socialPrefix(social, await socialEnv(social.acts.includes('GREETING'), false)) : '';
  const substantive = hasSocialPrefix ? social.rest : canon;
  const decision = classify({ canon: substantive, raw: message, context, page: input.page, role: viewerOf(deps) });
  const draft = await execute(decision, { message, canon: substantive, context, d, page: input.page, now: deps.now });
  if (hasSocialPrefix) draft.social = [...(draft.social ?? []), ...social.acts.filter(act => act === 'GREETING' || act === 'WELLBEING_ASK' || act === 'TOPIC_SWITCH')];
  return finish(draft, prefix);
}

// ---- helpers ----
const viewerOf = (deps: Pick<Deps, 'role' | 'access'>): Viewer => (deps.access ? { role: deps.role, access: deps.access } : deps.role);
function canOpen(href: string, viewer: Viewer, modules: string[] | null): boolean {
  const path = pathOf(href);
  const screen = SCREEN_BY_HREF.get(path);
  if (screen?.module && modules && !modules.includes(screen.module)) return false;
  const lessons = PROCEDURES.filter(procedure => procedure.href === path);
  const { role, access } = viewerParts(viewer);
  if (access) return lessons.length === 0 ? screenAccess(access, path).view : lessons.some(() => screenAccess(access, path).view);
  return lessons.length === 0 || lessons.some(procedure => ROLE_GROUPS[procedure.view].includes(role!));
}

// What the profile and the plan say about a lesson's screen; the same words are used wherever the lesson shows up.
function accessWarnings(guide: GuideResponse): string[] {
  const access = guide.access; const warnings: string[] = [];
  if (access?.module && access.moduleAvailable === false) warnings.push('⚠️ Esta área não está habilitada no plano da sua empresa. Fale com o suporte para contratar.');
  if (access && !access.canView) warnings.push(accessNotice(access, 'view'));
  else if (access && !access.canEdit) warnings.push(accessNotice(access, 'edit'));
  return warnings;
}
const canOpenLesson = (guide: GuideResponse) => !guide.access || (guide.access.canView && guide.access.moduleAvailable !== false);

function lessonDraft(guide: GuideResponse, how: 'training' | 'action' | 'topic', context: AssistantContext): Draft {
  const topic = guide.topic!; const lesson = lessonOf(topic.id);
  const title = lowerFirst(topic.title); const n = context.counts.TRAINING ?? 0;
  const warnings = accessWarnings(guide);
  const links = canOpenLesson(guide) ? linksOf([topic.href]) : [];
  const related = guide.related.slice(0, 3);
  if (how === 'topic') {
    return {
      intent: 'SYSTEM_HELP', topic: 'TOPIC', text: [`Sobre ${title}: ${guide.summary ?? ''}`, '', `📍 Onde: ${topic.menuPath}`, ...warnings, '', 'Quer que eu mostre o passo a passo? 😊'].join('\n'),
      links, related, notes: [], suggestions: ['Sim, quero o passo a passo'], offer: { kind: 'procedure', ref: topic.id }, last: { intent: 'SYSTEM_HELP', topic: 'TOPIC', ref: topic.id },
    };
  }
  const intro = how === 'action'
    ? (!context.counts.ACTION ? `Entendi o que você quer fazer! ${SCOPE_NOTE} Mas te guio com o passo a passo de “${topic.title}”:` : `Certo, vamos a isso! Quem faz a alteração é você, na tela — eu te guio no passo a passo de “${topic.title}”:`)
    : pick([`Claro! Aqui está o passo a passo para ${title} 😊`, `Vamos lá! Veja como ${title}:`, `Sem problemas! Para ${title}, siga estes passos:`], n);
  const steps = (guide.steps ?? []).map((step, index) => `${index + 1}. ${step}`);
  const more = lesson && (lesson.fields.length || lesson.verify.length || lesson.mistakes.length);
  const text = [intro, '', `📍 Onde: ${topic.menuPath}`, ...warnings, '', 'Passo a passo:', ...steps, ...(more ? ['', '💡 Quer que eu explique os campos, como conferir se deu certo ou os erros mais comuns?'] : [])].join('\n');
  return {
    intent: how === 'action' ? 'ACTION' : 'TRAINING', topic: how === 'action' ? 'ACTION_GUIDED' : 'LESSON', text, links, related, notes: [guide.notice],
    suggestions: more ? [...(lesson!.fields.length ? ['Explicar os campos'] : []), ...(lesson!.verify.length ? ['Como conferir?'] : []), ...(lesson!.mistakes.length ? ['Erros comuns'] : [])] : [],
    offer: more ? { kind: 'detail', ref: topic.id } : undefined, last: { intent: how === 'action' ? 'ACTION' : 'TRAINING', topic: how === 'action' ? 'ACTION_GUIDED' : 'LESSON', ref: topic.id }, social: [how === 'action' ? 'ACTION' : 'TRAINING'],
  };
}

function lessonDetails(id: string, section: 'all' | 'fields' | 'verify' | 'mistakes'): Draft | null {
  const lesson = lessonOf(id); if (!lesson) return null;
  const parts: string[] = [];
  if ((section === 'all' || section === 'fields') && lesson.fields.length) parts.push('📝 Campos:', ...lesson.fields.map(field => `• ${field.label}: ${field.help}`), '');
  if ((section === 'all' || section === 'verify') && lesson.verify.length) parts.push('✔ Como conferir se deu certo:', ...lesson.verify.map(item => `• ${item}`), '');
  if ((section === 'all' || section === 'mistakes') && lesson.mistakes.length) parts.push('⚠ Erros comuns:', ...lesson.mistakes.map(item => `• ${item}`), '');
  if (parts.length === 0) return { intent: 'TRAINING', topic: 'LESSON_DETAIL', text: 'Para esse passo a passo não tenho mais detalhes além do que já mostrei. Se ficar com dúvida em algum passo, me diga qual (ex.: "e o passo 3?").', last: { intent: 'TRAINING', topic: 'LESSON', ref: id } };
  const related = (lesson.related ?? []).flatMap(relatedId => lessonOf(relatedId) ?? []).map(item => ({ id: item.id, title: item.title })).slice(0, 3);
  return { intent: 'TRAINING', topic: 'LESSON_DETAIL', text: parts.join('\n').trim(), related, suggestions: ['Obrigado!'], last: { intent: 'TRAINING', topic: 'LESSON', ref: id }, social: ['TRAINING'] };
}

function stepDetail(id: string, step: number | 'next' | 'last', context: AssistantContext): Draft | null {
  const lesson = lessonOf(id); if (!lesson) return null;
  // The step shown last is remembered ("STEP:3") so "e o próximo?" continues from it.
  const total = lesson.steps.length;
  const current = Number(/^STEP:(\d+)$/.exec(context.last?.topic ?? '')?.[1] ?? 0);
  const index = step === 'last' ? total : typeof step === 'number' ? step : current + 1;
  const keep = { intent: 'TRAINING', topic: current ? `STEP:${current}` : 'LESSON', ref: id } as const;
  if (step === 'next' && current >= total) return { intent: 'TRAINING', topic: 'LESSON_STEP', text: 'Esse já foi o último passo! 🎉 Se quiser, posso mostrar como conferir se deu certo ou os erros mais comuns.', suggestions: ['Como conferir?', 'Erros comuns'], last: keep };
  if (index < 1 || index > total) return { intent: 'TRAINING', topic: 'LESSON_STEP', text: `Esse passo a passo tem ${total} passos. Qual deles você quer que eu detalhe?`, last: keep, clarification: true };
  const text = lesson.steps[index - 1];
  const fields = lesson.fields.filter(field => text.toLowerCase().includes(field.label.toLowerCase().replace(/\s*\(.*?\)/g, '')));
  const lines = [`Passo ${index} de ${total}: ${text}`, ...(fields.length ? ['', 'Sobre os campos deste passo:', ...fields.map(field => `• ${field.label}: ${field.help}`)] : [])];
  return { intent: 'TRAINING', topic: 'LESSON_STEP', text: lines.join('\n'), suggestions: index < total ? ['E o próximo passo?'] : ['Como conferir?'], last: { intent: 'TRAINING', topic: `STEP:${index}`, ref: id } };
}

function areaDraft(area: Area, dataSuggestions: string[]): Draft {
  const where = area.hrefs.map(href => menuPathOfHref(href)).filter((path): path is string => Boolean(path)).slice(0, 4);
  const lessons = area.procedures.flatMap(id => lessonOf(id) ?? []);
  const lines = [`${area.icon} ${area.name}`, area.intro, '', '📍 Onde fica:', ...where.map(path => `• ${path}`), '', '📚 Posso te ensinar:', ...lessons.map(lesson => `• ${shortTitle(lesson.title)}`)];
  if (area.asks.length) lines.push('', '📊 E, se o seu perfil tiver acesso, consultar os números:', ...area.asks.map(ask => `• “${ask}”`));
  lines.push('', lessons[0] ? `Quer começar por "${shortTitle(lessons[0].title)}"? Ou me diga qual dos assuntos acima você prefere.` : 'Por onde você quer começar?');
  return {
    intent: 'SYSTEM_HELP', topic: 'AREA', text: lines.join('\n'), hrefs: area.hrefs, suggestions: lessons.slice(0, 3).map(lesson => lessonQuestion(lesson.id)), dataSuggestions,
    last: { intent: 'SYSTEM_HELP', topic: 'AREA', ref: area.key }, offer: lessons[0] ? { kind: 'procedure', ref: lessons[0].id } : undefined,
  };
}

function conceptDraft(concept: Concept): Draft {
  const lesson = concept.procedure ? lessonOf(concept.procedure) : undefined;
  const where = concept.hrefs.map(href => menuPathOfHref(href)).find(Boolean);
  const lines = [`📘 ${concept.text}`, ...(where ? ['', `📍 Onde ver no sistema: ${where}`] : []), ...(lesson ? ['', `Quer o passo a passo de "${shortTitle(lesson.title)}"?`] : [])];
  return {
    intent: 'SYSTEM_HELP', topic: 'CONCEPT', text: lines.join('\n'), hrefs: concept.hrefs, offer: lesson ? { kind: 'procedure', ref: lesson.id } : undefined, suggestions: lesson ? ['Sim, quero o passo a passo'] : [],
    last: { intent: 'SYSTEM_HELP', topic: 'CONCEPT', ref: concept.procedure },
  };
}

async function denial(access: Extract<DataAccess, { ok: false }>, d: Deps, role: UserRole): Promise<Draft> {
  if (access.reason === 'ROLE') {
    await d.onRoleDenied?.();
    const label = ROLE_LABELS[role];
    return { intent: 'ANALYTICS', topic: 'DENIED', denied: 'ROLE', text: `Essa consulta é sobre os números do restaurante. ${FINANCE_DENIED}${label ? ` (Seu perfil: ${label}.)` : ''} 🔒\nPosso te ajudar a usar o sistema no que o seu perfil permite — é só perguntar.`, suggestions: CAPABILITY_CHIPS(false).slice(0, 3), last: 'keep' };
  }
  return { intent: 'ANALYTICS', topic: 'DENIED', denied: 'LICENSE', text: 'A análise dos números do restaurante faz parte do módulo RM Inteligência, que não está habilitado no plano da sua empresa. Fale com o suporte para contratar. Enquanto isso, continuo disponível para conversar e ensinar o passo a passo de qualquer tela. 😊', suggestions: CAPABILITY_CHIPS(false).slice(0, 3), last: 'keep' };
}

type Env = { message: string; canon: string; context: AssistantContext; d: Deps; page?: string; now: Date };

async function dataDraft(intents: Intent[], env: Env): Promise<Draft> {
  const access = await env.d.dataAccess();
  if (!access.ok) return denial(access, env.d, env.d.role);
  const insights = await env.d.insights();
  const multi = intents.length > 1 && intents.every(intent => SALES_FAMILY.has(intent));
  const answers: DataAnswer[] = multi ? [answerSalesPeriods(intents, insights)] : [answerData(intents[0], insights, env.message)];
  const first = answers[0];
  const operational = isOperational(intents[0]);
  // The "only completed orders count" remark is said once per conversation, not under every figure.
  const noteSeen = (env.context.counts.NOTE_SALES ?? 0) > 0;
  const notes = answers.flatMap(answer => answer.notes).filter(note => !(noteSeen && note === SALES_NOTE));
  const saysSalesNote = answers.some(answer => answer.notes.includes(SALES_NOTE)) && !noteSeen;
  return {
    intent: operational ? 'OPERATIONAL' : 'ANALYTICS', topic: intents[0], text: answers.map(answer => answer.text).join('\n\n'), notes, hrefs: first.hrefs,
    suggestions: first.suggestions, offer: first.offer ? { kind: 'procedure', ref: first.offer.ref } : undefined, last: { intent: operational ? 'OPERATIONAL' : 'ANALYTICS', topic: intents[0] }, usedData: true,
    social: saysSalesNote ? ['NOTE_SALES'] : [],
  };
}

async function runOffer(offer: NonNullable<AssistantContext['offer']>, context: AssistantContext, d: Deps, finish: (draft: Draft, prefix?: string) => Promise<AssistantReply>): Promise<AssistantReply> {
  const env: Env = { message: '', canon: '', context, d, now: d.now };
  if (offer.kind === 'procedure' && offer.ref) { const guide = topicById(offer.ref, viewerOf(d), await d.modules()); if (guide) return finish(lessonDraft(guide, 'training', context)); }
  if (offer.kind === 'detail' && offer.ref) { const draft = lessonDetails(offer.ref, 'all'); if (draft) return finish(draft); }
  if (offer.kind === 'area' && offer.ref) { const area = AREAS.find(item => item.key === offer.ref); if (area) return finish(areaDraft(area, area.asks)); }
  if (offer.kind === 'trail') return finish(trailDraft(d));
  if (offer.kind === 'data' && isDataIntent(offer.ref)) return finish(await dataDraft([offer.ref], env));
  if (offer.kind === 'capabilities') { const access = await d.dataAccess(); return finish({ intent: 'SOCIAL', topic: 'CAPABILITIES', text: capabilitiesText({ dataAllowed: access.ok, roleLabel: ROLE_LABELS[d.role] ?? null }), suggestions: CAPABILITY_CHIPS(access.ok), last: 'keep', social: ['CAPABILITIES'] }); }
  return finish({ intent: 'SOCIAL', topic: 'ACK', text: 'Certo! 😊 Me diz o que você quer fazer e eu ajudo.', last: 'keep' });
}

function trailDraft(d: Deps): Draft {
  const lessons = FIRST_STEPS.flatMap(id => topicById(id, viewerOf(d), null) ?? []);
  const lines = ['Ótima ideia! 🚀 Uma ordem que costuma funcionar para começar do zero:', ...lessons.map((guide, index) => `${index + 1}. ${guide.topic!.title} — ${guide.topic!.menuPath}`), '', 'Os itens de mesa, caixa e PDV dependem dos módulos contratados pela sua empresa. Quer começar pelo primeiro passo?'];
  return { intent: 'TRAINING', topic: 'TRAIL', text: lines.join('\n'), suggestions: FIRST_STEPS.slice(0, 3).map(lessonQuestion), offer: { kind: 'procedure', ref: FIRST_STEPS[0] }, last: { intent: 'TRAINING', topic: 'TRAIL' }, social: ['TRAINING'] };
}

async function execute(decision: Decision, env: Env): Promise<Draft> {
  const { d, context } = env;
  // The probe made while classifying knows nothing about the plan; the lesson shown carries the company's real modules (and what the profile may open).
  const withPlan = async (guide: GuideResponse): Promise<GuideResponse> => (guide.kind === 'procedure' && guide.topic ? topicById(guide.topic.id, viewerOf(d), await d.modules()) ?? guide : guide);
  switch (decision.type) {
    case 'training': return decision.guide.kind === 'fallback' ? fallbackDraft(decision.guide) : lessonDraft(await withPlan(decision.guide), 'training', context);
    case 'topic': return lessonDraft(await withPlan(decision.guide), 'topic', context);
    case 'screen': {
      // The plan and the profile matter here too: the classifier's probe knows neither, so the description is built again with the company's modules.
      const guide = decision.guide.kind === 'screen' && env.page ? explainScreen(env.page, viewerOf(d), await d.modules()) : decision.guide;
      return { intent: 'SYSTEM_HELP', topic: 'SCREEN', text: `Claro! Aqui está o que encontrei sobre a tela em que você está:\n\n${guide.answer}`, hrefs: guide.topic && guide.kind === 'screen' ? [guide.topic.href] : [], notes: [guide.notice], last: 'keep' };
    }
    case 'field': {
      const guide = decision.guide;
      const answer = guide.answer.replace(/\n\nQuer o passo a passo completo\?.*$/s, '');
      return { intent: 'SYSTEM_HELP', topic: 'FIELD', text: `${answer}\n\nQuer ver o passo a passo completo? 😊`, links: guide.topic ? linksOf([guide.topic.href]) : [], offer: guide.topic ? { kind: 'procedure', ref: guide.topic.id } : undefined, suggestions: ['Sim, quero o passo a passo'], last: { intent: 'SYSTEM_HELP', topic: 'FIELD', ref: guide.topic?.id } };
    }
    case 'concept': return conceptDraft(decision.concept);
    case 'unknownConcept': return { intent: 'SYSTEM_HELP', topic: 'CONCEPT_UNKNOWN', confidence: 'low', text: 'Essa definição eu não tenho no meu material do RM Restaurant, e prefiro não inventar. 🙂 Se for algo que você viu em uma tela do sistema, me diga em qual tela que eu explico os campos dela.', suggestions: ['O que o sistema faz?', 'Explique esta tela'], clarification: true, last: 'keep' };
    case 'area': return areaDraft(decision.area, decision.area.asks);
    case 'overview': {
      const lines = ['O RM Restaurant reúne tudo para tocar o restaurante. Estas são as áreas que posso te explicar e ensinar:', ...AREAS.map(area => `${area.icon} ${area.name}`), '', 'Sobre qual delas você quer saber mais? Se estiver começando, peça "por onde começo?" que eu monto uma trilha de primeiros passos.'];
      return { intent: 'SYSTEM_HELP', topic: 'OVERVIEW', text: lines.join('\n'), suggestions: ['Por onde começo a usar o sistema?', ...AREAS.slice(0, 4).map(areaQuestion)], last: { intent: 'SYSTEM_HELP', topic: 'OVERVIEW' }, offer: { kind: 'trail' } };
    }
    case 'trail': return trailDraft(d);
    case 'availability': {
      if (decision.guide?.topic) {
        const guide = await withPlan(decision.guide); const topic = guide.topic!;
        return { intent: 'SYSTEM_HELP', topic: 'AVAILABILITY', text: [`Sim! ${guide.summary ?? topic.title}`, '', `📍 Onde: ${topic.menuPath}`, ...accessWarnings(guide), '', 'Quer que eu mostre o passo a passo?'].join('\n'), links: canOpenLesson(guide) ? linksOf([topic.href]) : [], offer: { kind: 'procedure', ref: topic.id }, suggestions: ['Sim, quero o passo a passo'], last: { intent: 'SYSTEM_HELP', topic: 'AVAILABILITY', ref: topic.id } };
      }
      const area = decision.area!;
      return { ...areaDraft(area, area.asks), text: `Sim, o RM Restaurant tem essa parte: ${area.name}.\n\n${areaDraft(area, []).text}`, topic: 'AVAILABILITY' };
    }
    case 'navigate': {
      if (decision.guide?.topic) {
        const guide = await withPlan(decision.guide); const topic = guide.topic!;
        return { intent: 'ACTION', topic: 'NAVIGATE', text: [`Claro! Aqui está o atalho: ${topic.title}.`, `📍 ${topic.menuPath}`, ...accessWarnings(guide)].join('\n'), links: canOpenLesson(guide) ? linksOf([topic.href]) : [], offer: { kind: 'procedure', ref: topic.id }, suggestions: ['Sim, quero o passo a passo'], last: { intent: 'ACTION', topic: 'NAVIGATE', ref: topic.id } };
      }
      const area = decision.area!;
      return { intent: 'ACTION', topic: 'NAVIGATE', text: `Claro! Aqui estão os atalhos para ${area.name}:\n${area.hrefs.map(href => menuPathOfHref(href)).filter(Boolean).slice(0, 4).map(path => `• ${path}`).join('\n')}`, hrefs: area.hrefs, offer: { kind: 'area', ref: area.key }, last: { intent: 'ACTION', topic: 'NAVIGATE' } };
    }
    case 'action': {
      if (decision.guide?.topic) return lessonDraft(await withPlan(decision.guide), 'action', context);
      if (decision.area) {
        const area = decision.area; const lessons = area.procedures.flatMap(id => lessonOf(id) ?? []).slice(0, 4);
        return { intent: 'ACTION', topic: 'ACTION_AREA', text: `${SCOPE_NOTE}\n\nEssa tarefa fica em ${area.name}. Quer que eu te mostre como fazer? Posso ensinar:\n${lessons.map(lesson => `• ${shortTitle(lesson.title)}`).join('\n')}`, hrefs: area.hrefs, suggestions: lessons.slice(0, 3).map(lesson => lessonQuestion(lesson.id)), last: { intent: 'ACTION', topic: 'ACTION_AREA', ref: area.key }, offer: { kind: 'area', ref: area.key } };
      }
      return { intent: 'ACTION', topic: 'ACTION_UNKNOWN', confidence: 'low', text: `${SCOPE_NOTE}\n\nAinda não tenho um passo a passo para essa tarefa. Me diga o que você quer fazer — por exemplo, “como cadastro um produto?” ou “como faço o fechamento do caixa?” — que eu te guio.`, suggestions: optionsFor('fazer').slice(0, 4), clarification: true, last: 'keep' };
    }
    case 'data': return dataDraft(decision.intents, env);
    case 'specialist': {
      // The specialists have their own, finer permission rules (the kitchen sees stock, delivery profiles see delivery…); a refusal there is theirs to explain.
      if (!d.specialist) return unknownDraft(context);
      const answer = await d.specialist(env.message, decision.domain);
      const topic = `SPECIALIST_${decision.domain.toUpperCase()}`;
      if (answer.denied) return { intent: 'OPERATIONAL', topic, denied: 'ROLE', text: `${answer.denied} 🔒\nPosso te ajudar a usar o sistema no que o seu perfil permite — é só perguntar.`, suggestions: CAPABILITY_CHIPS(false).slice(0, 3), last: 'keep' };
      const analytic = decision.domain === 'finance' || decision.domain === 'customers';
      return { intent: analytic ? 'ANALYTICS' : 'OPERATIONAL', topic, text: answer.text, notes: answer.notes, usedData: true, suggestions: ['O que precisa de atenção?'], last: { intent: analytic ? 'ANALYTICS' : 'OPERATIONAL', topic } };
    }
    case 'lookup': return { intent: 'OPERATIONAL', topic: 'LOOKUP', confidence: 'medium', text: `Essa informação (${decision.what}) eu ainda não consigo consultar em tempo real por aqui, e prefiro não te passar nada desatualizado. 🙂 Você vê direto em:\n${decision.hrefs.map(href => menuPathOfHref(href)).filter(Boolean).map(path => `• ${path}`).join('\n')}`, hrefs: decision.hrefs, suggestions: ['O que precisa de atenção?', 'Resumo das vendas'], last: 'keep' };
    case 'clarify': {
      const verb = decision.verb; const options = optionsFor(verb);
      return { intent: 'UNKNOWN', topic: 'CLARIFY', confidence: 'medium', clarification: true, text: verb === 'fazer' ? 'Claro, posso ajudar! O que você quer fazer? Por exemplo:' : `Claro! O que você quer ${verb}? Por exemplo:`, suggestions: options.slice(0, 5), awaiting: { kind: 'object', verb: verb === 'fazer' ? 'fazer' : verb }, last: 'keep' };
    }
    case 'ambiguous': return { intent: 'UNKNOWN', topic: 'CLARIFY', confidence: 'medium', clarification: true, text: decision.text, suggestions: decision.options, last: 'keep' };
    case 'screenTopic': return screenDraft(decision.hits, d);
    case 'unsure': return fallbackDraft({ related: decision.related });
    case 'recall': return recallDraft(context);
    case 'followup': return followUp(decision, env);
    case 'unknown': return unknownDraft(context);
  }
}

// A screen of the system that has no lesson (yet): where it is and what it offers, built from the generated screen index — nothing else is invented about it.
async function screenDraft(hits: ScreenHit[], d: Deps): Promise<Draft> {
  const titleOf = (screen: ScreenHit['screen']) => screen.title ?? screen.menu[0]?.label ?? screen.href;
  if (hits.length > 1) {
    return { intent: 'SYSTEM_HELP', topic: 'SCREEN_CHOICE', confidence: 'medium', clarification: true, text: `Encontrei mais de uma tela com esse assunto: ${hits.map(hit => `“${titleOf(hit.screen)}”`).join(' e ')}. Qual delas você quer ver?`, suggestions: hits.slice(0, 3).map(hit => `Onde fica ${titleOf(hit.screen)}?`), last: 'keep' };
  }
  const screen = hits[0].screen;
  const guide = explainScreen(screen.href, viewerOf(d), await d.modules());
  return {
    intent: 'SYSTEM_HELP', topic: 'SCREEN_TOPIC',
    text: `Encontrei a tela “${titleOf(screen)}” no sistema. 😊 Ainda não tenho um passo a passo para ela, mas aqui está o que ela oferece:\n\n${guide.answer}`,
    hrefs: [screen.href], notes: [guide.notice], last: 'keep',
  };
}

// "Você lembra do que eu perguntei?": the assistant remembers the subject of its last answer (the context travels with the conversation) and says so — or says honestly that nothing came up yet.
const DATA_LABEL: Partial<Record<Intent, string>> = {
  SALES_TODAY: 'as vendas de hoje', SALES_YESTERDAY: 'as vendas de ontem', SALES_WEEK: 'as vendas da semana', SALES_MONTH: 'as vendas do mês', SALES_LAST_MONTH: 'as vendas do mês passado', SALES_SUMMARY: 'o resumo das vendas',
  PROFIT: 'o lucro', BEST_DAY: 'o melhor dia de vendas', TOP_PRODUCTS: 'os produtos mais vendidos', BEST_MARGIN: 'a margem dos produtos', WORST_PRODUCTS: 'os produtos que menos vendem', EXPENSES: 'as despesas', WASTE: 'o desperdício',
  TOP_EMPLOYEE: 'o desempenho da equipe', AVG_TICKET: 'o ticket médio', GOAL: 'a meta mensal', RESTOCK: 'o estoque crítico', PERFORMANCE: 'a evolução do negócio', FORECAST: 'a previsão de faturamento', CHANNELS: 'os canais de venda',
  PEAK_HOURS: 'os horários de pico', ALERTS: 'os alertas do negócio', PAYABLES: 'as contas a pagar', RECEIVABLES: 'as contas a receber', DELAYED_ORDERS: 'os pedidos atrasados', DIAGNOSIS: 'o diagnóstico do negócio',
};
function recallDraft(context: AssistantContext): Draft {
  const last = context.last;
  const lesson = last?.ref ? lessonOf(last.ref) : undefined;
  const area = last?.topic === 'AREA' && last.ref ? AREAS.find(item => item.key === last.ref) : undefined;
  const subject = lesson ? `o passo a passo para ${lowerFirst(shortTitle(lesson.title))}` : area ? `a área ${area.name}` : isDataIntent(last?.topic) ? DATA_LABEL[last!.topic as Intent] : undefined;
  if (!subject) return { intent: 'SOCIAL', topic: 'RECALL', text: 'Ainda não conversamos sobre um assunto específico por aqui. 😊 Sobre o que você quer falar? Posso ensinar a usar o sistema, consultar os números do restaurante ou só trocar uma ideia.', suggestions: CAPABILITY_CHIPS(false).slice(0, 3), last: 'keep' };
  return { intent: 'SOCIAL', topic: 'RECALL', text: `Lembro sim! 😊 Estávamos falando sobre ${subject}. Quer que eu continue, detalhe algum ponto ou prefere mudar de assunto?`, suggestions: lesson ? ['Mais detalhes', 'Explicar os campos', 'Mudando de assunto'] : ['Mais detalhes', 'Mudando de assunto'], last: 'keep' };
}

function fallbackDraft(guide: Pick<GuideResponse, 'related'>): Draft {
  const options = guide.related.map(item => item.title);
  return {
    intent: 'TRAINING', topic: 'LESSON_UNSURE', confidence: 'low', clarification: true,
    text: ['Hmm, não tenho certeza de qual procedimento você procura — e prefiro não te ensinar algo errado. 🙂', ...(options.length ? ['', 'Talvez seja um destes:', ...options.map(title => `• ${title}`)] : []), '', 'Tente me dizer a tela ou a tarefa (ex.: “como cadastro um fornecedor?”).'].join('\n'),
    related: guide.related, suggestions: ['O que o sistema faz?'], last: 'keep',
  };
}

function unknownDraft(context: AssistantContext): Draft {
  const repeated = (context.counts.UNKNOWN ?? 0) >= 1;
  const scope = 'Eu cuido do RM Restaurant: ensino a usar o sistema, consulto os números do restaurante e converso por aqui.';
  const text = repeated
    ? `Ainda não consegui entender. 😕 ${scope} Vamos por partes: escolha uma das opções abaixo ou descreva em poucas palavras o que você quer fazer. Se preferir falar com uma pessoa, use “Suporte e chamados” (menu lateral › Configurações gerais).`
    : `Hmm, não tenho certeza se entendi 🤔. Pode ser algo fora do que eu sei fazer — ${lowerFirst(scope)} Pode me dizer de outro jeito? Por exemplo: “como cadastro um produto?” ou “quanto vendi hoje?”.`;
  return { intent: 'UNKNOWN', topic: 'UNKNOWN', confidence: 'low', clarification: true, text, hrefs: repeated ? ['/support'] : [], suggestions: CAPABILITY_CHIPS(false).slice(0, 3), dataSuggestions: ['Quanto vendi hoje?'], last: 'keep' };
}

async function followUp(decision: Extract<Decision, { type: 'followup' }>, env: Env): Promise<Draft> {
  const { context } = env; const last = context.last;
  const lesson = last?.ref && lessonOf(last.ref) ? last.ref : null;
  const ask = (text: string, chips: string[] = []): Draft => ({ intent: 'UNKNOWN', topic: 'FOLLOWUP_UNCLEAR', confidence: 'medium', clarification: true, text, suggestions: chips, last: 'keep' });
  switch (decision.kind) {
    case 'period': {
      const analysis = last && (last.intent === 'ANALYTICS' || last.intent === 'OPERATIONAL');
      const intents = decision.periods.map(period => PERIOD_INTENT[period]);
      if (analysis) return dataDraft(intents, env);
      // Nothing to continue from: say what the period would be about instead of guessing the subject.
      const label = decision.periods.map(period => PERIOD_LABEL[period]).join(' e ');
      return { ...ask(`Você quer ver as vendas ${label}? Posso mostrar!`, [PERIOD_QUESTION[decision.periods[0]]]), offer: { kind: 'data', ref: intents[0] } };
    }
    case 'detail': {
      if (lesson) return lessonDetails(lesson, 'all')!;
      const intent = isDataIntent(last?.topic) ? last!.topic as Intent : null;
      if (last && (last.intent === 'ANALYTICS' || last.intent === 'OPERATIONAL') && intent) return { intent: last.intent, topic: 'EXPLAIN', text: `Como cheguei nesse número: ${HOW_CALCULATED[intent] ?? HOW_FALLBACK}`, suggestions: ['Resumo das vendas', 'O que precisa de atenção?'], last: 'keep' };
      if (last?.intent === 'SYSTEM_HELP' && last.topic === 'AREA' && last.ref) { const area = AREAS.find(item => item.key === last.ref); if (area) return { ...areaDraft(area, area.asks), text: `Claro! Em ${area.name} eu posso te ensinar, passo a passo:\n${area.procedures.flatMap(id => lessonOf(id) ?? []).map(item => `• ${item.title}`).join('\n')}\n\nQual deles você quer ver?` }; }
      return ask('Claro! Sobre o que você quer mais detalhes? Me diga o assunto — por exemplo, “como cadastro um produto?” ou “quanto vendi hoje?”.', CAPABILITY_CHIPS(false).slice(0, 3));
    }
    case 'repeat': {
      if (lesson) { const guide = topicById(lesson, viewerOf(env.d), await env.d.modules()); if (guide) return lessonDraft(guide, 'training', context); }
      if (last && (last.intent === 'ANALYTICS' || last.intent === 'OPERATIONAL') && isDataIntent(last.topic)) return dataDraft([last.topic], env);
      return ask('Posso repetir, mas ainda não respondi nada nesta conversa. Sobre o que você quer saber?', CAPABILITY_CHIPS(false).slice(0, 3));
    }
    case 'step': {
      if (!lesson) return ask('De qual passo a passo você está falando? Me diga a tarefa — por exemplo, “como cadastro um produto?” — e eu detalho cada passo.', CAPABILITY_CHIPS(false).slice(0, 3));
      return stepDetail(lesson, decision.step, context) ?? ask('Qual passo você quer que eu detalhe?');
    }
    case 'section': {
      if (!lesson) return ask('De qual passo a passo você quer ver isso? Me diga a tarefa — por exemplo, “como cadastro um produto?”.', CAPABILITY_CHIPS(false).slice(0, 3));
      return lessonDetails(lesson, decision.section) ?? ask('Qual passo a passo?');
    }
  }
}

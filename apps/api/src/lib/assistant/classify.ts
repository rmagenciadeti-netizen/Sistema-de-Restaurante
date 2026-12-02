import type { UserRole } from '@prisma/client';
import type { DomainKey } from '../ai/types';
import { answerGuide, scoreProcedures, type GuideResponse } from '../guide/engine';
import { PROCEDURES } from '../guide/procedures';
import { detectIntents, detectPeriods, type Intent, type SalesPeriod } from '../intelligence';
import type { AssistantContext } from './context';
import { AREAS, VOCABULARY, areaPhrases, areaQuestion, findConcept, headlineArea, matchAreas, type Area, type Concept } from './knowledge';
import { findScreens, knows, lessonWords, stems, type ScreenHit } from './screens';
import { wordsOf } from './text';

// Intent classification: decides WHAT the message is before any lesson, tool or query runs. Pure and synchronous, so it is cheap to test and to audit.
//   SOCIAL (handled in social.ts) · SYSTEM_HELP (what is it / does the system do it) · TRAINING (how do I) · OPERATIONAL (what is happening now) ·
//   ANALYTICS (financial and commercial analysis) · ACTION (asks the assistant to do something) · UNKNOWN (ask again, never invent).
export type SpecialistDomain = Extract<DomainKey, 'customers' | 'delivery' | 'production' | 'finance' | 'purchasing'>;
export type Decision =
  | { type: 'followup'; kind: 'detail' | 'repeat' }
  | { type: 'followup'; kind: 'step'; step: number | 'next' | 'last' }
  | { type: 'followup'; kind: 'section'; section: 'fields' | 'verify' | 'mistakes' }
  | { type: 'followup'; kind: 'period'; periods: SalesPeriod[] }
  | { type: 'training'; guide: GuideResponse; resolved?: boolean }
  | { type: 'screen'; guide: GuideResponse }
  | { type: 'field'; guide: GuideResponse }
  | { type: 'topic'; guide: GuideResponse }
  | { type: 'concept'; concept: Concept }
  | { type: 'unknownConcept' }
  | { type: 'area'; area: Area }
  | { type: 'overview' }
  | { type: 'trail' }
  | { type: 'availability'; guide: GuideResponse | null; area: Area | null }
  | { type: 'navigate'; guide: GuideResponse | null; area: Area | null }
  | { type: 'action'; verb: string; guide: GuideResponse | null; area: Area | null }
  | { type: 'data'; intents: Intent[] }
  | { type: 'specialist'; domain: SpecialistDomain }
  | { type: 'lookup'; what: string; hrefs: string[] }
  | { type: 'screenTopic'; hits: ScreenHit[] }
  | { type: 'unsure'; related: { id: string; title: string }[] }
  | { type: 'recall' }
  | { type: 'clarify'; verb: string }
  | { type: 'ambiguous'; text: string; options: string[] }
  | { type: 'unknown' };

const FILLERS = new Set(['e', 'se', 'mas', 'agora', 'entao', 'no', 'na', 'nos', 'nas', 'de', 'do', 'da', 'dos', 'das', 'neste', 'nesta', 'nesse', 'nessa', 'deste', 'desta', 'desse', 'dessa', 'esse', 'essa', 'este', 'esta', 'o', 'a', 'os', 'as', 'ultimo', 'ultimos', 'tambem', 'por', 'favor', 'em', 'para', 'sobre', 'quero', 'ver', 'saber']);
const PERIOD_WORDS = new Set(['hoje', 'ontem', 'anteontem', 'semana', 'mes', 'passado', 'anterior', '7', 'dias', 'sete', 'atras', 'dia', 'mensal', 'semanal']);
const periodOnly = (c: string) => detectPeriods(c).length > 0 && wordsOf(c).every(word => FILLERS.has(word) || PERIOD_WORDS.has(word));

const DETAIL = /^(?:(?:me )?(?:da|de|passa|passe) )?(?:mais )?(?:detalhes?|detalha|detalhar|detalhado|detalhe)(?: melhor| disso| isso)?$|^(?:pode |poderia )?(?:explicar|explica|explique)(?: melhor| mais| isso| de novo| novamente| direito)?$|^(?:como assim|nao entendi(?: direito| bem| isso)?|fale mais|fala mais|conta mais|continua|continue|mais|e mais|mais uma coisa|resumo|resumir|resume)$/;
const REPEAT = /^(?:repete|repita|repetir|pode repetir|de novo|outra vez|mais uma vez|atualiza|atualize|atualizar|de novo por favor)$/;
// "Você lembra do que eu perguntei?", "sobre o que estamos falando?": questions about the conversation itself.
const RECALL = /^(?:voce )?(?:lembra|sabe|recorda)(?: se| do que| o que| qual| de)?(?: foi)? (?:eu )?(?:te )?(?:perguntei|falei|disse|pedi|escrevi)\b|^(?:e )?(?:o que|qual)(?: foi)? (?:eu )?(?:te )?(?:perguntei|falei|disse|pedi|escrevi)(?: antes| agora| ha pouco| anteriormente| por ultimo)?$|^(?:qual|e)(?: foi)?(?: a)?(?: minha)? (?:ultima|anterior) (?:pergunta|mensagem|duvida)$|^(?:sobre )?(?:o que|do que|que assunto)(?: a gente| nos)?(?: estavamos| estamos| estava)? (?:falando|conversando)$/;
const ORDINAL: Record<string, number> = { primeiro: 1, primeira: 1, segundo: 2, segunda: 2, terceiro: 3, terceira: 3, quarto: 4, quinto: 5, sexto: 6, setimo: 7, oitavo: 8, nono: 9, decimo: 10, um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
// Own properties only: "passo constructor" is not a step.
const ordinal = (word: string): number | undefined => (Object.prototype.hasOwnProperty.call(ORDINAL, word) ? ORDINAL[word] : undefined);
function stepOf(c: string): number | 'next' | 'last' | null {
  if (/^(?:e )?(?:o )?(?:proximo|seguinte)(?: passo)?$|^e depois$|^e agora$|^depois disso$|^e em seguida$/.test(c)) return 'next';
  if (/^(?:e )?(?:o )?(?:qual (?:e )?o )?ultimo passo$|^(?:e )?(?:o )?ultimo$/.test(c)) return 'last';
  const byNumber = c.match(/^(?:e |qual |me explica |explica |detalha |detalhe )*(?:o )?(?:passo|etapa) (\d{1,2}|[a-z]+)(?: de novo)?$/);
  if (byNumber) { const value = /^\d+$/.test(byNumber[1]) ? Number(byNumber[1]) : ordinal(byNumber[1]); return value ?? null; }
  const byOrdinal = c.match(/^(?:e |qual (?:e )?)*(?:o )?(primeiro|segundo|terceiro|quarto|quinto|sexto|setimo|oitavo|nono|decimo) passo$/);
  return byOrdinal ? ordinal(byOrdinal[1]) ?? null : null;
}
const SECTION: { section: 'fields' | 'verify' | 'mistakes'; re: RegExp }[] = [
  { section: 'fields', re: /\b(?:campos?|o que (?:eu )?(?:preencho|coloco|digito)|explicar os campos|explica os campos)\b/ },
  { section: 'mistakes', re: /\b(?:erros?(?: comuns?)?|cuidados?|armadilhas?|o que (?:pode )?(?:da|dar) errado|problemas comuns)\b/ },
  { section: 'verify', re: /\b(?:conferir|confiro|conferencia|verificar|verifico|como sei que (?:deu certo|funcionou)|deu certo|validar)\b/ },
];

const STATE_COMO = /^como (?:esta|estao|foi|foram|vai|vao|anda|andam|ficou|ficaram|estava|estavam|tem ido|esteve)\b/;
const HOWTO = /^(?:como|onde)\b|\b(?:passo a passo|tutorial|me ensina|ensina|ensine|ensinar|aprender|treinamento|treinar|capacitacao|qual (?:e )?(?:o )?(?:menu|caminho|tela)|em que (?:menu|tela))\b/;
const TRAIL = /\b(?:por onde (?:eu )?(?:comeco|comecar|inicio|iniciar)|primeiros passos|comecar a usar|como comecar|como comeco|aprender a usar o sistema|como usar o sistema|treinamento|me ensina(?:r)? (?:a )?usar o sistema|tutorial do sistema)\b/;
const CONCEPT_CUE = /\b(?:o que (?:e|sao|significa|significam|quer dizer|seria)|para que serve|pra que serve|qual (?:e )?(?:a )?diferenca|significado|conceito|defina|definicao)\b/;
const OVERVIEW = /\b(?:(?:quais|que) (?:sao )?(?:os )?(?:modulos|funcionalidades|recursos|funcoes|telas|areas|opcoes)|o que (?:o )?(?:sistema|rm restaurant|rm|programa) (?:faz|tem|oferece|consegue|pode)|me (?:fale|fala|conte|conta) sobre (?:o )?(?:sistema|rm restaurant|rm)$|para que serve o (?:sistema|rm restaurant|rm)$|o que e o (?:sistema|rm restaurant|rm)$|o que (?:da|posso) (?:para|pra) fazer (?:no|com o) (?:sistema|rm))\b/;
const AVAILABILITY = /^(?:o sistema|voces|o rm|o rm restaurant|o programa)\s+(?:faz|fazem|tem|tem como|emite|emitem|aceita|aceitam|permite|permitem|suporta|integra|possui|controla|calcula|gera|imprime)\b|^(?:tem|existe|ha|da|e possivel|consigo|posso)\s+(?:como\s+|para\s+|pra\s+)?\w+/;
const SCREEN_ASK = /\b(?:expli[cq]\w* (?:esta|essa|a) tela|o que (?:e|faz) (?:esta|essa) tela|para que serve (?:esta|essa) tela|ajuda (?:desta|dessa) tela|onde estou)\b/;
const ABOUT = /^(?:(?:me )?(?:fale|fala|conte|conta|explique|explica|mostre|mostra)(?: um pouco| mais)? (?:sobre|de|do|da|dos|das)|(?:quero|queria|gostaria de) saber (?:mais )?(?:sobre|de|do|da)|sobre)\s+(?:o |a |os |as )?(.+)$/;

const NAV = /^(?:(?:eu )?(?:quero|queria|preciso|gostaria de|vou|pode|poderia|bora)\s+)*(?:me )?(?:leva|levar|ir|vai|acessar|acesse|entrar|entra)\s+(?:(?:para|pra|a|ao|na|no|em|ate)\s+)*(?:a |o |as |os )?(?:tela |pagina |menu |modulo |area |secao )?(?:de |do |da |dos |das )?(.+)$|^(?:onde (?:fica|ficam|esta|estao|encontro|acho|vejo)|atalho (?:para|do|da)|link (?:para|do|da))\s+(?:o |a |os |as )?(.+)$/;

const FRAME = /^(?:(?:eu |vc |voce )?(?:quero|queria|preciso|precisava|gostaria de|gostaria|vou|vamos|bora|tenho que|tenho de|desejo|pode|poderia|consegue|da para|da pra|me ajuda a|me ajude a|ajuda a|favor|por favor|agora|entao|ai)\s+)+/;
const ACTION_STEMS: [RegExp, string][] = [
  [/^cadastr\w*/, 'cadastrar'], [/^(?:criar|cria|crie|crio)$/, 'criar'], [/^adicion\w*/, 'adicionar'], [/^(?:inclu\w*|inserir|insira|insere)$/, 'incluir'], [/^lanc(?:ar|a|e|o)$/, 'lancar'], [/^registr\w*/, 'registrar'],
  [/^abr(?:ir|a|e|o)$/, 'abrir'], [/^fech(?:ar|a|e|o)$/, 'fechar'], [/^emit(?:ir|a|e|o)$/, 'emitir'], [/^cancel\w*/, 'cancelar'], [/^(?:exclu\w*|delet\w*|apag\w*|remov\w*)$/, 'excluir'],
  [/^(?:alter(?:ar|a|e)|edit(?:ar|a|e)|atualiz\w*|mud(?:ar|a|e)|troc(?:ar|a|e))$/, 'alterar'], [/^configur\w*/, 'configurar'], [/^(?:ativ(?:ar|a|e)|desativ\w*|bloque\w*|libera\w*)$/, 'ativar'],
  [/^(?:import(?:ar|a|e)|export(?:ar|a|e))$/, 'importar'], [/^imprim\w*/, 'imprimir'], [/^(?:gerar|gere|gera)$/, 'gerar'], [/^baix(?:ar|a|e)$/, 'baixar'], [/^(?:pagar|paga|pague)$/, 'pagar'],
  [/^reserv(?:ar|a|e)$/, 'reservar'], [/^(?:ajust(?:ar|a|e)|corrig\w*)$/, 'ajustar'], [/^vender$/, 'vender'], [/^(?:fazer|faca)$/, 'fazer'], [/^(?:conectar|conecta|conecte|parear|pareia)$/, 'conectar'], [/^(?:montar|monta|monte)$/, 'montar'],
];
export function actionOf(c: string): { verb: string; object: string } | null {
  const body = c.replace(FRAME, '').trim(); const [first, ...rest] = body.split(' ');
  if (!first) return null;
  const stem = ACTION_STEMS.find(([re]) => re.test(first));
  return stem ? { verb: stem[1], object: rest.join(' ').trim() } : null;
}

// Questions the assistant cannot answer from data it can read (live status). It says so and points to the screen that shows it, instead of guessing.
const LOOKUPS: { re: RegExp; what: string; hrefs: string[] }[] = [
  { re: /\b(?:saldo|dinheiro|valor|quanto)\b.*\b(?:caixa|banco|conta bancaria)\b|\b(?:caixa|banco)\b.*\b(?:saldo|quanto tem)\b|\bsaldo\b/, what: 'o saldo do caixa e do banco', hrefs: ['/cash', '/bank-reconciliation'] },
  { re: /\bmesas?\b.*\b(?:ocupad\w*|livres?|disponiveis|disponivel|abert\w*)\b|\bquantas mesas\b/, what: 'quais mesas estão ocupadas ou livres', hrefs: ['/tables', '/comandas'] },
  { re: /\bcaixa\b.*\b(?:aberto|fechado|aberta|fechada)\b/, what: 'se o caixa está aberto', hrefs: ['/cash'] },
  { re: /\bpedidos?\b.*\b(?:abert\w*|andamento|preparo|fila|pendentes?)\b|\bquantos pedidos\b/, what: 'os pedidos em andamento', hrefs: ['/monitor', '/kds'] },
];
const SPECIALISTS: { domain: SpecialistDomain; re: RegExp }[] = [
  { domain: 'customers', re: /\bclientes?\b.*\b(?:inativ\w*|recorrent\w*|fieis|fiel|novos?|perdid\w*|vip|que mais compra\w*|que nao volt\w*)\b|\bsegmenta\w*|\brfm\b/ },
  { domain: 'delivery', re: /\b(?:entregas?|delivery|motoboy|entregador\w*)\b.*\b(?:atras\w*|demor\w*|tempo|desempenho|cancel\w*|quantas|quantos)\b|\b(?:tempo|desempenho) (?:de |da |das |do )?(?:entrega|delivery)\b/ },
  { domain: 'production', re: /\b(?:fila|cozinha|producao|kds|preparo|setor)\b.*\b(?:atras\w*|demor\w*|tempo|quantos|gargalo|como esta)\b|\bgargalo\b|\btempo de preparo\b/ },
  { domain: 'finance', re: /\bfluxo de caixa\b|\bsituacao financeira\b|\bfinanceir\w*\b.*\b(?:resumo|como esta|panorama)\b/ },
  { domain: 'purchasing', re: /\b(?:fornecedor\w*|compras?)\b.*\b(?:sugest\w*|mais barato|lead time|comparar)\b|\bsugestao de compra\b/ },
];

const hasDataCue = (c: string) => /\b(?:quanto|quantos|quanta|quantas|qual|quais|quem|tem|tenho|temos|ha|esta|estao|foi|foram|ontem|hoje|semana|mes|agora|ultimo|ultimos|total|maior|menor|melhor|pior|mais|menos|acabando|atrasad\w*|vencid\w*|vencendo|baixo|critico)\b/.test(c);
const AREA_FILLERS = new Set(['sobre', 'o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'me', 'fale', 'fala', 'quero', 'saber', 'informacoes', 'informacao', 'info', 'ajuda', 'duvida', 'duvidas', 'no', 'na', 'em', 'um', 'uma', 'sistema', 'e', 'rm', 'restaurant', 'modulo', 'area', 'tela', 'parte', 'minha', 'meu', 'meus', 'minhas', 'ver', 'abrir']);
const areaOnly = (c: string, area: Area) => {
  const known = new Set(area.aliases.flatMap(alias => alias.split(' ')));
  const rest = wordsOf(c).filter(word => !AREA_FILLERS.has(word) && !known.has(word));
  return rest.length === 0 && wordsOf(c).length <= 6;
};

// The assistant keeps the clarifying questions it can ask in one place: which things can be registered, opened, configured…
export const OBJECT_OPTIONS: Record<string, string[]> = {
  cadastrar: ['Como cadastro um produto?', 'Como cadastro um cliente?', 'Como cadastro um fornecedor?', 'Como cadastro um funcionário?', 'Como cadastro uma categoria?'],
  configurar: ['Como configuro uma mesa?', 'Como configuro o delivery?', 'Como configuro uma impressora da cozinha?', 'Como configuro o certificado digital?'],
  emitir: ['Como emito uma nota fiscal?'], abrir: ['Como abrir o caixa?', 'Como abro uma comanda?'], fechar: ['Como faço o fechamento do caixa?'],
  criar: ['Como crio um cupom de desconto?', 'Como libero acesso para um funcionário?', 'Como cadastro um produto?'], lancar: ['Como lanço uma conta a pagar?', 'Como faço uma venda?'],
  registrar: ['Como registro uma reserva?', 'Como faço uma entrada de mercadoria?'], importar: ['Como concilio o extrato bancário?'],
};
const GENERIC_OPTIONS = ['Como cadastro um produto?', 'Como faço uma venda?', 'Como faço o fechamento do caixa?', 'Como faço uma entrada de mercadoria?'];
const VERB_FORM: Record<string, string> = { cadastrar: 'cadastro', configurar: 'configuro', emitir: 'emito', abrir: 'abro', fechar: 'fecho', criar: 'crio', lancar: 'lanço', registrar: 'registro' };
export const optionsFor = (verb: string) => OBJECT_OPTIONS[verb] ?? GENERIC_OPTIONS;
export const verbForm = (verb: string) => VERB_FORM[verb] ?? verb;

const guideKinds = new Set(['procedure', 'screen', 'field']);

// The guide matches aliases word by word ("reservar mesa"), so articles and possessives get in the way ("como reservar uma mesa?"). Both forms are tried and the surer answer wins.
const DETERMINERS = /\b(?:um|uma|uns|umas|o|a|os|as|meu|minha|meus|minhas|seu|sua|seus|suas|esse|essa|este|esta)\b/g;
const SURENESS = (guide: GuideResponse) => (!guide.matched || guide.kind === 'none' ? 0 : guide.kind === 'fallback' ? 1 : guide.confidence === 'high' ? 3 : 2);
const strength = (question: string, guide: GuideResponse) => SURENESS(guide) * 1000 + (scoreProcedures(question)[0]?.score ?? 0);
function guideFor(question: string, options: Parameters<typeof answerGuide>[1]): GuideResponse {
  const first = answerGuide(question, options);
  const plain = question.replace(DETERMINERS, ' ').replace(/\s+/g, ' ').trim();
  if (plain === question) return first;
  const second = answerGuide(plain, options);
  return strength(plain, second) > strength(question, first) ? second : first;
}

// The words of a request that name WHAT the user wants to handle ("cadastro uma transportadora" → transportadora); verbs and filler are dropped.
const NOT_OBJECT = new Set(['como', 'onde', 'qual', 'quais', 'faco', 'fazer', 'posso', 'possivel', 'consigo', 'quero', 'queria', 'preciso', 'gostaria', 'passo', 'sistema', 'tela', 'menu', 'eu', 'voce', 'vc', 'favor', 'pode', 'novo', 'nova', 'outro', 'outra', 'mais', 'rm', 'restaurant', 'ajuda', 'ensina', 'ensinar', 'ensine', 'aprender']);
const objectWords = (c: string) => stems(c).filter(word => !NOT_OBJECT.has(word) && !ACTION_STEMS.some(([re]) => re.test(word)));
const relatedOf = (c: string, wanted: string[]) => scoreProcedures(c).filter(item => wanted.some(word => knows(lessonWords(item.procedure.id), word))).slice(0, 3).map(item => ({ id: item.procedure.id, title: item.procedure.title }));

// A lesson that does not talk about what was asked is not an answer, even when it scored: a screen of the system that carries those words wins, and when none does a
// weak match is not taught — the assistant says it is not sure instead of teaching something else with confidence. Without a lesson, a screen named in the message still wins.
function vet(guide: GuideResponse | null, c: string): Decision | null {
  const lesson = guide?.matched && guide.kind === 'procedure' && guide.topic ? guide : null;
  const known = lesson ? lessonWords(lesson.topic!.id) : null;
  const hits = findScreens(c).filter(hit => !known || !hit.words.every(word => knows(known, word)));
  if (hits.length > 0) return { type: 'screenTopic', hits };
  if (!lesson || !known) return null;
  // "fluxo de caixa" is not "abrir e fechar o caixa": an area term the lesson does not carry introduces the area instead.
  const phrase = areaPhrases(c).find(item => !stems(item.alias).every(word => knows(known, word)));
  if (phrase) return { type: 'area', area: phrase.area };
  if (lesson.confidence === 'high') return null;
  const wanted = objectWords(c);
  return wanted.length > 0 && !wanted.some(word => knows(known, word)) ? { type: 'unsure', related: relatedOf(c, wanted) } : null;
}
const screenTopic = (c: string): Decision | null => { const hits = findScreens(c); return hits.length > 0 ? { type: 'screenTopic', hits } : null; };

// "gero venda" → "como gerar venda": the verb of a first-person question, when the guide knows its infinitive ("gero" → "gerar").
function infinitiveForm(stripped: string, action: { verb: string; object: string } | null): string | null {
  if (action) return `como ${action.verb} ${action.object}`;
  const [first = '', ...rest] = stripped.split(' ');
  if (first.length < 4 || !first.endsWith('o') || rest.length === 0) return null;
  const verb = ['ar', 'er', 'ir'].map(end => first.slice(0, -1) + end).find(candidate => VOCABULARY.words.has(candidate));
  return verb ? `como ${verb} ${rest.join(' ')}` : null;
}

// An area word that belongs to two areas ("mercadoria") is asked about instead of guessed.
function areaChoice(areas: { area: Area; score: number }[]): Decision {
  const tied = areas.filter(item => item.score === areas[0].score).map(item => item.area);
  if (tied.length > 1 && tied.length <= 3) return { type: 'ambiguous', text: `Esse assunto aparece em mais de uma área: ${tied.map(area => area.name).join(' e ')}. Qual delas você quer ver?`, options: tied.map(areaQuestion) };
  return { type: 'area', area: areas[0].area };
}

export type ClassifyInput = { canon: string; raw: string; context: AssistantContext; page?: string; role: UserRole };

export function classify({ canon: c, context, page, role }: ClassifyInput): Decision {
  if (!c) return { type: 'unknown' };
  const words = wordsOf(c);
  const last = context.last;
  const lessonId = last?.ref && PROCEDURES.some(procedure => procedure.id === last.ref) ? last.ref : null;

  // 1. A clarifying question is open ("cadastrar o quê?"): a short answer completes the original request.
  if (context.awaiting && words.length <= 5 && !HOWTO.test(c) && detectIntents(c)[0] === 'UNKNOWN') {
    const guide = guideFor(`como ${context.awaiting.verb} ${c}`, { page, role });
    if (guide.matched && guideKinds.has(guide.kind)) return vet(guide, c) ?? { type: 'training', guide, resolved: true };
    const screens = screenTopic(c); if (screens) return screens;
  }

  // 2. Elliptical follow-ups that only make sense after a previous answer.
  if (RECALL.test(c)) return { type: 'recall' };
  if (last || context.awaiting) {
    if (DETAIL.test(c)) return { type: 'followup', kind: 'detail' };
    if (REPEAT.test(c)) return { type: 'followup', kind: 'repeat' };
    if (periodOnly(c)) return { type: 'followup', kind: 'period', periods: detectPeriods(c) };
    if (lessonId) {
      const step = stepOf(c); if (step !== null) return { type: 'followup', kind: 'step', step };
      if (words.length <= 6) { const section = SECTION.find(item => item.re.test(c)); if (section) return { type: 'followup', kind: 'section', section: section.section }; }
    }
  } else if (periodOnly(c)) return { type: 'followup', kind: 'period', periods: detectPeriods(c) };
  else if (DETAIL.test(c) || REPEAT.test(c)) return { type: 'followup', kind: REPEAT.test(c) ? 'repeat' : 'detail' };

  // 3. "What is …?", "explain this screen", "which modules exist?"
  if (SCREEN_ASK.test(c)) {
    if (page) return { type: 'screen', guide: answerGuide(c, { page, role }) };
    return { type: 'ambiguous', text: 'Para explicar uma tela eu preciso saber qual é. Abra a tela e use o botão de ajuda (?) no topo, ou me diga o assunto — por exemplo, escolha uma das áreas abaixo.', options: AREAS.slice(0, 4).map(areaQuestion) };
  }
  if (OVERVIEW.test(c)) return { type: 'overview' };
  // "Me fale sobre estoque e compras": an area is introduced (a one- or two-word glossary term, like "cmv" or "pdv", gets its definition instead).
  const about = c.match(ABOUT);
  if (about && !hasDataCue(about[1])) {
    const target = about[1].trim();
    const concept = wordsOf(target).length <= 2 ? findConcept(target) : null;
    if (concept) return { type: 'concept', concept };
    const areas = matchAreas(target);
    if (areas.length > 0) return areaChoice(areas);
  }
  if (CONCEPT_CUE.test(c)) {
    const concept = findConcept(c);
    if (concept) return { type: 'concept', concept };
    const guide = answerGuide(c, { page, role });
    if (guide.matched && guide.kind === 'field') return { type: 'field', guide };
    const areas = matchAreas(c);
    if (areas.length > 0) return areaChoice(areas);
    return screenTopic(c) ?? { type: 'unknownConcept' };
  }
  if (TRAIL.test(c) && !scoreProcedures(c).some(item => item.direct)) return { type: 'trail' };

  // 4. Opening a screen ("abrir o PDV", "onde fica o estoque").
  const nav = c.match(NAV);
  if (nav) {
    const target = (nav[1] ?? nav[2] ?? '').trim();
    if (target) {
      const ranked = scoreProcedures(target); const guide = ranked[0]?.direct || (ranked[0]?.score ?? 0) >= 5 ? guideFor(`como ${target}`, { page, role }) : null;
      const area = matchAreas(target)[0]?.area ?? null;
      if ((guide?.matched && guideKinds.has(guide.kind)) || area) {
        // With an area already matched, only a screen named in the message can override it (a weak lesson would not).
        const vetted = vet(area ? null : guide, target);
        if (vetted) return vetted;
        return { type: 'navigate', guide: guide?.matched && guideKinds.has(guide.kind) ? guide : null, area };
      }
      const screens = screenTopic(target); if (screens) return screens;
    }
  }

  // 5. Ambiguous words ("mercadoria" may be a product to sell or a stock item) are asked about, never guessed.
  if (/\bcadastr\w*\b/.test(c) && /\bmercadorias?\b/.test(c) && !/\bentrada\b/.test(c)) return { type: 'ambiguous', text: '“Mercadoria” pode ser o produto que você vende (o cardápio), o ingrediente/insumo que fica no estoque ou a entrada de uma compra. Qual deles você quer?', options: ['Como cadastro um produto?', 'Como cadastro um ingrediente (insumo de estoque)?', 'Como faço uma entrada de mercadoria?'] };

  // 6. How do I …? Taught by the guide, built from the real screens. A low-confidence match never beats a data question.
  const dataIntents = detectIntents(c);
  const howto = HOWTO.test(c) && !STATE_COMO.test(c);
  if (howto) {
    // "Como cadastro?" / "como faço?": the object is missing, so the assistant asks instead of guessing a lesson.
    const stripped = c.replace(/^(?:como|onde)\s+(?:eu\s+)?(?:posso\s+|devo\s+|consigo\s+|faco\s+(?:para\s+)?)?/, '').trim();
    const bare = actionOf(stripped);
    if (!stripped && /^(?:como|onde)\s+(?:eu\s+)?faco$/.test(c)) return { type: 'clarify', verb: 'fazer' };
    if (bare && !bare.object) return { type: 'clarify', verb: bare.verb };
    // The lessons are written with infinitives ("lançar contas a pagar"); people ask in the first person ("como lanço uma conta a pagar?"): same question, same lesson.
    const guide = guideFor(infinitiveForm(stripped, bare) ?? c, { page, role });
    if (guide.matched && guideKinds.has(guide.kind)) return vet(guide, c) ?? { type: 'training', guide };
    if (dataIntents[0] === 'UNKNOWN') {
      const screens = screenTopic(c); if (screens) return screens;
      if (guide.matched && guide.kind === 'fallback') return { type: 'training', guide };
    }
  }

  // 7. "Quero cadastrar um produto": the assistant does not change anything itself; it guides the user to do it.
  const action = actionOf(c);
  if (action && !howto) {
    if (!action.object) return { type: 'clarify', verb: action.verb };
    const guide = guideFor(`como ${action.verb} ${action.object}`, { page, role });
    const matched = guide.matched && guideKinds.has(guide.kind) ? guide : null;
    const vetted = vet(matched, action.object);
    if (vetted) return vetted;
    const area = matchAreas(action.object)[0]?.area ?? null;
    if (matched || area || dataIntents[0] === 'UNKNOWN') return { type: 'action', verb: action.verb, guide: matched, area };
  }

  // 8. Questions about the restaurant's own numbers. A bare noun ("estoque") is not a question yet: the area is introduced instead. "Como faço uma venda?"
  // is a lesson, never the sales summary: with a how-to phrasing only advice and "how do I see…" questions go on to the data.
  const viewing = /\b(?:ver|visualizar|consultar|acompanhar|saber|conferir|checar|enxergar|encontrar|achar)\b/.test(c);
  if (dataIntents[0] !== 'UNKNOWN' && (!howto || dataIntents[0] === 'DIAGNOSIS' || viewing)) {
    const areas = matchAreas(c);
    if (dataIntents[0] === 'RESTOCK' && !hasDataCue(c) && areas.length > 0 && areaOnly(c, areas[0].area)) return areaChoice(areas);
    return { type: 'data', intents: dataIntents };
  }
  for (const lookup of LOOKUPS) if (lookup.re.test(c)) return { type: 'lookup', what: lookup.what, hrefs: lookup.hrefs };
  for (const item of SPECIALISTS) if (item.re.test(c)) return { type: 'specialist', domain: item.domain };

  // 9. "O sistema emite nota fiscal?", "tem como controlar estoque?"
  if (AVAILABILITY.test(c)) {
    const guide = guideFor(`como ${c}`, { page, role });
    const matched = guide.matched && guideKinds.has(guide.kind) ? guide : null;
    const vetted = vet(matched, c);
    if (vetted) return vetted;
    const area = matchAreas(c)[0]?.area ?? null;
    if (matched || area) return { type: 'availability', guide: matched, area };
    const screens = screenTopic(c); if (screens) return screens;
  }

  // 10. A bare topic ("nota fiscal", "financeiro") is introduced and the lesson is offered.
  if (words.length <= 6) {
    const areas = matchAreas(c);
    const headline = headlineArea(words.filter(word => !AREA_FILLERS.has(word)).join(' '));
    if (headline) return { type: 'area', area: headline };
    const guide = guideFor(c, { page, role });
    if (guide.matched && guide.kind === 'procedure' && guide.confidence === 'high') return { type: 'topic', guide };
    if (areas.length > 0 && areaOnly(c, areas[0].area)) return areaChoice(areas);
    const concept = findConcept(c);
    if (concept && words.length <= 3) return { type: 'concept', concept };
  }
  // A screen of the system named in the message ("transportadoras", "naturezas de operação") is shown even when no lesson exists for it.
  if (words.length <= 8) { const screens = screenTopic(c); if (screens) return screens; }
  return { type: 'unknown' };
}

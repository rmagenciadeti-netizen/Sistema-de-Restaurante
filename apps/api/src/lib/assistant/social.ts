import { pick } from './text';

// Social conversation of the RM Assistente: greetings, "tudo bem?", thanks, goodbyes, who am I talking to, jokes… It never touches business data: a message that is
// only social is answered here, whatever the restaurant has (or has not) sold.
export type PartOfDay = 'morning' | 'afternoon' | 'night';
export type SocialAct =
  | 'GREETING' | 'WELLBEING_ASK' | 'WELLBEING_TELL' | 'MOOD_DOWN' | 'THANKS' | 'GOODBYE' | 'APOLOGY' | 'IDENTITY' | 'CAPABILITIES'
  | 'COMPLIMENT' | 'COMPLAINT' | 'AFFIRM' | 'NEGATE' | 'ACK' | 'LAUGH' | 'DATETIME' | 'JOKE' | 'TOPIC_SWITCH';
export type SocialParse = { acts: SocialAct[]; rest: string; part: PartOfDay | null; pure: boolean };

type Rule = { act: SocialAct; re: RegExp; part?: PartOfDay };
// Social phrases that may open a message ("bom dia, tudo bem? quanto vendi hoje?" → greeting + well-being + the real question).
const LEADING: Rule[] = [
  { act: 'GREETING', re: /^bom ?dia+\b/, part: 'morning' },
  { act: 'GREETING', re: /^boa ?tarde+\b/, part: 'afternoon' },
  { act: 'GREETING', re: /^boa ?(?:noite+|madrugada)\b/, part: 'night' },
  { act: 'GREETING', re: /^(?:ola+|o+i+e*|oie+|opa+|salve|e ai|eai|eae|fala ai|hey|hello|hi|alo|ei)\b/ },
  { act: 'WELLBEING_ASK', re: /^(?:(?:ta |esta )?tudo (?:bem|bom|certo|joia|tranquilo|ok|em paz|beleza)|como (?:voce )?(?:esta|vai|anda|ta|estao)(?= (?:voce|hoje|ai|por ai)\b|$)(?: voce| hoje| ai| por ai)*|como voce (?:tem passado|tem estado)|e voce|e com voce|e contigo)\b(?: com voce| por ai| ai)?/ },
  { act: 'WELLBEING_TELL', re: /^(?:(?:eu )?(?:estou|to|tou|ando|tamo|estamos)|por aqui|vou indo)\s+(?:muito |super |bem |meio |um pouco |ate )?(?:bem|bom|otimo|otima|feliz|animado|animada|tranquilo|tranquila|joia|certo|de boa|em paz|ok)\b(?: por aqui| aqui| tambem)*/ },
  { act: 'MOOD_DOWN', re: /^(?:(?:eu )?(?:estou|to|tou|ando|tamo|estamos)|vou indo)\s+(?:muito |super |meio |um pouco |bem )?(?:cansado|cansada|estressado|estressada|preocupado|preocupada|ocupado|ocupada|sobrecarregado|sobrecarregada|mal|triste|desanimado|desanimada|ansioso|ansiosa|atarefado|atarefada)\b/ },
  { act: 'THANKS', re: /^(?:(?:muito|super|mto|imensamente|sinceramente) )?(?:obrigad[oa]s?|obrigadissim[oa]|obrigadao|valeu|agradeco|agradecido|agradecida|grato|grata|thanks|thank you|tmj)\b/ },
  { act: 'GOODBYE', re: /^(?:tchau|xau|ate (?:logo|mais|amanha|breve|a proxima|depois|ja|a volta|segunda|sexta|sabado|domingo|a noite)|falou|fui|bye|adeus|vou nessa|vou indo|ja vou|bom descanso|boa semana|bom fim de semana|bom trabalho|tenha (?:um )?(?:otimo|bom|excelente) (?:dia|trabalho|fim de semana|semana)|era so isso|e so isso|so isso)\b/ },
  { act: 'APOLOGY', re: /^(?:desculpa|desculpe|desculpas|perdao|me perdoe|foi mal|sinto muito|sorry|ops)\b/ },
  // "Mudando de assunto, como cadastro um produto?": the old topic is dropped and the new request is read on its own.
  { act: 'TOPIC_SWITCH', re: /^(?:mudando de assunto|mudando de pergunta|trocando de assunto|mudar de assunto|vamos mudar de assunto|outro assunto|novo assunto|outra coisa|outra pergunta|outra duvida|uma outra duvida|uma outra pergunta|mais uma pergunta|mais uma duvida|agora outra pergunta)\b/ },
];
// What may follow a "thank you" without being a new request ("obrigado pela ajuda", "valeu mesmo").
const THANKS_TAIL = /^(?:(?:de novo|mesmo|demais|viu|ai|gente|pessoal|amigo|amiga) )*(?:(?:pel[ao]s?|por) (?:tudo|isso|ajuda|ajudar|me ajudar|atencao|informacao|informacoes|dica|dicas|explicacao|resposta|respostas|paciencia|orientacao|suporte)(?: de hoje| hoje| agora)?)?/;
const CONNECTORS = /^(?:(?:e|mas|entao|ai|ne|viu|gente|pessoal|galera|amigo|amiga|rm assistente|assistente|rm|robo) )+/;
const TRAILING = /(?: (?:por favor|obrigado|obrigada|valeu|ne|viu|ta|ok|gente|pessoal|amigo|amiga))+$/;

type Whole = { act: SocialAct; re: RegExp };
// Messages that are social as a whole (nothing else is asked).
const WHOLE: Whole[] = [
  { act: 'IDENTITY', re: /^(?:quem (?:e|foi) voce|quem (?:e|eh) o rm assistente|qual (?:e )?(?:o )?seu nome|como (?:voce )?(?:se chama|te chamo|posso te chamar)|voce (?:e|eh) (?:um |uma )?(?:robo|bot|humano|humana|pessoa|ia|inteligencia artificial|gente|real|de verdade|maquina|programa|assistente virtual|chatbot|chat gpt|chatgpt)(?: ou (?:um |uma )?\w+)?|(?:e|eh) (?:um |uma )?(?:robo|humano|humana|pessoa)|o que (?:e|eh) voce|o que voce e|se apresente|apresente se|fale sobre voce|me fale de voce|fala de voce|sobre voce|voce e quem)$/ },
  { act: 'CAPABILITIES', re: /^(?:o que voce (?:faz|sabe|pode|consegue)(?: fazer| me dizer| responder)?|(?:como|em que|no que) (?:voce )?(?:pode|poderia|consegue|vai) (?:me )?ajudar|o que (?:eu )?(?:posso|da para|consigo) (?:te |lhe )?(?:perguntar|pedir|fazer|falar)|me ajuda|me ajude|ajuda|ajudar|socorro|(?:preciso|precisando) de (?:uma )?ajuda|pode me ajudar|voce pode me ajudar|help|menu|opcoes|funcoes|recursos|para que serve voce|como (?:eu )?(?:te |voce )?(?:uso|usar)|como usar (?:voce|o assistente|o rm assistente)|como funciona|como voce funciona|como funciona o assistente|tenho (?:uma|umas) (?:duvida|duvidas|pergunta|perguntas)|tenho uma duvida|posso (?:te )?perguntar(?: uma coisa)?|posso fazer uma pergunta|queria saber uma coisa|quero tirar uma duvida|duvida|duvidas)(?: com o sistema| com o rm| no sistema| com o rm restaurant)?$/ },
  { act: 'COMPLIMENT', re: /^(?:voce (?:e|esta|ta) (?:muito |super |bem |bastante )?(?:bom|boa|legal|otimo|otima|incrivel|demais|esperto|esperta|inteligente|util|fera|top|show|massa|simpatico|simpatica|atencioso|atenciosa)|(?:muito |super |bem )?(?:bom|boa|legal|otimo|otima|excelente|incrivel|top|show|massa|maravilhoso|maravilhosa|bacana|joia|perfeito|perfeita)|adorei|gostei|amei|curti|parabens|ajudou(?: muito| bastante)?|foi util|mandou bem|arrasou|gostei muito|muito bom|que legal|que bom|que otimo|que maravilha)(?: (?:demais|mesmo|muito|viu|gente))?$/ },
  { act: 'COMPLAINT', re: /^(?:nao (?:era|e|foi) (?:isso|essa|esse|o que (?:eu )?(?:perguntei|pedi|quero|queria))|voce nao (?:entendeu|entende|ajudou|ajuda|respondeu|acertou)|nao (?:entendeu|ajudou|ajuda|respondeu|funciona|serve)|(?:esta|ta) errado|errado|errou|isso (?:nao|esta errado|ta errado)|resposta errada|que (?:resposta )?(?:ruim|horrivel|inutil)|inutil|burro|burra|pessimo|pessima|horrivel|nao entendi nada|sem sentido|nao tem nada a ver)$/ },
  { act: 'DATETIME', re: /^(?:que (?:dia|data) (?:e|eh|foi|esta|estamos)(?: hoje)?|que dia (?:da semana )?(?:e )?hoje|que horas (?:sao|e|esta|estao)(?: agora)?|que hora (?:e|sao)(?: agora)?|qual (?:e )?(?:a )?(?:data|hora|dia)(?: de hoje| de agora| atual)?|data de hoje|hora agora|dia de hoje|em que dia estamos|hoje e que dia|horas|data de agora)$/ },
  { act: 'JOKE', re: /^(?:(?:me )?(?:conta|conte|fala|fale|manda|mande|faz|faca) (?:uma |outra )?(?:piada|brincadeira)(?: de restaurante)?|uma piada|piada|outra piada|me faca rir|algo engracado|conta outra)$/ },
  { act: 'NEGATE', re: /^(?:nao|nn|negativo|agora nao|depois|nao precisa|nao quero|melhor nao|deixa(?: pra la| para la| quieto| isso)?|esquece(?: isso)?|esqueca|por enquanto nao|ainda nao|nada|nao obrigado|nao obrigada|nao valeu|nao e necessario|nao foi nada|nao agora|nao precisa nao|nao nao)(?: (?:obrigado|obrigada|valeu|agora|mesmo|por enquanto|por favor|so isso|isso mesmo))*$/ },
  { act: 'ACK', re: /^(?:entendi|entendido|compreendi|tendi|ah|ahh|aha|ata|ahn|hum+|hm+|sei|uai|ne|interessante|ah entendi|ah sim|ah ta|ta bem|certinho|tranquilo|suave|blz|de boa)$/ },
];
// "sim", "claro, pode mostrar", "sim, quero o passo a passo": short messages made only of agreeing words, at least one of them a real "yes".
const YES_WORDS = new Set(['sim', 'ss', 'isso', 'claro', 'certo', 'ok', 'okay', 'pode', 'quero', 'bora', 'vamos', 'manda', 'mostra', 'mostre', 'mostrar', 'aham', 'uhum', 'positivo', 'exato', 'exatamente', 'combinado', 'fechado', 'perfeito', 'beleza', 'show', 'top', 'massa', 'favor', 'por', 'com', 'certeza', 'vai', 'la', 'ser', 'mesmo', 'ver', 'saber', 'continuar', 'mandar', 'falar', 'que', 'tudo', 'bem', 'esta', 'bom', 'ta', 'entendi', 'o', 'a', 'passo', 'tambem', 'gostaria', 'adoraria', 'quiser', 'sim', 'ai', 'entao', 'de', 'detalhes']);
const YES_STRONG = new Set(['sim', 'ss', 'claro', 'quero', 'pode', 'bora', 'vamos', 'aham', 'uhum', 'positivo', 'exato', 'exatamente', 'combinado', 'fechado', 'ok', 'okay', 'certo', 'beleza', 'perfeito', 'show', 'top', 'massa', 'isso', 'manda', 'mostra', 'mostre', 'mostrar', 'gostaria', 'adoraria']);
export function isAffirmation(canon: string): boolean {
  const words = canon.split(' ').filter(Boolean);
  return words.length > 0 && words.length <= 7 && words.every(word => YES_WORDS.has(word)) && words.some(word => YES_STRONG.has(word));
}

const LAUGH = /^(?:k{2,}|(?:ha){2,}h?|(?:he){2,}h?|(?:rs){1,}|lol|kk+|hehe|haha+)$/;
// Emoji-only messages ("👍", "🙏", "😂") are reactions too.
const EMOJI: { act: SocialAct; re: RegExp }[] = [
  { act: 'THANKS', re: /^[\s🙏]+$/u }, { act: 'LAUGH', re: /^[\s😂🤣😆😅😁😄]+$/u }, { act: 'AFFIRM', re: /^[\s👍👌🤝✅✔️💪]+$/u },
  { act: 'GREETING', re: /^[\s👋🤚]+$/u }, { act: 'COMPLIMENT', re: /^[\s❤️💙💛💚😍🥰😊😀😃🙂😎👏🙌🎉]+$/u }, { act: 'MOOD_DOWN', re: /^[\s😢😭😞😔🙁☹️]+$/u },
];

export function parseSocial(canon: string, raw: string, options: { pending?: boolean } = {}): SocialParse {
  const acts: SocialAct[] = []; let part: PartOfDay | null = null; let rest = canon;
  if (!canon) {
    const reaction = EMOJI.find(item => item.re.test(raw.trim()));
    return { acts: reaction ? [reaction.act] : [], rest: '', part: null, pure: Boolean(reaction) };
  }
  const letters = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (LAUGH.test(letters) && letters.length >= 2 && !/\d/.test(raw)) return { acts: ['LAUGH'], rest: '', part: null, pure: true };
  // While the assistant waits for a "yes/no", a bare "tudo bem" / "beleza" is an agreement, not a question about its health.
  if (options.pending && /^(?:tudo bem|tudo certo|beleza|tranquilo|pode ser|esta bom|ta bom)$/.test(canon)) return { acts: ['AFFIRM'], rest: '', part: null, pure: true };
  for (let guard = 0; guard < 8 && rest; guard += 1) {
    const rule = LEADING.find(item => item.re.test(rest));
    if (!rule) break;
    acts.push(rule.act); if (rule.part) part = rule.part;
    rest = rest.replace(rule.re, '').trim();
    if (rule.act === 'THANKS') rest = rest.replace(THANKS_TAIL, '').trim();
    if (rest) rest = rest.replace(CONNECTORS, '').trim();
  }
  rest = rest.replace(TRAILING, '').trim();
  // "beleza?", "opa, blz?": with a question mark it is a "how are you", not an "ok".
  if (rest && !options.pending && /\?\s*$/.test(raw) && /^(?:beleza|blz|firmeza|joia|suave|de boa|tranquilo|tudo tranquilo)$/.test(rest)) { acts.push('WELLBEING_ASK'); rest = ''; }
  if (rest) {
    const whole = WHOLE.find(item => item.re.test(rest));
    if (whole) { acts.push(whole.act); rest = ''; }
    else if (isAffirmation(rest)) { acts.push('AFFIRM'); rest = ''; }
  }
  // "oi" followed by nothing useful ("oi tudo bem" handled above); anything left is a real request.
  return { acts, rest, part, pure: rest === '' && acts.length > 0 };
}

export type SocialEnv = {
  name: string | null; hour: number; greeted: boolean; counts: Readonly<Record<string, number>>; dataAllowed: boolean; roleLabel: string | null; pending: boolean;
  now: Date; timezone: string;
};
export type SocialReply = { text: string; suggestions: string[]; offer?: { kind: 'capabilities' } };

const partOfDay = (hour: number): PartOfDay => (hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'afternoon' : 'night');
const SALUTE: Record<PartOfDay, { word: string; emoji: string }> = { morning: { word: 'Bom dia', emoji: '☀️' }, afternoon: { word: 'Boa tarde', emoji: '🌤️' }, night: { word: 'Boa noite', emoji: '🌙' } };
const withName = (env: SocialEnv) => (env.name ? `, ${env.name}` : '');

export const CAPABILITY_CHIPS = (dataAllowed: boolean) => ['Como cadastro um produto?', 'Como faço uma venda?', ...(dataAllowed ? ['Quanto vendi hoje?', 'Como está meu negócio?'] : ['Por onde começo a usar o sistema?'])];

export function capabilitiesText(env: Pick<SocialEnv, 'dataAllowed' | 'roleLabel'>): string {
  const data = env.dataAllowed
    ? '📊 Consultar os números do restaurante — vendas, lucro, ticket médio, metas, despesas, estoque crítico, contas a pagar… (ex.: "Quanto vendi hoje?")'
    : `📊 Os números do restaurante (vendas, lucro, estoque…) ficam disponíveis para os perfis de gestão e financeiro${env.roleLabel ? ` — o seu perfil é ${env.roleLabel}` : ''}, mas sigo ajudando com todo o resto.`;
  return ['Posso te ajudar de três jeitos:', '📚 Ensinar a usar o sistema — cadastro de produtos, estoque e compras, caixa, PDV, mesas, delivery, clientes, relatórios e configurações (ex.: "Como cadastro um produto?")', data, '💬 Conversar e tirar dúvidas — o que é CMV, KDS, curva ABC…, ou te levar direto até a tela certa.', 'Por onde quer começar?'].join('\n');
}

const JOKES = [
  'Por que o tomate foi ao banco? Para tirar um extrato! 🍅',
  'Qual é o café mais perigoso do mundo? O ex-presso! ☕',
  'O que a batata disse para a batata frita? "Você ficou famosa, mas eu continuo sendo raiz!" 🥔',
];

function dateTimeText(env: SocialEnv): string {
  const date = new Intl.DateTimeFormat('pt-BR', { timeZone: env.timezone, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(env.now);
  const time = new Intl.DateTimeFormat('pt-BR', { timeZone: env.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(env.now);
  return `Hoje é ${date}, e agora são ${time} (horário do restaurante: ${env.timezone}). 🕒`;
}

// Builds the answer to a purely social message. The n-th repetition of the same kind of message gets the n-th wording, so the assistant never sounds like a loop.
export function socialReply(parse: SocialParse, env: SocialEnv): SocialReply {
  const has = (act: SocialAct) => parse.acts.includes(act);
  const n = (key: string) => env.counts[key] ?? 0;
  const parts: string[] = []; let suggestions: string[] = []; let offer: SocialReply['offer'];
  const chips = CAPABILITY_CHIPS(env.dataAllowed);

  const farewell = has('GOODBYE');
  if (farewell) {
    const bye = pick([`Até logo${withName(env)}! 👋 Foi um prazer ajudar. Quando precisar, é só chamar.`, `Tchau${withName(env)}! Bom trabalho e ótimas vendas! 🍽️`, 'Até mais! Estarei por aqui sempre que precisar. 😊'], n('GOODBYE'));
    return { text: has('THANKS') ? `Por nada! ${bye}` : bye, suggestions: [] };
  }

  if (has('GREETING')) {
    const salute = parse.part ? SALUTE[parse.part] : null;
    const base = salute ? `${salute.word}${withName(env)}! ${salute.emoji}` : `${pick(['Olá', 'Oi', 'Olá'], n('GREETING'))}${withName(env)}! 👋`;
    // The very first greeting also says what the assistant is for; later ones just keep the conversation going.
    parts.push(!parse.part && !env.greeted ? `${base} ${SALUTE[partOfDay(env.hour)].word}!` : base);
  }
  if (has('WELLBEING_ASK') && has('WELLBEING_TELL')) parts.push('Que bom que está tudo bem! Por aqui também está tudo ótimo. 😊');
  else if (has('WELLBEING_ASK')) parts.push(pick(['Tudo ótimo por aqui, obrigado por perguntar! 😊 E com você?', 'Por aqui está tudo certo, obrigado! E você, como está?', 'Tudo bem sim, obrigado por perguntar! E você?'], n('WELLBEING_ASK')));
  else if (has('WELLBEING_TELL')) parts.push(pick(['Que bom saber! 😊', 'Fico feliz em saber! 😊', 'Que ótimo! 🙌'], n('WELLBEING_TELL')));
  if (has('MOOD_DOWN')) parts.push('Imagino que o dia esteja puxado. 💪 Conte comigo para facilitar: posso consultar números e te ensinar a usar o sistema sem complicação.');
  if (has('APOLOGY')) parts.push(pick(['Imagina, sem problema nenhum! 😊', 'Tranquilo! Pode falar, estou aqui.'], n('APOLOGY')));
  if (has('THANKS')) parts.push(pick(['Por nada! 😊 Fico feliz em ajudar. Se surgir outra dúvida, é só chamar.', 'Disponha! Qualquer coisa, estou por aqui. 🙌', 'Imagina! Foi um prazer ajudar. Precisando, é só falar.', 'De nada! Se quiser seguir com outra coisa, estou à disposição.'], n('THANKS')));
  if (has('COMPLIMENT')) parts.push(pick(['Muito obrigado! 😊 Fico feliz que esteja sendo útil.', 'Que bom ouvir isso! 🙌 Obrigado pelo carinho.', 'Obrigado! 😊 Isso me motiva a continuar ajudando.'], n('COMPLIMENT')));
  if (has('TOPIC_SWITCH')) { parts.push('Claro, vamos mudar de assunto! 😊 Sobre o que você quer falar agora?'); suggestions = chips; }
  if (has('LAUGH')) parts.push(pick(['😄 Rs!', 'Haha! 😄', '😄'], n('LAUGH')));
  if (has('IDENTITY')) {
    parts.push(pick(['Eu sou o RM Assistente, o assistente virtual do RM Restaurant. 🤖 Não sou uma pessoa, mas estou aqui para conversar, te ensinar a usar o sistema passo a passo e consultar os números reais do seu restaurante — sem inventar nada.', 'Sou um assistente virtual, sim — o RM Assistente. 😊 Não tenho carne e osso, mas tenho paciência de sobra para ensinar o sistema e conferir os seus números reais, sem inventar nada.'], n('IDENTITY')));
    suggestions = chips;
  }
  if (has('CAPABILITIES')) { parts.push(capabilitiesText(env)); suggestions = chips; }
  if (has('COMPLAINT')) { parts.push(pick(['Poxa, sinto muito por não ter acertado. 😕 Me conta com mais detalhes o que você precisa — por exemplo "como cadastro um produto" ou "quanto vendi hoje" — que eu tento de novo.', 'Desculpe, eu não entendi direito o que você precisa. 😕 Pode me explicar de outro jeito? Se preferir, escolha uma das opções abaixo.'], n('COMPLAINT'))); suggestions = chips; }
  if (has('DATETIME')) parts.push(dateTimeText(env));
  if (has('JOKE')) parts.push(`${pick(JOKES, n('JOKE'))}\nSe quiser, voltamos ao trabalho: posso ajudar com o sistema ou com os números do restaurante.`);
  if (has('NEGATE')) parts.push(env.pending ? pick(['Sem problemas! Se mudar de ideia, é só pedir. 😊', 'Tudo bem! Fico por aqui caso precise.'], n('NEGATE')) : pick(['Tudo bem! Se precisar de algo, é só chamar. 😊', 'Sem problemas! Estou por aqui.'], n('NEGATE')));
  if (has('AFFIRM')) parts.push(pick(['Certo! 😊 Me diz o que você quer fazer e eu ajudo.', 'Combinado! Pode me dizer o que você precisa?'], n('AFFIRM')));
  if (has('ACK') && parts.length === 0) parts.push(pick(['Certo! Se precisar de mais alguma coisa, é só falar. 😉', 'Combinado! 😊', 'Perfeito! Estou por aqui.'], n('ACK')));

  // A greeting or a well-being exchange ends by offering help (and, the first time, by saying what the assistant is for).
  const opening = has('GREETING') || has('WELLBEING_ASK') || has('WELLBEING_TELL') || has('MOOD_DOWN') || has('APOLOGY');
  const answeredOther = has('IDENTITY') || has('CAPABILITIES') || has('COMPLAINT') || has('DATETIME') || has('JOKE') || has('NEGATE') || has('AFFIRM') || has('TOPIC_SWITCH');
  if (opening && !answeredOther) {
    if (!env.greeted && (has('GREETING') || has('WELLBEING_ASK'))) {
      parts.push('Eu sou o RM Assistente: posso conversar com você, te ensinar a usar o RM Restaurant passo a passo e consultar os números do seu restaurante. Como posso ajudar?');
      suggestions = chips; offer = { kind: 'capabilities' };
    } else parts.push(pick(['Em que posso ajudar?', 'Como posso te ajudar hoje?', 'Pode falar: o que você precisa?'], n('GREETING') + n('WELLBEING_ASK')));
    if (env.greeted && suggestions.length === 0 && n('GREETING') === 0) suggestions = chips.slice(0, 3);
  }
  return { text: parts.join(' ').replace(/\n /g, '\n'), suggestions, ...(offer ? { offer } : {}) };
}

export const isSocialOnly = (parse: SocialParse) => parse.pure;

// Short social opening put in front of a real answer ("Bom dia! Tudo ótimo por aqui, obrigado. 😊" + the answer to "quanto vendi hoje?").
export function socialPrefix(parse: SocialParse, env: SocialEnv): string {
  const has = (act: SocialAct) => parse.acts.includes(act);
  const bits: string[] = [];
  if (has('GREETING')) {
    const salute = parse.part ? SALUTE[parse.part] : null;
    bits.push(salute ? `${salute.word}${withName(env)}! ${salute.emoji}` : `${pick(['Olá', 'Oi'], env.counts.GREETING ?? 0)}${withName(env)}! 👋`);
  }
  if (has('WELLBEING_ASK')) bits.push('Tudo ótimo por aqui, obrigado por perguntar! 😊');
  if (has('THANKS')) bits.push('Por nada! 😊');
  if (has('TOPIC_SWITCH')) bits.push(pick(['Sem problemas, vamos a outro assunto! 😊', 'Claro, novo assunto! 😊'], env.counts.TOPIC_SWITCH ?? 0));
  return bits.join(' ');
}

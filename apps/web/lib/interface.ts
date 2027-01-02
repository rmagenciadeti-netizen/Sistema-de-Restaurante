// Central layer of the RM Interface Inteligente: every screen asks here for the commercial wording of a status,
// a plain-Portuguese explanation of a technical term, a friendly error and the contextual help of a task.
// The goal is that a merchant never reads a system code, a command line or a developer message on screen.

export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'neutral' | 'gold';

export type StatusMeta = { label: string; tone: Tone; icon: string; description: string };

export type StatusKind = 'order' | 'delivery' | 'print' | 'agent' | 'whatsapp' | 'connection' | 'payment' | 'charge' | 'module' | 'contract' | 'invoice';

const ORDER_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Aguardando atendimento', tone: 'amber', icon: '⏳', description: 'Pedido recebido e aguardando início do atendimento.' },
  ACCEPTED: { label: 'Pedido aceito', tone: 'blue', icon: '👍', description: 'O pedido foi aceito pelo estabelecimento.' },
  OPEN: { label: 'Aberto', tone: 'blue', icon: '🧾', description: 'Pedido registrado e aguardando início do preparo.' },
  PREPARING: { label: 'Em preparação', tone: 'amber', icon: '👨‍🍳', description: 'A cozinha está preparando o pedido.' },
  READY: { label: 'Pronto', tone: 'green', icon: '✅', description: 'Pedido pronto para retirada, entrega ou consumo.' },
  COMPLETED: { label: 'Concluído', tone: 'green', icon: '🏁', description: 'Pedido finalizado e pago.' },
  CANCELLED: { label: 'Cancelado', tone: 'red', icon: '✖️', description: 'Pedido cancelado; estoque e valores foram ajustados.' },
};

const DELIVERY_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Aguardando atendimento', tone: 'amber', icon: '⏳', description: 'Pedido pronto para ser atribuído a um entregador.' },
  ASSIGNED: { label: 'Entregador a caminho', tone: 'blue', icon: '🛵', description: 'Um entregador aceitou a corrida e vai buscar o pedido.' },
  PICKED_UP: { label: 'Pedido retirado', tone: 'blue', icon: '📦', description: 'O entregador coletou o pedido e está a caminho do cliente.' },
  ARRIVED: { label: 'Entregador no local', tone: 'blue', icon: '📍', description: 'O entregador chegou ao endereço de entrega.' },
  DELIVERED: { label: 'Entregue', tone: 'green', icon: '✅', description: 'Pedido entregue ao cliente.' },
  CANCELLED: { label: 'Cancelada', tone: 'red', icon: '✖️', description: 'Entrega cancelada.' },
  FAILED: { label: 'Não foi possível concluir', tone: 'red', icon: '⚠️', description: 'A entrega não foi concluída; confira com o entregador.' },
};

const PRINT_STATUS: Record<string, StatusMeta> = {
  PENDING: { label: 'Na fila para imprimir', tone: 'amber', icon: '🖨️', description: 'Aguardando a impressora ou o agente de impressão.' },
  PRINTING: { label: 'Imprimindo', tone: 'blue', icon: '🖨️', description: 'Enviado para a impressora.' },
  PRINTED: { label: 'Impresso', tone: 'green', icon: '✅', description: 'Impressão confirmada.' },
  FAILED: { label: 'Não foi possível concluir', tone: 'red', icon: '⚠️', description: 'A impressora não confirmou a impressão; verifique papel, energia e conexão.' },
  CANCELLED: { label: 'Cancelado', tone: 'neutral', icon: '✖️', description: 'Impressão cancelada.' },
};

const AGENT_STATUS: Record<string, StatusMeta> = {
  ONLINE: { label: 'Agente conectado', tone: 'green', icon: '🟢', description: 'O agente de impressão está falando com o sistema agora.' },
  OFFLINE: { label: 'Agente sem contato', tone: 'red', icon: '🔴', description: 'O computador do agente está desligado, sem internet ou com a chave incorreta.' },
  NEVER_SEEN: { label: 'Aguardando primeiro contato', tone: 'amber', icon: '🟡', description: 'O agente foi criado, mas ainda não se conectou.' },
  ACTIVE: { label: 'Ativo', tone: 'green', icon: '🟢', description: 'Disponível para uso.' },
  INACTIVE: { label: 'Desativado', tone: 'neutral', icon: '⚪', description: 'Desativado; não recebe novas tarefas.' },
};

const WHATSAPP_STATUS: Record<string, StatusMeta> = {
  CONNECTED: { label: 'WhatsApp conectado', tone: 'green', icon: '🟢', description: 'O número está conectado e enviando mensagens.' },
  QR_READY: { label: 'Aguardando leitura do QR Code', tone: 'amber', icon: '📷', description: 'Abra o WhatsApp do celular, em Aparelhos conectados, e leia o código.' },
  CONNECTING: { label: 'Conectando', tone: 'blue', icon: '🔄', description: 'Aguardando a confirmação do WhatsApp.' },
  DISCONNECTED: { label: 'Desconectado', tone: 'red', icon: '🔴', description: 'O celular saiu da internet ou o WhatsApp encerrou a sessão. Gere um novo QR Code.' },
  LOGGED_OUT: { label: 'Sessão encerrada', tone: 'red', icon: '🔴', description: 'O WhatsApp desconectou este aparelho. Leia um novo QR Code.' },
  ERROR: { label: 'Erro na conexão', tone: 'red', icon: '⚠️', description: 'Não foi possível conectar. Tente gerar um novo QR Code.' },
};

const CONNECTION_STATUS: Record<string, StatusMeta> = {
  CONNECTED: { label: 'Conectado', tone: 'green', icon: '🟢', description: 'A integração está funcionando.' },
  CONFIGURED_UNVERIFIED: { label: 'Configurado, falta testar', tone: 'amber', icon: '🟡', description: 'Os dados foram salvos; use "Testar conexão" para confirmar.' },
  NOT_CONFIGURED: { label: 'Não configurado', tone: 'neutral', icon: '⚪', description: 'Ainda não há dados desta integração.' },
  VERIFIED: { label: 'Validado', tone: 'green', icon: '🟢', description: 'Testado com sucesso.' },
  FAILED: { label: 'Não foi possível concluir', tone: 'red', icon: '⚠️', description: 'O teste não passou; confira os dados e tente novamente.' },
  PENDING: { label: 'Pendente', tone: 'amber', icon: '⏳', description: 'Aguardando conclusão.' },
  ACTIVE: { label: 'Ativo', tone: 'green', icon: '🟢', description: 'Em funcionamento.' },
  INACTIVE: { label: 'Inativo', tone: 'neutral', icon: '⚪', description: 'Fora de funcionamento.' },
};

const PAYMENT_STATUS: Record<string, StatusMeta> = {
  PAID: { label: 'Pago', tone: 'green', icon: '✅', description: 'Valor recebido.' },
  PENDING: { label: 'Aguardando pagamento', tone: 'amber', icon: '⏳', description: 'O pagamento ainda não foi confirmado.' },
  FAILED: { label: 'Não foi possível concluir', tone: 'red', icon: '⚠️', description: 'O pagamento foi recusado ou falhou.' },
  CANCELLED: { label: 'Cancelado', tone: 'neutral', icon: '✖️', description: 'Pagamento cancelado.' },
  REFUNDED: { label: 'Estornado', tone: 'blue', icon: '↩️', description: 'Valor devolvido ao cliente.' },
  OPEN: { label: 'Em aberto', tone: 'amber', icon: '⏳', description: 'Aguardando pagamento.' },
};

const MODULE_STATUS: Record<string, StatusMeta> = {
  ACTIVE: { label: 'Contratado', tone: 'green', icon: '✅', description: 'Módulo liberado para uso.' },
  SUSPENDED: { label: 'Suspenso', tone: 'red', icon: '⏸️', description: 'Acesso bloqueado por suspensão do módulo.' },
  TRIAL: { label: 'Em teste', tone: 'amber', icon: '🧪', description: 'Período de teste do módulo.' },
  CANCELLED: { label: 'Cancelado', tone: 'neutral', icon: '✖️', description: 'Módulo cancelado.' },
  EXPIRED: { label: 'Vencido', tone: 'red', icon: '⏰', description: 'Período contratado encerrado.' },
};

const CONTRACT_STATUS: Record<string, StatusMeta> = {
  DRAFT: { label: 'Rascunho', tone: 'neutral', icon: '📝', description: 'Contrato ainda não enviado.' },
  ACTIVE: { label: 'Vigente', tone: 'green', icon: '✅', description: 'Contrato em vigor.' },
  SUSPENDED: { label: 'Suspenso', tone: 'amber', icon: '⏸️', description: 'Cobrança e acesso pausados.' },
  CANCELLED: { label: 'Cancelado', tone: 'red', icon: '✖️', description: 'Contrato encerrado.' },
  EXPIRED: { label: 'Vencido', tone: 'neutral', icon: '⏰', description: 'Contrato encerrado pelo prazo.' },
};

const INVOICE_STATUS: Record<string, StatusMeta> = {
  OPEN: { label: 'Em aberto', tone: 'amber', icon: '⏳', description: 'Aguardando pagamento.' },
  PAID: { label: 'Paga', tone: 'green', icon: '✅', description: 'Mensalidade paga.' },
  OVERDUE: { label: 'Vencida', tone: 'red', icon: '⏰', description: 'Pagamento em atraso.' },
  CANCELLED: { label: 'Cancelada', tone: 'neutral', icon: '✖️', description: 'Cobrança cancelada.' },
  PARTIAL: { label: 'Parcialmente paga', tone: 'blue', icon: '➗', description: 'Parte do valor foi paga.' },
};

const REGISTRY: Record<StatusKind, Record<string, StatusMeta>> = {
  order: ORDER_STATUS,
  delivery: DELIVERY_STATUS,
  print: PRINT_STATUS,
  agent: AGENT_STATUS,
  whatsapp: WHATSAPP_STATUS,
  connection: CONNECTION_STATUS,
  payment: PAYMENT_STATUS,
  charge: PAYMENT_STATUS,
  module: MODULE_STATUS,
  contract: CONTRACT_STATUS,
  invoice: INVOICE_STATUS,
};

function humanizeCode(code: string): string {
  const words = code.replace(/[_-]+/g, ' ').toLowerCase().trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Sem informação';
}

export function statusMeta(code: string | null | undefined, kind: StatusKind = 'order'): StatusMeta {
  if (!code) return { label: 'Sem informação', tone: 'neutral', icon: '⚪', description: 'Ainda não há registro para este item.' };
  const found = REGISTRY[kind]?.[code] ?? ORDER_STATUS[code] ?? DELIVERY_STATUS[code] ?? PAYMENT_STATUS[code] ?? CONNECTION_STATUS[code];
  if (found) return found;
  return { label: humanizeCode(code), tone: 'neutral', icon: '⚪', description: 'Situação registrada no sistema.' };
}

// Technical terms that used to appear on screen, with the commercial wording and a one-line explanation.
export type TechnicalTerm = { term: string; label: string; explanation: string };

export const TECHNICAL_TERMS: TechnicalTerm[] = [
  { term: 'token', label: 'chave de acesso', explanation: 'Código secreto que autoriza o computador do restaurante a usar o sistema. Guarde-o como uma senha.' },
  { term: 'webhook', label: 'atualização automática', explanation: 'Aviso automático enviado por um parceiro quando algo muda (por exemplo, um pedido novo ou um pagamento).' },
  { term: 'endpoint', label: 'endereço do serviço', explanation: 'Endereço na internet para onde o sistema envia ou recebe informações.' },
  { term: 'api', label: 'conexão com o sistema', explanation: 'Canal usado pelos programas para trocar informações com o RM Restaurant.' },
  { term: 'json', label: 'dados estruturados', explanation: 'Formato técnico de troca de dados; não precisa ser lido pelo comerciante.' },
  { term: 'cron', label: 'agendamento automático', explanation: 'Tarefa que o sistema executa sozinho em horários definidos.' },
  { term: 'polling', label: 'consulta periódica', explanation: 'O sistema pergunta ao parceiro, em intervalos, se há novidades.' },
  { term: 'sse', label: 'tempo real', explanation: 'Canal que mantém a tela atualizada sem precisar recarregar a página.' },
  { term: 'esc/pos', label: 'impressão térmica', explanation: 'Padrão usado pelas impressoras de cupom.' },
  { term: 'qr code', label: 'código para leitura', explanation: 'Quadrado que o celular lê pela câmera para conectar ou pagar.' },
  { term: 'smtp', label: 'servidor de e-mail', explanation: 'Serviço que envia os e-mails do sistema.' },
  { term: 'ssl/tls', label: 'conexão segura', explanation: 'Criptografia que protege a comunicação com os parceiros.' },
  { term: 'backup', label: 'cópia de segurança', explanation: 'Cópia dos dados guardada para recuperar em caso de problema.' },
  { term: 'migration', label: 'atualização do banco de dados', explanation: 'Alteração programada da estrutura que guarda as informações.' },
  { term: 'deploy', label: 'publicação da versão', explanation: 'Momento em que uma nova versão do sistema entra no ar.' },
  { term: 'env', label: 'configuração do servidor', explanation: 'Ajustes feitos pela equipe técnica no servidor, fora das telas do comerciante.' },
  { term: 'payload', label: 'conteúdo da mensagem', explanation: 'Informações que viajam em uma comunicação entre sistemas.' },
  { term: 'status', label: 'situação', explanation: 'Estado atual de um pedido, pagamento ou serviço.' },
  { term: 'id', label: 'número de identificação', explanation: 'Código interno que identifica um registro.' },
  { term: 'sandbox', label: 'ambiente de testes', explanation: 'Cópia do sistema usada para testar sem movimentar dinheiro nem dados reais.' },
];

const TERM_BY_KEY = new Map(TECHNICAL_TERMS.map(item => [item.term.toLowerCase(), item]));

export function plainTerm(term: string): string {
  return TERM_BY_KEY.get(term.trim().toLowerCase())?.label ?? term;
}

export function explainTerm(term: string): TechnicalTerm | null {
  return TERM_BY_KEY.get(term.trim().toLowerCase()) ?? null;
}

// Rewrites a message written for developers into merchant language, keeping the meaning of what happened.
export function plainMessage(text: string): string {
  if (!text) return '';
  let out = text.trim();
  out = out.replace(/^(Error|TypeError|ReferenceError|SyntaxError|FetchError):\s*/i, '');
  out = out.replace(/\b(token|webhook|endpoint|api|json|cron|polling|sse|smtp|ssl\/tls|payload|sandbox)\b/gi, match => plainTerm(match));
  return out;
}

export type FriendlyError = {
  title: string;
  what: string;
  kept: string;
  next: string;
  action: string;
  technical: string;
};

type ErrorRule = { test: RegExp; title: string; next: string; action: string };

const ERROR_RULES: ErrorRule[] = [
  { test: /failed to fetch|networkerror|fetch failed|network request failed|err_network|sem conex|offline/i, title: 'Sem conexão com o sistema', next: 'Confira a internet do computador ou celular e tente novamente em alguns instantes.', action: 'Tentar novamente' },
  { test: /timeout|timed out|demorou|aborted/i, title: 'O sistema demorou para responder', next: 'A conexão pode estar lenta. Aguarde um instante e tente novamente.', action: 'Tentar novamente' },
  { test: /401|unauthorized|sess[aã]o (expirou|expirada|inv[aá]lida)|n[aã]o autenticado/i, title: 'Sua sessão expirou', next: 'Entre novamente com seu e-mail e senha para continuar.', action: 'Entrar novamente' },
  { test: /403|forbidden|sem permiss[aã]o|n[aã]o autorizado|acesso negado/i, title: 'Você não tem permissão para esta ação', next: 'Peça ao administrador da conta para liberar esta permissão no seu perfil.', action: 'Voltar' },
  { test: /404|not found|n[aã]o encontrad/i, title: 'Informação não encontrada', next: 'O item pode ter sido removido ou o link está desatualizado. Volte à lista e tente novamente.', action: 'Voltar' },
  { test: /409|conflict|j[aá] existe|duplicad/i, title: 'Este registro já existe', next: 'Confira se o item já foi cadastrado antes de salvar novamente.', action: 'Conferir' },
  { test: /429|too many|muitas tentativas/i, title: 'Muitas tentativas em pouco tempo', next: 'Aguarde alguns minutos antes de tentar novamente.', action: 'Tentar novamente' },
  { test: /csrf|origem inv[aá]lida/i, title: 'A página ficou desatualizada', next: 'Recarregue a página e repita a ação.', action: 'Recarregar' },
  { test: /500|internal server error|erro interno/i, title: 'Instabilidade momentânea no sistema', next: 'Nada do que você já salvou foi perdido. Tente novamente em alguns instantes; se continuar, avise o suporte com o horário.', action: 'Tentar novamente' },
  { test: /gps|localiza[cç][aã]o/i, title: 'Localização necessária', next: 'Ative a localização do celular e permita o acesso para o navegador; depois tente novamente.', action: 'Tentar novamente' },
  { test: /impressora|printer/i, title: 'Problema com a impressora', next: 'Confira se a impressora está ligada, com papel e conectada ao computador do agente de impressão.', action: 'Tentar novamente' },
];

export function friendlyError(input: unknown): FriendlyError {
  const raw = typeof input === 'string'
    ? input
    : input instanceof Error
      ? input.message
      : input && typeof input === 'object' && 'message' in input && typeof (input as { message?: unknown }).message === 'string'
        ? (input as { message: string }).message
        : '';
  const technical = raw.trim();
  const rule = ERROR_RULES.find(item => item.test.test(technical));
  const what = technical ? plainMessage(technical) : 'Não foi possível concluir a ação.';
  if (rule) {
    return {
      title: rule.title,
      what,
      kept: 'Nenhum dado foi perdido; o que já estava salvo continua guardado.',
      next: rule.next,
      action: rule.action,
      technical,
    };
  }
  return {
    title: 'Não foi possível concluir a ação',
    what,
    kept: 'Nenhum dado foi perdido; o que já estava salvo continua guardado.',
    next: 'Confira as informações preenchidas e tente novamente. Se o problema continuar, fale com o suporte informando o horário.',
    action: 'Tentar novamente',
    technical,
  };
}

export type HelpTopic = { title: string; summary: string; steps: string[] };

export const HELP_TOPICS: Record<string, HelpTopic> = {
  printAgent: {
    title: 'Como colocar a impressão para funcionar',
    summary: 'O agente de impressão é um programa leve que fica no computador do restaurante e envia os pedidos para as impressoras.',
    steps: [
      'Em Setores e impressão, crie um agente e copie a chave de acesso que aparece uma única vez.',
      'No computador ligado às impressoras, abra o instalador e cole a chave quando pedido.',
      'Clique em Testar impressão para confirmar que a impressora recebe os pedidos.',
      'Se o agente ficar sem contato, confira internet, energia e se o programa está aberto.',
    ],
  },
  deliveryLive: {
    title: 'Como acompanhar as entregas em tempo real',
    summary: 'As telas de Delivery e Entregadores se atualizam sozinhas enquanto houver conexão com a internet.',
    steps: [
      'Envie ao entregador o link do painel dele, gerado em Entregadores → Link do entregador.',
      'O entregador precisa permitir a localização do celular para aceitar e registrar a entrega.',
      'Quando aparecer "Reconectando", a internet oscilou; a tela volta a atualizar sozinha.',
      'O cliente acompanha pelo link enviado junto com o pedido.',
    ],
  },
  whatsapp: {
    title: 'Como conectar o WhatsApp',
    summary: 'O sistema usa o WhatsApp do próprio restaurante para avisos e atendimento.',
    steps: [
      'Abra a tela de WhatsApp e aguarde o código de leitura aparecer.',
      'No celular do restaurante, entre em Aparelhos conectados e leia o código.',
      'Se a sessão cair, gere um novo código e leia novamente.',
      'Cada restaurante tem seu próprio número e sua própria conexão.',
    ],
  },
  ai: {
    title: 'Como usar o assistente inteligente',
    summary: 'O assistente responde perguntas sobre o restaurante e ajuda em tarefas do dia a dia usando os dados da sua conta.',
    steps: [
      'Escolha o que quer fazer na tela de IA e descreva a pergunta em português comum.',
      'Confira as sugestões antes de confirmar qualquer alteração.',
      'Use os botões de microfone para ditar e de alto-falante para ouvir as respostas.',
      'As respostas consideram apenas os dados do seu estabelecimento.',
    ],
  },
  quality: {
    title: 'Como registrar a qualidade dos pratos e do atendimento',
    summary: 'Os checklists de qualidade ajudam a manter o padrão e registrar ocorrências para correção.',
    steps: [
      'Crie um checklist com os itens que devem ser conferidos.',
      'Registre uma execução marcando cada item como conforme ou não conforme.',
      'Quando algo não estiver conforme, registre a ocorrência e o responsável pela correção.',
      'Acompanhe os indicadores na própria tela para ver a evolução.',
    ],
  },
  scale: {
    title: 'Como usar o arquivo para balança',
    summary: 'O arquivo reúne os produtos que a balança deve reconhecer pelo código de barras.',
    steps: [
      'Confira se os produtos vendidos por peso têm código de balança cadastrado.',
      'Gere o arquivo e envie para a balança conforme o manual do fabricante.',
      'Use o simulador para conferir como a etiqueta será lida antes de gerar.',
    ],
  },
};

export function helpFor(topic: string): HelpTopic | null {
  return HELP_TOPICS[topic] ?? null;
}

export const ACTION_LABELS = {
  retry: 'Tentar novamente',
  back: 'Voltar',
  save: 'Salvar',
  cancel: 'Cancelar',
  confirm: 'Confirmar',
  copy: 'Copiar',
  copied: 'Copiado ✓',
  test: 'Testar conexão',
  refresh: 'Atualizar',
} as const;

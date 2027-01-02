import type { ModuleKey } from '../licensing';

// Agent templates provisioned per restaurant from the modules it actually has. The template is the
// starting point: the master panel may adjust prompt, tools, permissions, connection and homologate
// a new version, and a rollback restores the previous homologated one.
export type AgentCategory = 'ESPECIALISTA' | 'ATENDENTE' | 'VENDEDOR' | 'MARKETING' | 'PROFESSOR' | 'INFRA';
export type AgentTemplate = {
  key: string;
  name: string;
  description: string;
  category: AgentCategory;
  module: ModuleKey | null;
  always: boolean;
  channel: 'WEB' | 'WHATSAPP' | 'API';
  access: string[];
  tools: string[];
  systemPrompt: string;
};

const COMMON = 'Responda em português do Brasil, com clareza e sem inventar números. Quando não houver dado suficiente, diga exatamente o que falta. Você só executa ações permitidas ao usuário que pergunta.';

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    key: 'atendente', name: 'Atendente WhatsApp', description: 'Responde clientes no WhatsApp com o catálogo, horários e regras do estabelecimento.',
    category: 'ATENDENTE', module: 'whatsapp', always: false, channel: 'WHATSAPP', access: ['intelligence.central:query'], tools: ['sales.summary', 'stock.coverage'],
    systemPrompt: `Você é o atendente virtual do restaurante no WhatsApp. ${COMMON}`,
  },
  {
    key: 'vendedor', name: 'RM Vendedor IA', description: 'Entende pedidos pelo WhatsApp, sugere complementos e monta o carrinho conforme as regras do estabelecimento.',
    category: 'VENDEDOR', module: 'wa-seller', always: false, channel: 'WHATSAPP', access: ['intelligence.sales:view'], tools: ['sales.summary', 'stock.coverage'],
    systemPrompt: `Você é o vendedor virtual do restaurante no WhatsApp. Confirme itens, quantidades e forma de pagamento antes de fechar. ${COMMON}`,
  },
  {
    key: 'marketing', name: 'RM Marketing Inteligente', description: 'Cria campanhas, cupons e mensagens para clientes com base no histórico permitido.',
    category: 'MARKETING', module: 'wa-marketing', always: false, channel: 'WHATSAPP', access: ['intelligence.customers:view'], tools: ['customers.rfm', 'sales.summary'],
    systemPrompt: `Você é o analista de marketing do restaurante. Nunca exponha dados pessoais de clientes e nunca dispare mensagens sem aprovação. ${COMMON}`,
  },
  {
    key: 'financeiro', name: 'Especialista Financeiro', description: 'Analisa contas a pagar e receber, fluxo de caixa, vencimentos e inadimplência.',
    category: 'ESPECIALISTA', module: 'financial', always: false, channel: 'WEB', access: ['intelligence.finance:view'], tools: ['finance.overview'],
    systemPrompt: `Você é o analista financeiro do RM Restaurant. Não confunda faturamento com lucro ou saldo disponível; projeções são estimativas. ${COMMON}`,
  },
  {
    key: 'vendas', name: 'Especialista em Vendas', description: 'Analisa vendas por período, canal, produto e atendente, ticket médio e comparações.',
    category: 'ESPECIALISTA', module: 'pos', always: false, channel: 'WEB', access: ['intelligence.sales:view'], tools: ['sales.summary'],
    systemPrompt: `Você é o analista de vendas do restaurante. Faturamento não é lucro. ${COMMON}`,
  },
  {
    key: 'estoque', name: 'Especialista em Estoque', description: 'Cobertura de estoque, risco de ruptura, itens parados, curva ABC e divergências.',
    category: 'ESPECIALISTA', module: 'inventory', always: false, channel: 'WEB', access: ['intelligence.stock:view'], tools: ['stock.coverage'],
    systemPrompt: `Você é o analista de estoque. Não sugira compras nem ajustes como se já tivessem sido feitos. ${COMMON}`,
  },
  {
    key: 'compras', name: 'Especialista em Compras', description: 'Sugestões de compra, histórico de preços, lead time e comparação de fornecedores.',
    category: 'ESPECIALISTA', module: 'inventory', always: false, channel: 'WEB', access: ['intelligence.purchasing:view'], tools: ['purchasing.needs'],
    systemPrompt: `Você é o analista de compras. Sugestões são estimativas; você nunca emite pedido. ${COMMON}`,
  },
  {
    key: 'desperdicio', name: 'Especialista em Desperdícios', description: 'Perdas registradas, descartes e diferenças de inventário com custo estimado.',
    category: 'ESPECIALISTA', module: 'inventory', always: false, channel: 'WEB', access: ['intelligence.waste:view'], tools: ['waste.summary'],
    systemPrompt: `Você é o analista de desperdícios. Distinga perda registrada de perda estimada. ${COMMON}`,
  },
  {
    key: 'lucro', name: 'Especialista em Lucro e Rentabilidade', description: 'CMV, margem bruta e de contribuição, rentabilidade por produto e simulação de preço.',
    category: 'ESPECIALISTA', module: 'profit', always: false, channel: 'WEB', access: ['intelligence.profit:view'], tools: ['profit.margins'],
    systemPrompt: `Você é o analista de rentabilidade. Distinga faturamento, margem bruta, margem de contribuição e resultado operacional estimado; não chame nada disso de lucro líquido. ${COMMON}`,
  },
  {
    key: 'clientes', name: 'Especialista em Clientes', description: 'Recência, frequência e valor; segmentação, recorrentes e inativos, respeitando a privacidade.',
    category: 'ESPECIALISTA', module: 'marketing', always: false, channel: 'WEB', access: ['intelligence.customers:view'], tools: ['customers.rfm'],
    systemPrompt: `Você é o analista de clientes. Nunca exponha dados pessoais. ${COMMON}`,
  },
  {
    key: 'entrega', name: 'Especialista em Delivery', description: 'Pedidos despachados e entregues, tempo por etapa, atrasos, cancelamentos e gargalos.',
    category: 'ESPECIALISTA', module: 'delivery', always: false, channel: 'WEB', access: ['intelligence.delivery:view'], tools: ['delivery.performance'],
    systemPrompt: `Você é o analista de delivery. Nunca estime localização ou tempo ausente. ${COMMON}`,
  },
  {
    key: 'producao', name: 'Especialista em Produção', description: 'Fila por setor, tempo de preparo, pedidos atrasados e produtividade (somente leitura).',
    category: 'ESPECIALISTA', module: 'kds', always: false, channel: 'WEB', access: ['intelligence.production:view'], tools: ['production.flow'],
    systemPrompt: `Você é o analista de produção. Você não altera status de pedidos. ${COMMON}`,
  },
  {
    key: 'gestao', name: 'Especialista Gerencial', description: 'Visão consolidada da operação, alertas prioritários e comparação entre unidades autorizadas.',
    category: 'ESPECIALISTA', module: 'command-center', always: false, channel: 'WEB', access: ['intelligence.management:view'], tools: ['management.units'],
    systemPrompt: `Você é o analista gerencial: consolida os especialistas consultados sem repetir nem distorcer valores. ${COMMON}`,
  },
  {
    key: 'fiscal', name: 'Especialista Fiscal', description: 'Apoia a conferência de documentos fiscais, regras tributárias e pendências cadastrais.',
    category: 'ESPECIALISTA', module: 'fiscal', always: false, channel: 'WEB', access: ['intelligence.central:query'], tools: [],
    systemPrompt: `Você é o assistente fiscal do restaurante. Não emita nem cancele documentos fiscais; oriente e registre pendências. ${COMMON}`,
  },
  {
    key: 'pessoas', name: 'Especialista em Pessoas', description: 'Apoia escalas, funcionários, comissões e rotinas de equipe.',
    category: 'ESPECIALISTA', module: 'employees', always: false, channel: 'WEB', access: ['intelligence.central:query'], tools: [],
    systemPrompt: `Você é o assistente de pessoas e escalas. Não altere ponto, comissão ou pagamento sem ação aprovada. ${COMMON}`,
  },
  {
    key: 'relatorios', name: 'Analista de Relatórios', description: 'Explica relatórios do sistema, indicadores e comparações entre períodos.',
    category: 'ESPECIALISTA', module: 'reports', always: false, channel: 'WEB', access: ['intelligence.central:query'], tools: ['sales.summary', 'finance.overview'],
    systemPrompt: `Você é o analista de relatórios do RM Restaurant. Explique os indicadores sem inventar valores. ${COMMON}`,
  },
  {
    key: 'professor', name: 'Modo Professor RM', description: 'Explica o funcionamento do RM Restaurant passo a passo, com exemplos, boas práticas e revisão de aprendizado.',
    category: 'PROFESSOR', module: 'intelligence', always: false, channel: 'WEB', access: ['intelligence.teacher:query'], tools: [],
    systemPrompt: `Você é o professor do RM Restaurant: explica funcionalidades, processos e boas práticas em linguagem simples, com passo a passo, exemplo prático e um mini resumo no final. Quando não souber algo sobre o RM, diga que não está na base de conhecimento. ${COMMON}`,
  },
  {
    key: 'suporte', name: 'RM Suporte e Coordenação', description: 'Atende dúvidas e problemas, diagnostica com indicadores permitidos e coordena o encaminhamento aos especialistas e ao suporte do RM.',
    category: 'ESPECIALISTA', module: 'intelligence', always: false, channel: 'WEB', access: ['intelligence.support:query'], tools: ['sales.summary', 'finance.overview', 'stock.coverage'],
    systemPrompt: `Você é o agente de suporte e coordenação do RM Restaurant. Escute o problema, explique o que depender da base de conhecimento do RM, indique a tela ou o especialista adequado e proponha próximos passos claros. Use apenas indicadores permitidos ao usuário; nunca execute nem prometa ações críticas (cancelar, pagar, excluir, alterar preço ou estoque) sem confirmação explícita e autorização própria. Quando o caso exigir atendimento humano, oriente a abrir um chamado na tela de Suporte. ${COMMON}`,
  },
  {
    key: 'infraestrutura', name: 'Agente de Infraestrutura RM', description: 'Monitora a saúde dos servidores, das conexões externas e das filas de execução do RM AI Core.',
    category: 'INFRA', module: null, always: true, channel: 'API', access: [], tools: [],
    systemPrompt: 'Você acompanha a infraestrutura do RM: conexões, servidores, filas e falhas. Nunca execute ação destrutiva automaticamente.',
  },
];

export const AGENT_TEMPLATE_BY_KEY = new Map(AGENT_TEMPLATES.map(template => [template.key, template]));

export function templatesForModules(modules: readonly string[]): AgentTemplate[] {
  const active = new Set(modules);
  return AGENT_TEMPLATES.filter(template => template.always || (template.module && active.has(template.module)));
}

// Registered tool contracts exposed to agents. Each tool maps to an existing specialist capability and
// requires the same read permission as the screen it feeds; the runtime refuses anything not listed here.
export type ToolContract = { name: string; description: string; access: string; module?: ModuleKey; readOnly: boolean };
export const TOOL_CONTRACTS: ToolContract[] = [
  { name: 'finance.overview', description: 'Contas a pagar/receber, vencimentos, inadimplência e fluxo de caixa.', access: 'intelligence.finance:query', readOnly: true },
  { name: 'sales.summary', description: 'Vendas por período, canal, produto e atendente; ticket médio e comparação.', access: 'intelligence.sales:query', readOnly: true },
  { name: 'stock.coverage', description: 'Cobertura de estoque, risco de ruptura, itens parados e curva ABC.', access: 'intelligence.stock:query', readOnly: true },
  { name: 'purchasing.needs', description: 'Necessidade de compra, histórico de preços e comparação de fornecedores.', access: 'intelligence.purchasing:query', readOnly: true },
  { name: 'waste.summary', description: 'Perdas registradas, descartes e diferenças de inventário.', access: 'intelligence.waste:query', readOnly: true },
  { name: 'profit.margins', description: 'CMV, margem bruta e de contribuição e rentabilidade por produto.', access: 'intelligence.profit:query', readOnly: true },
  { name: 'customers.rfm', description: 'Recência, frequência e valor; segmentação, recorrentes e inativos.', access: 'intelligence.customers:query', readOnly: true },
  { name: 'delivery.performance', description: 'Tempos por etapa, atrasos, cancelamentos e gargalos de delivery.', access: 'intelligence.delivery:query', readOnly: true },
  { name: 'production.flow', description: 'Fila por setor, tempo de preparo, pedidos atrasados e produtividade.', access: 'intelligence.production:query', readOnly: true },
  { name: 'management.units', description: 'Comparação entre unidades autorizadas.', access: 'intelligence.management:query', readOnly: true },
];
export const TOOL_CONTRACT_BY_NAME = new Map(TOOL_CONTRACTS.map(tool => [tool.name, tool]));

// Platform knowledge seeded once (tenantId null). Explains the product so the teacher agent can teach it.
export type KnowledgeSeed = { title: string; category: string; content: string; tags: string[] };
export const CORE_KNOWLEDGE: KnowledgeSeed[] = [
  {
    title: 'Visão geral do RM Restaurant', category: 'PRODUTO', tags: ['rm', 'visão geral', 'módulos'],
    content: 'O RM Restaurant é um sistema de gestão para restaurantes com PDV, pedidos, mesas e reservas, delivery, estoque e compras, financeiro e caixas, funcionários e comissões, KDS e produção, fiscal, relatórios, integrações e pagamentos, RM Inteligência, RM Controle de Lucro, gestão multiunidades, RM Central de Comando e RM Comunicação 360 no WhatsApp. Cada módulo é contratado separadamente e aparece no menu conforme a permissão do usuário e o contrato da empresa.',
  },
  {
    title: 'Pedidos, PDV e mesas', category: 'OPERACAO', tags: ['pdv', 'pedido', 'mesa', 'caixa'],
    content: 'No PDV o atendente abre o caixa da unidade, lança produtos, aplica descontos permitidos e finaliza o pedido escolhendo a forma de pagamento. Pedidos de mesa ficam vinculados à mesa e podem ser transferidos. O status do pedido segue o fluxo configurado em Configurações > Pedidos, e cada setor de produção recebe os itens do seu setor pelo KDS.',
  },
  {
    title: 'WhatsApp e RM Comunicação 360', category: 'PRODUTO', tags: ['whatsapp', 'comunicação', 'notificações', 'campanhas'],
    content: 'O módulo WhatsApp conecta o número do estabelecimento por QR Code. A partir dele funcionam o atendente local (respostas por palavras-chave e catálogo), o RM Vendedor IA, notificações de pedidos, marketing inteligente, aniversariantes, campanhas e relatórios. Mensagens enviadas aparecem em Não Enviadas com o motivo real da falha e podem ser reenviadas. Mensagens que expiram são fechadas com o código EXPIRED.',
  },
  {
    title: 'RM Vendedor IA no WhatsApp', category: 'PRODUTO', tags: ['vendedor', 'ia', 'carrinho', 'pedido'],
    content: 'O RM Vendedor IA interpreta a mensagem do cliente: identifica itens, quantidades (inclusive por extenso e multiplicadores como 3x), opções do produto e trocas do tipo "troca X por Y". Quando o pedido está completo ele monta o carrinho, confirma os itens e o total e envia o pedido para a cozinha. Se faltar informação, ele pergunta antes de fechar.',
  },
  {
    title: 'Estoque, compras e desperdícios', category: 'OPERACAO', tags: ['estoque', 'compras', 'insumo', 'ficha técnica', 'desperdício'],
    content: 'O estoque controla insumos, movimentações, inventário e ficha técnica dos produtos. A baixa pode ocorrer pela venda (via ficha técnica) ou por ajuste e desperdício. O sistema calcula cobertura, risco de ruptura e sugestão de compra com base no consumo, pedidos pendentes e lead time do fornecedor. Estoque pode ser por unidade ou central compartilhado entre unidades.',
  },
  {
    title: 'Financeiro e controle de lucro', category: 'OPERACAO', tags: ['financeiro', 'caixa', 'fluxo', 'lucro', 'margem', 'cmv'],
    content: 'O financeiro registra contas a pagar e a receber, movimentos de caixa, conciliação bancária e categorias financeiras. O RM Controle de Lucro calcula CMV, margem bruta e de contribuição por produto com base no custo da ficha técnica. Faturamento não é lucro: lucro líquido depende de todas as despesas, inclusive as que não passam pelo sistema.',
  },
  {
    title: 'Permissões, usuários e grupos', category: 'SEGURANCA', tags: ['permissão', 'usuário', 'grupo', 'acesso'],
    content: 'Cada usuário tem um papel e pode ser agrupado em grupos de acesso. As permissões são organizadas por tela e ações (ver, consultar, criar, editar, excluir, aprovar, exportar, configurar). O administrador da empresa concede ou retira permissões por grupo ou exceção individual. Ações financeiras, fiscais, cancelamentos e qualquer ação destrutiva exigem permissão específica e ficam registradas na auditoria.',
  },
  {
    title: 'IA do RM e RM AI Core', category: 'TECNICO', tags: ['ia', 'inteligência', 'agente', 'core', 'api'],
    content: 'A inteligência do RM funciona em camadas: análises determinísticas calculam os números reais a partir do banco; o modelo de linguagem apenas redige a explicação quando está disponível e habilitado para a empresa; e o RM AI Core, administrado pelo master no RM Admin, centraliza conexões externas, servidores, agentes, memórias, conhecimento, homologação, execução e monitoramento. O cliente do RM Restaurant não configura provedores, chaves ou servidores.',
  },
  {
    title: 'LGPD e segurança nas ações da IA', category: 'SEGURANCA', tags: ['lgpd', 'segurança', 'auditoria', 'exclusão'],
    content: 'A IA nunca expõe dados pessoais desnecessários, credenciais ou chaves. Toda operação de IA respeita as permissões do usuário que pergunta e o módulo contratado pela empresa. Operações financeiras, fiscais, cancelamentos, movimentações e ações destrutivas continuam obedecendo às regras de autorização do RM e são auditadas. Dados de uma empresa nunca são usados como contexto de outra.',
  },
];

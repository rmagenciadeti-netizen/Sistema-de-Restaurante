import { SCREEN_BY_HREF, normalize } from '../guide/engine';
import { PROCEDURES } from '../guide/procedures';
import { makeVocabulary } from './text';

// What the RM Assistente knows about the RM Restaurant itself. Everything here points at real screens and real lessons: the test suite checks that every
// link is a menu entry of the generated screen index and every lesson exists in the guide, so the assistant cannot send anyone to a path that is not there.
export type Link = { label: string; href: string };
export type Area = {
  key: string; name: string; icon: string;
  // Words people use for this area (no accents, plural and singular).
  aliases: string[];
  intro: string;
  // Lessons of the guide (procedure ids) this area teaches, in the order they should be learned.
  procedures: string[];
  // Menu entries (href exactly as in the menu) that open the area.
  hrefs: string[];
  // Data questions the assistant can answer about this area (only offered to profiles that may see the numbers).
  asks: string[];
};

export const AREAS: Area[] = [
  {
    key: 'produtos', name: 'Cadastro de produtos e cardápio', icon: '🍔', aliases: ['produto', 'produtos', 'cardapio', 'item do cardapio', 'itens do cardapio', 'categoria', 'categorias', 'combo', 'combos', 'adicional', 'adicionais', 'preco de venda', 'promocao', 'promocoes', 'ajuste em massa', 'mercadoria', 'mercadorias'],
    intro: 'É onde você monta o cardápio: produtos (nome, preço, custo, categoria e setor de produção), categorias, adicionais e combos, promoções e ajustes de preço em massa. O que você cadastra aparece no PDV, na loja virtual e no QR Code da mesa.',
    procedures: ['categoria-cardapio', 'produto-cadastrar', 'cupom-promocao', 'ncm-cfop'], hrefs: ['/products', '/categories', '/catalog', '/bulk-adjust', '/promotions'],
    asks: ['Qual produto vende mais?', 'Qual produto oferece maior margem?', 'Quais produtos estão vendendo menos?'],
  },
  {
    key: 'estoque', name: 'Estoque e compras', icon: '📦', aliases: ['estoque', 'ingrediente', 'ingredientes', 'insumo', 'insumos', 'compra', 'compras', 'fornecedor', 'fornecedores', 'inventario', 'ficha tecnica', 'fichas tecnicas', 'reposicao', 'mercadoria', 'mercadorias', 'perda', 'perdas', 'desperdicio', 'entrada de mercadoria', 'entrada de estoque'],
    intro: 'Em Estoque e fichas você cadastra ingredientes, registra entradas, saídas e perdas, monta a ficha técnica dos produtos (para baixar o estoque a cada venda) e faz inventários. Em Fornecedores você registra as compras: ao receber, o estoque aumenta, o custo médio é atualizado e uma conta a pagar é criada.',
    procedures: ['estoque-ingrediente', 'entrada-mercadoria', 'inventario', 'entrada-nfe'], hrefs: ['/inventory', '/purchasing'],
    asks: ['Quais insumos estão acabando?'],
  },
  {
    key: 'financeiro', name: 'Financeiro e fluxo de caixa', icon: '💵', aliases: ['financeiro', 'financas', 'fluxo de caixa', 'caixa', 'contas a pagar', 'contas a receber', 'despesa', 'despesas', 'receita', 'receitas', 'forma de pagamento', 'formas de pagamento', 'pagamento', 'pagamentos', 'conciliacao', 'extrato', 'fechamento do caixa', 'sangria'],
    intro: 'No financeiro você abre e fecha o caixa, define as formas de pagamento, lança contas a pagar e a receber (com baixa quando forem quitadas) e concilia o extrato bancário. O caixa precisa estar aberto para receber pagamentos.',
    procedures: ['caixa-abrir-fechar', 'forma-pagamento', 'conta-pagar-receber', 'bank-reconciliation'], hrefs: ['/cash', '/financial?type=EXPENSE', '/financial?type=INCOME', '/payment-methods', '/bank-reconciliation'],
    asks: ['Tenho contas a pagar vencendo?', 'Quais despesas aumentaram?'],
  },
  {
    key: 'vendas', name: 'Vendas e PDV', icon: '🖥️', aliases: ['venda', 'vendas', 'pdv', 'balcao', 'ponto de venda', 'frente de caixa', 'pedido', 'pedidos', 'lancamento de pedido', 'vender'],
    intro: 'O PDV lança pedidos e vendas (balcão, retirada, entrega, mesa e comanda). "Gerar pedido" envia à produção sem cobrar; "Gerar venda" cobra e fecha — e exige caixa aberto. O histórico de vendas e pedidos fica em Movimento.',
    procedures: ['pdv-vender', 'caixa-abrir-fechar', 'comanda-abrir'], hrefs: ['/pdv', '/monitor', '/history', '/orders', '/scheduled'],
    asks: ['Quanto vendi hoje?', 'Qual foi o ticket médio?'],
  },
  {
    key: 'mesas', name: 'Mesas, comandas e reservas', icon: '🪑', aliases: ['mesa', 'mesas', 'comanda', 'comandas', 'reserva', 'reservas', 'salao', 'qr code', 'qrcode'],
    intro: 'Cada mesa tem um QR Code: o cliente lê, vê o cardápio e pede. Os chamados ("chamar garçom", "pedir a conta") e os pedidos aparecem em "Solicitações das mesas". As comandas acumulam os itens até o fechamento da conta e as reservas registram data e horário.',
    procedures: ['mesa-configurar', 'qr-pedidos-mesa', 'comanda-abrir', 'reserva-criar'], hrefs: ['/tables', '/comandas', '/reservations'],
    asks: [],
  },
  {
    key: 'delivery', name: 'Delivery', icon: '🛵', aliases: ['delivery', 'entrega', 'entregas', 'entregador', 'entregadores', 'motoboy', 'zona de entrega', 'zonas de entrega', 'taxa de entrega', 'frete', 'retirada'],
    intro: 'Em Delivery você define zonas, taxas, pedido mínimo e bairros atendidos, acompanha o quadro de entregas e cadastra os entregadores (o sistema calcula o valor devido a cada um).',
    procedures: ['delivery-zonas', 'entregador-cadastrar'], hrefs: ['/delivery', '/couriers'],
    asks: ['Qual o desempenho por canal de venda?'],
  },
  {
    key: 'clientes', name: 'Clientes e CRM', icon: '👥', aliases: ['cliente', 'clientes', 'crm', 'fidelidade', 'fidelizacao', 'vip', 'cupom', 'cupons', 'desconto', 'descontos', 'marketing', 'aniversario', 'pontos'],
    intro: 'O cadastro de clientes alimenta o PDV, o delivery, os cupons e a fidelidade. Em Clientes VIP e fidelização os pontos das compras viram cupons de resgate, e há campanhas de aniversário e a lista de clientes inativos. Cupons e promoções dão desconto.',
    procedures: ['cliente-cadastrar', 'fidelidade', 'cupom-promocao'], hrefs: ['/customers', '/crm', '/coupons'],
    asks: ['Quais clientes estão inativos?'],
  },
  {
    key: 'relatorios', name: 'Relatórios', icon: '📊', aliases: ['relatorio', 'relatorios', 'dre', 'exportar', 'planilha', 'excel', 'pdf'],
    intro: 'A Central de relatórios reúne vendas, produtos vendidos, pagamentos, contas a pagar e a receber, fechamento de caixa e muito mais, com exportação em CSV, Excel e PDF.',
    procedures: ['relatorios-consultar'], hrefs: ['/reports'],
    asks: [],
  },
  {
    key: 'cozinha', name: 'Cozinha e produção (KDS)', icon: '👨‍🍳', aliases: ['kds', 'cozinha', 'producao', 'preparo', 'setor de producao', 'setores de producao', 'impressora', 'impressoras', 'impressao'],
    intro: 'O KDS mostra os itens de cada pedido por setor de produção, com cronômetro e indicador de atraso. Os setores (Cozinha, Bar, Pizzaria…) definem para onde cada produto vai e podem ter impressora própria.',
    procedures: ['kds-operar', 'setor-producao'], hrefs: ['/kds', '/production'],
    asks: ['Tem pedidos atrasados?'],
  },
  {
    key: 'equipe', name: 'Equipe e permissões', icon: '🔐', aliases: ['funcionario', 'funcionarios', 'colaborador', 'colaboradores', 'usuario', 'usuarios', 'permissao', 'permissoes', 'escala', 'escalas', 'turno', 'comissao', 'comissoes', 'acesso', 'equipe', 'rh'],
    intro: 'Cadastre funcionários, crie usuários com o perfil certo (Administrador, Gerente, Caixa, Garçom, Cozinha, Entregador, Financeiro ou Suporte), monte escalas e configure comissões. Cada perfil só enxerga as telas que o servidor permite.',
    procedures: ['funcionario-cadastrar', 'usuario-liberar-acesso', 'escala-criar', 'comissao-configurar'], hrefs: ['/employees', '/users', '/shifts', '/commissions'],
    asks: ['Qual funcionário realizou mais vendas?'],
  },
  {
    key: 'fiscal', name: 'Fiscal e notas', icon: '📄', aliases: ['fiscal', 'nota fiscal', 'notas fiscais', 'nfe', 'nfce', 'nota', 'imposto', 'impostos', 'tributacao', 'tributos', 'ncm', 'cfop', 'cst', 'certificado digital', 'sefaz'],
    intro: 'Aqui ficam a emissão de notas (NFC-e/NF-e), a configuração fiscal (certificado digital, CSC, série), a tributação da empresa e as regras por produto (NCM, CFOP, CST). Os valores fiscais vêm do seu contador: o RM não sugere códigos fiscais.',
    procedures: ['tributacao-empresa', 'fiscal-configurar', 'ncm-cfop', 'nota-emitir', 'entrada-nfe'], hrefs: ['/fiscal', '/tax-rules', '/settings?tab=fiscal'],
    asks: [],
  },
  {
    key: 'inteligencia', name: 'RM Inteligência e lucro', icon: '🧠', aliases: ['inteligencia', 'rm inteligencia', 'assistente', 'rm assistente', 'lucro', 'margem', 'cmv', 'rentabilidade', 'formacao de preco', 'previsao', 'meta', 'metas', 'alertas'],
    intro: 'O RM INTELLIGENCE reúne este assistente, a RM Inteligência (indicadores, previsões e alertas), o RM Controle de Lucro (faturamento, CMV, margem e resultado) e a Formação de preço e rentabilidade.',
    procedures: ['assistente-usar', 'lucro-consultar', 'preco-formacao'], hrefs: ['/intelligence?tab=assistant', '/profit', '/pricing', '/ai'],
    asks: ['Quanto lucrei neste mês?', 'Qual a previsão de faturamento do mês?', 'Como está meu negócio?'],
  },
  {
    key: 'integracoes', name: 'WhatsApp e integrações', icon: '💬', aliases: ['whatsapp', 'robo', 'pix', 'tef', 'maquininha', 'pos', 'ifood', 'integracao', 'integracoes', 'marketplace'],
    intro: 'Conecte o WhatsApp do restaurante (robô de atendimento e atendente de IA) e configure PIX, maquininhas (POS/TEF) e marketplaces. As integrações dependem de contratos e credenciais do seu provedor: o sistema só ativa o que você configurar com dados reais.',
    procedures: ['whatsapp-configurar', 'whatsapp-atendente-ia', 'integracoes-pix-pos'], hrefs: ['/whatsapp', '/integrations?tab=payments'],
    asks: [],
  },
  {
    key: 'configuracoes', name: 'Configurações e demais módulos', icon: '⚙️', aliases: ['configuracao', 'configuracoes', 'empresa', 'horario de funcionamento', 'unidade', 'unidades', 'filial', 'filiais', 'rede', 'aparencia', 'personalizacao', 'auditoria', 'suporte', 'chamado', 'chamados'],
    intro: 'Dados da empresa, horário de funcionamento, entrega e retirada, loja, PDV, impressão, status dos pedidos e configurações fiscais ficam em Configurações. Também há Unidades (filiais) e Rede de unidades, aparência, auditoria e o canal de suporte.',
    procedures: ['config-empresa', 'loja-banners', 'unidade-cadastrar'], hrefs: ['/settings', '/units', '/network', '/audit', '/support'],
    asks: [],
  },
];
export const AREA_BY_KEY = new Map(AREAS.map(area => [area.key, area]));
// Words that, said alone, mean "tell me about this whole area" (unlike "nota fiscal" or "pdv", which name one lesson).
const HEADLINES: Record<string, string[]> = {
  produtos: ['produto', 'produtos', 'cardapio'], estoque: ['estoque', 'insumos', 'ingredientes'], financeiro: ['financeiro', 'financas'], mesas: ['mesa', 'mesas', 'comandas', 'reservas'], delivery: ['delivery', 'entrega', 'entregas'],
  clientes: ['cliente', 'clientes', 'crm'], relatorios: ['relatorio', 'relatorios'], cozinha: ['cozinha', 'producao'], equipe: ['equipe', 'funcionarios', 'usuarios', 'permissoes'], fiscal: ['fiscal'],
  inteligencia: ['inteligencia', 'rm inteligencia'], integracoes: ['integracoes', 'integracao'], configuracoes: ['configuracao', 'configuracoes', 'empresa'],
};
export const headlineArea = (canon: string): Area | null => AREAS.find(area => HEADLINES[area.key]?.includes(canon)) ?? null;
// Chip text that asks for the introduction of an area; the classifier turns it back into that area (checked by the tests).
export const areaQuestion = (area: Area) => `Me fale sobre ${area.name.charAt(0).toLowerCase()}${area.name.slice(1)}`;

// Order the very first lessons so a new restaurant can start from zero (each one is a real lesson of the guide).
export const FIRST_STEPS = ['config-empresa', 'categoria-cardapio', 'produto-cadastrar', 'forma-pagamento', 'mesa-configurar', 'caixa-abrir-fechar', 'pdv-vender'];

export const pathOf = (href: string) => href.split('?')[0];
export function menuEntryOf(href: string) {
  const screen = SCREEN_BY_HREF.get(pathOf(href));
  return screen?.menu.find(item => item.href === href) ?? screen?.menu.find(item => pathOf(item.href) === pathOf(href)) ?? null;
}
export function menuPathOfHref(href: string): string | null {
  const entry = menuEntryOf(href);
  return entry ? (entry.group === 'Acesso rápido' ? `Barra superior › ${entry.label}` : `Menu lateral › ${entry.group} › ${entry.label}`) : null;
}
export const linkOf = (href: string): Link | null => { const entry = menuEntryOf(href); return entry ? { label: entry.label, href } : null; };
export const linksOf = (hrefs: string[]): Link[] => hrefs.flatMap(href => linkOf(href) ?? []);

// Whole-word match of any alias; the longer the alias, the stronger the evidence.
const phrase = (alias: string) => new RegExp(`(?:^| )${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: |$)`);
const aliasMatchers = AREAS.map(area => ({ area, matchers: area.aliases.map(alias => ({ alias, re: phrase(alias) })) }));
export function matchAreas(canon: string): { area: Area; score: number }[] {
  return aliasMatchers
    .map(({ area, matchers }) => ({ area, score: matchers.reduce((sum, { alias, re }) => (re.test(canon) ? sum + alias.split(' ').length * 2 + 1 : sum), 0) }))
    .filter(item => item.score > 0).sort((a, b) => b.score - a.score);
}
// Multi-word terms of an area found in the message ("fluxo de caixa", "contas a pagar"): they say what is being talked about when one common word ("caixa") alone would point at a lesson.
export function areaPhrases(canon: string): { area: Area; alias: string }[] {
  return aliasMatchers.flatMap(({ area, matchers }) => matchers.filter(({ alias, re }) => alias.includes(' ') && re.test(canon)).map(({ alias }) => ({ area, alias })));
}

export type Concept = { id: string; terms: string[]; title: string; text: string; hrefs: string[]; procedure?: string };
// Short, factual definitions. Where the RM has a rule of its own (ticket médio, curva ABC, lucro bruto…) the text states exactly what the system computes.
export const GLOSSARY: Concept[] = [
  { id: 'kds', terms: ['kds', 'painel da cozinha', 'kitchen display'], title: 'KDS', text: 'O KDS é o painel da cozinha: mostra os itens de cada pedido por setor de produção, com cronômetro e indicador de atraso, e se atualiza sozinho.', hrefs: ['/kds'], procedure: 'kds-operar' },
  { id: 'pdv', terms: ['pdv', 'ponto de venda', 'frente de caixa'], title: 'PDV', text: 'O PDV (ponto de venda) é a tela onde você lança pedidos e vendas — balcão, retirada, entrega, mesa e comanda. "Gerar pedido" envia à produção sem cobrar; "Gerar venda" cobra e fecha (exige caixa aberto).', hrefs: ['/pdv'], procedure: 'pdv-vender' },
  { id: 'comanda', terms: ['comanda', 'comandas'], title: 'Comanda', text: 'A comanda acumula os itens de uma mesa ou de um cliente até o fechamento da conta.', hrefs: ['/comandas'], procedure: 'comanda-abrir' },
  { id: 'qrcode', terms: ['qr code', 'qrcode', 'qr da mesa', 'qr code da mesa'], title: 'QR Code da mesa', text: 'Cada mesa tem um QR Code próprio: o cliente lê, vê o cardápio e pede, e o pedido segue para a cozinha (ou aguarda a sua confirmação).', hrefs: ['/tables'], procedure: 'mesa-configurar' },
  { id: 'setor', terms: ['setor de producao', 'setores de producao', 'setor'], title: 'Setor de produção', text: 'Setores separam a produção (Cozinha, Bar, Pizzaria…). Cada produto vai para um setor, que pode ter impressora própria e aparecer no KDS.', hrefs: ['/production'], procedure: 'setor-producao' },
  { id: 'cmv', terms: ['cmv', 'custo da mercadoria vendida', 'custo das mercadorias vendidas'], title: 'CMV', text: 'CMV é o Custo da Mercadoria Vendida: quanto custaram os produtos que você vendeu no período. No RM ele só considera produtos com custo cadastrado.', hrefs: ['/profit'], procedure: 'lucro-consultar' },
  { id: 'ticket', terms: ['ticket medio', 'ticket'], title: 'Ticket médio', text: 'O ticket médio é o faturamento dividido pelo número de pedidos concluídos: mostra, em média, quanto cada pedido rende.', hrefs: ['/intelligence?tab=assistant'] },
  { id: 'faturamento', terms: ['faturamento', 'diferenca entre faturamento e lucro', 'faturamento e lucro', 'faturamento nao e lucro'], title: 'Faturamento × lucro', text: 'Faturamento é tudo o que você vendeu; lucro é o que sobra depois de descontar custos e despesas. Por isso o RM sempre separa os dois: faturamento não é lucro.', hrefs: ['/profit'], procedure: 'lucro-consultar' },
  { id: 'lucro-bruto', terms: ['lucro bruto', 'margem bruta'], title: 'Lucro bruto', text: 'Lucro bruto é o faturamento menos o CMV. No RM ele só considera os produtos com custo cadastrado e informa quanto do faturamento essa conta cobre.', hrefs: ['/profit'], procedure: 'lucro-consultar' },
  { id: 'resultado', terms: ['resultado operacional'], title: 'Resultado operacional', text: 'No RM Assistente, o resultado operacional do mês é o faturamento do mês menos as despesas pagas no mês.', hrefs: ['/intelligence?tab=business'] },
  { id: 'margem', terms: ['margem', 'margem de lucro', 'margem de contribuicao'], title: 'Margem', text: 'Margem é a parte do preço que sobra depois do custo: (preço − custo) ÷ preço. Um produto sem custo cadastrado não tem margem calculada.', hrefs: ['/pricing'], procedure: 'preco-formacao' },
  { id: 'abc', terms: ['curva abc', 'abc'], title: 'Curva ABC', text: 'A curva ABC ordena os produtos pelo faturamento: a classe A reúne os que somam até 80% das vendas, a B até 95% e a C o restante. Ajuda a ver onde está o dinheiro do cardápio.', hrefs: ['/intelligence?tab=stock'] },
  { id: 'ficha', terms: ['ficha tecnica', 'fichas tecnicas', 'receita do produto'], title: 'Ficha técnica', text: 'A ficha técnica liga o produto aos ingredientes e quantidades. Com ela o sistema baixa o estoque a cada venda e calcula o custo do produto.', hrefs: ['/inventory'], procedure: 'estoque-ingrediente' },
  { id: 'estoque-minimo', terms: ['estoque minimo'], title: 'Estoque mínimo', text: 'Estoque mínimo é a quantidade abaixo da qual o insumo entra em alerta de reposição. O RM só avisa os insumos que têm o "Estoque mínimo (opcional)" preenchido.', hrefs: ['/inventory'], procedure: 'estoque-ingrediente' },
  { id: 'inventario', terms: ['inventario', 'contagem de estoque'], title: 'Inventário', text: 'O inventário confronta o saldo do sistema com a contagem física e ajusta o estoque pela diferença.', hrefs: ['/inventory'], procedure: 'inventario' },
  { id: 'cobertura', terms: ['cobertura de estoque', 'cobertura'], title: 'Cobertura de estoque', text: 'Cobertura é por quantos dias o estoque dura no ritmo de consumo dos últimos 30 dias (estoque atual ÷ consumo diário).', hrefs: ['/intelligence?tab=stock'] },
  { id: 'ruptura', terms: ['ruptura'], title: 'Ruptura', text: 'Ruptura é a falta do item na hora em que ele é necessário (estoque zerado ou abaixo do que o cardápio precisa).', hrefs: ['/inventory'] },
  { id: 'conciliacao', terms: ['conciliacao bancaria', 'conciliacao'], title: 'Conciliação bancária', text: 'A conciliação compara o extrato do banco (OFX ou CSV) com as contas pagas e marca as que batem. Ela não cria nem altera lançamentos.', hrefs: ['/bank-reconciliation'], procedure: 'bank-reconciliation' },
  { id: 'fechamento', terms: ['fechamento do caixa', 'divergencia de caixa', 'divergencia'], title: 'Fechamento do caixa', text: 'No fechamento você informa o valor contado e o sistema compara com o valor esperado; a diferença é a divergência de caixa.', hrefs: ['/cash'], procedure: 'caixa-abrir-fechar' },
  { id: 'couvert', terms: ['couvert', 'couvert artistico'], title: 'Couvert artístico', text: 'Couvert artístico é a cobrança pelo entretenimento do restaurante (música ao vivo, show). No RM ele é configurado em Couvert artístico e tem relatório próprio.', hrefs: ['/cover-events'] },
  { id: 'fidelidade', terms: ['fidelidade', 'cliente vip', 'rm cliente vip'], title: 'Fidelidade e clientes VIP', text: 'O RM Cliente VIP acumula pontos nas compras, permite resgate em cupom de uso único e lista campanhas de aniversário e clientes inativos.', hrefs: ['/crm'], procedure: 'fidelidade' },
  { id: 'rfm', terms: ['rfm', 'segmentacao de clientes'], title: 'RFM', text: 'RFM segmenta os clientes por Recência (há quanto tempo compraram), Frequência (quantas vezes) e Valor (quanto gastam).', hrefs: ['/customers'] },
  { id: 'tef', terms: ['tef'], title: 'TEF', text: 'TEF é a integração entre a maquininha e o sistema para cobrar o cartão direto do PDV. Depende de contrato e credenciais do seu provedor: o RM só ativa o que você configurar com dados reais.', hrefs: ['/integrations?tab=payments'], procedure: 'integracoes-pix-pos' },
  { id: 'zona', terms: ['zona de entrega', 'zonas de entrega'], title: 'Zona de entrega', text: 'Zonas definem quanto cobrar, o pedido mínimo e os bairros atendidos pelo delivery.', hrefs: ['/delivery'], procedure: 'delivery-zonas' },
  { id: 'unidade', terms: ['unidade', 'filial', 'multiunidades'], title: 'Unidade', text: 'Cada unidade (loja ou filial) tem seu estoque, mesas e usuários. A tela Rede de unidades compara o desempenho entre elas.', hrefs: ['/units', '/network'], procedure: 'unidade-cadastrar' },
  { id: 'perfil', terms: ['perfil de acesso', 'perfis de acesso', 'perfil'], title: 'Perfil de acesso', text: 'O perfil do usuário (Administrador, Gerente, Caixa, Garçom, Cozinha, Entregador, Financeiro ou Suporte) define o que ele vê e altera: cada perfil só enxerga as telas que o servidor permite.', hrefs: ['/users'], procedure: 'usuario-liberar-acesso' },
  { id: 'meta', terms: ['meta mensal', 'meta'], title: 'Meta mensal', text: 'A meta mensal é o faturamento que você quer alcançar no mês. Cadastre-a em RM Inteligência (aba Inteligência de negócios) e eu mostro quanto falta e quanto é preciso vender por dia.', hrefs: ['/intelligence?tab=business'] },
  { id: 'canal', terms: ['canal de venda', 'canais de venda', 'canal'], title: 'Canal de venda', text: 'Canal é por onde a venda entrou: PDV, Mesa / QR Code, Delivery, Retirada ou WhatsApp.', hrefs: ['/intelligence?tab=sales'] },
];
const conceptMatchers = GLOSSARY.map(concept => ({ concept, matchers: concept.terms.map(term => ({ term, re: phrase(term) })) }));
// Longest matching term wins ("margem bruta" over "margem").
export function findConcept(canon: string): Concept | null {
  let best: { concept: Concept; size: number } | null = null;
  for (const { concept, matchers } of conceptMatchers) for (const { term, re } of matchers) if (re.test(canon) && (!best || term.length > best.size)) best = { concept, size: term.length };
  return best?.concept ?? null;
}

const SOCIAL_WORDS = ['obrigado', 'obrigada', 'tchau', 'valeu', 'parabens', 'desculpa', 'desculpe', 'ajuda', 'ajudar', 'otimo', 'otima', 'legal', 'certo', 'entendi', 'entendido', 'beleza', 'perfeito', 'combinado', 'fechado', 'tranquilo', 'assistente', 'voce', 'estou', 'tudo', 'como', 'esta', 'bom', 'boa', 'tarde', 'noite', 'madrugada', 'ola', 'bastante', 'agradeco', 'sistema'];
const DATA_WORDS = ['quanto', 'quantos', 'quanta', 'quantas', 'vendi', 'vendas', 'venda', 'vender', 'vendemos', 'hoje', 'ontem', 'semana', 'faturamento', 'faturei', 'lucro', 'lucrei', 'despesas', 'despesa', 'margem', 'ticket', 'meta', 'previsao', 'projecao', 'estoque', 'insumos', 'ingredientes', 'canais', 'horario', 'horarios', 'pedidos', 'pedido', 'atrasados', 'vencendo', 'vencidas', 'alertas', 'negocio', 'restaurante', 'funcionario', 'garcom'];
// Words the assistant understands even when mistyped: social vocabulary, data vocabulary and every word the lessons and areas use.
export const VOCABULARY = makeVocabulary([
  ...SOCIAL_WORDS, ...DATA_WORDS,
  ...PROCEDURES.flatMap(procedure => [procedure.title, ...procedure.aliases]).flatMap(text => normalize(text).split(' ')),
  ...AREAS.flatMap(area => area.aliases).flatMap(text => text.split(' ')),
  ...GLOSSARY.flatMap(concept => concept.terms).flatMap(text => text.split(' ')),
]);

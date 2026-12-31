// Conteudo inicial do site comercial e catalogos fixos do modulo Gestao Comercial e do Site.
// Tudo aqui e ponto de partida editavel pelo Admin (SitePage/SiteSetting/SaaSPlan); o site le sempre o que foi publicado.

export const FUNNEL_STAGES = [
  { key: 'NEW', label: 'Novo interessado', status: 'NEW' },
  { key: 'CONTACTED', label: 'Contato realizado', status: 'CONTACTED' },
  { key: 'DEMO_REQUESTED', label: 'Demonstração solicitada', status: 'DEMO_SCHEDULED' },
  { key: 'DEMO_DONE', label: 'Demonstração realizada', status: 'DEMO_SCHEDULED' },
  { key: 'PROPOSAL_SENT', label: 'Proposta enviada', status: 'CONTACTED' },
  { key: 'NEGOTIATION', label: 'Negociação', status: 'CONTACTED' },
  { key: 'CONTRACT_SENT', label: 'Contrato enviado', status: 'CONTACTED' },
  { key: 'AWAITING_PAYMENT', label: 'Aguardando pagamento', status: 'CONTACTED' },
  { key: 'WON', label: 'Cliente convertido', status: 'WON' },
  { key: 'LOST', label: 'Perdido', status: 'LOST' },
] as const;

export const FUNNEL_KEYS = FUNNEL_STAGES.map(item => item.key);

export const SEGMENTS = [
  { slug: 'restaurantes', name: 'Restaurantes', eyebrow: 'Gestão completa', headline: 'Seu restaurante inteiro em uma tela, do salão à cozinha.', subheadline: 'Pedidos, mesas, cozinha, caixa, estoque e delivery conectados em tempo real. Menos planilha, mais margem.' },
  { slug: 'pizzarias', name: 'Pizzarias', eyebrow: 'Para pizzarias', headline: 'Pizza no forno, pedido na tela e cliente voltando.', subheadline: 'Cardápio digital, tamanhos e sabores, delivery próprio, comandas e controle de insumos para a noite inteira render mais.' },
  { slug: 'hamburguerias', name: 'Hamburguerias', eyebrow: 'Para hamburguerias', headline: 'Fila andando rápido e cozinha sem erro de pedido.', subheadline: 'KDS, adicionais, combos, retirada e delivery integrados com controle de estoque e fechamento de caixa em minutos.' },
  { slug: 'pastelarias', name: 'Pastelarias', eyebrow: 'Para pastelarias', headline: 'Movimento alto, atendimento simples e caixa fechado.', subheadline: 'PDV ágil, comandas por mesa, cardápio por QR Code e relatórios de vendas por turno para saber onde está o lucro.' },
  { slug: 'lanchonetes', name: 'Lanchonetes', headline: 'Do balcão ao delivery sem perder o controle.', eyebrow: 'Para lanchonetes', subheadline: 'Vendas no balcão, pedidos por WhatsApp e delivery em um só painel, com estoque e caixa sempre atualizados.' },
  { slug: 'delivery', name: 'Delivery', eyebrow: 'Para operações de delivery', headline: 'Todos os canais de entrega em uma única operação.', subheadline: 'Integre pedidos do site, WhatsApp e marketplaces, acompanhe entregadores e promova campanhas para vender mais.' },
  { slug: 'franquias', name: 'Redes e franquias', eyebrow: 'Para múltiplas unidades', headline: 'Padrão em cada loja, visão consolidada no escritório.', subheadline: 'Gestão por unidade, comparação de desempenho, controle de acessos e relatórios para decidir rápido.' },
];

export type SiteSection = { id: string; type: string; [key: string]: unknown };
export type SitePageSeed = {
  slug: string; kind: string; title: string; eyebrow?: string; headline?: string; subheadline?: string;
  seoTitle?: string; seoDescription?: string; content: { sections: SiteSection[]; [key: string]: unknown };
};

const home = {
  slug: 'home', kind: 'HOME', title: 'Sistema de gestão para restaurantes', eyebrow: 'RM Restaurant Evolution',
  headline: 'O sistema que faz o seu restaurante vender mais e perder menos.',
  subheadline: 'Pedidos, salão, cozinha, delivery, caixa, estoque, financeiro e inteligência em uma única plataforma. Implantação acompanhada e suporte de quem entende de restaurante.',
  seoTitle: 'RM Restaurant — Sistema de gestão completo para restaurantes, pizzarias e hamburguerias',
  seoDescription: 'Gerencie pedidos, delivery, mesas, cozinha, marketing, caixa e indicadores do seu restaurante em uma única plataforma. Planos para pequenos, médios e grandes estabelecimentos.',
  content: {
    sections: [
      { id: 'hero', type: 'hero', eyebrow: 'RM Restaurant Evolution', headline: 'O sistema que faz o seu restaurante vender mais e perder menos.', body: 'Pedidos, salão, cozinha, delivery, caixa, estoque, financeiro e inteligência em uma única plataforma. Implantação acompanhada e suporte especializado.', primaryCta: { label: 'Conhecer os planos', href: '/planos' }, secondaryCta: { label: 'Solicitar demonstração', href: '/demonstracao' }, highlights: ['Operação completa', 'Vendedor IA no WhatsApp', 'Delivery próprio', 'Sem fidelidade'] },
      { id: 'stats', type: 'stats', items: [{ value: '100%', label: 'Gestão em nuvem' }, { value: '7 dias', label: 'Para começar a operar' }, { value: 'Sem fidelidade', label: 'Cancele quando quiser' }, { value: 'LGPD', label: 'Dados protegidos por empresa' }] },
      { id: 'modules', type: 'modules', title: 'Um sistema para toda a operação', body: 'Cada módulo resolve uma parte do dia a dia e conversa com os demais. Ative o que o seu restaurante precisa agora.', cta: { label: 'Ver módulos e recursos', href: '/modulos' } },
      { id: 'ai', type: 'feature-split', title: 'Vendedor IA que atende no WhatsApp, agiliza pedidos e responde na hora.', body: 'Ele entende o cardápio, monta pedidos com adicionais, calcula múltiplos itens e encaminha o pedido direto para o painel. Seu cliente não espera e o salão não perde tempo.', bullets: ['Atende 24 horas com respostas no seu tom', 'Monta pedidos por texto, áudio e cardápio digital', 'Encaminha para a cozinha e o caixa sem digitação manual', 'Você acompanha conversas e resultados no painel'], cta: { label: 'Conhecer o RM Vendedor IA', href: '/ia' } },
      { id: 'management', type: 'features', title: 'Controle em tempo real, do primeiro pedido ao lucro do mês', body: 'Veja vendas por canal, margem dos produtos, estoque e caixa sem depender de planilhas.', items: [{ title: 'PDV e comandas', body: 'Agilidade no salão e no balcão com divisão de contas e múltiplas formas de pagamento.' }, { title: 'KDS na cozinha', body: 'Pedidos organizados por setor, alertas de atraso e baixa automática de estoque.' }, { title: 'Delivery integrado', body: 'Site próprio, WhatsApp e acompanhamento de entregas com endereço e taxa.' }, { title: 'Financeiro e lucro', body: 'DRE simples, custos por porção e margem real de cada item do cardápio.' }, { title: 'Marketing inteligente', body: 'Campanhas, promoções e mensagens automáticas para clientes do seu restaurante.' }, { title: 'Acesso por permissão', body: 'Cada funcionário vê apenas o que precisa, com trilha de auditoria.' }] },
      { id: 'segments', type: 'segments', title: 'Feito para o seu tipo de operação', body: 'Configurações e fluxos ajustados para cada segmento gastronômico.' },
      { id: 'cta', type: 'cta', title: 'Pronto para modernizar seu restaurante?', body: 'Escolha o plano ideal, contrate on-line e receba acompanhamento na implantação.', cta: { label: 'Ver planos e preços', href: '/planos' }, secondaryCta: { label: 'Falar com especialista', href: '/contato' } },
    ],
  },
};

const simplesPage = (seed: SitePageSeed) => seed;

export const DEFAULT_PAGES: SitePageSeed[] = [
  home,
  simplesPage({
    slug: 'recursos', kind: 'FEATURES', title: 'Recursos para a operação completa', eyebrow: 'Recursos',
    headline: 'Da comanda ao indicador: tudo o que o seu restaurante precisa para operar melhor.',
    subheadline: 'Módulos integrados que compartilham os mesmos dados de produtos, clientes, estoque e financeiro.',
    seoTitle: 'Recursos do RM Restaurant — PDV, delivery, estoque, financeiro e mais',
    seoDescription: 'Conheça os recursos do RM Restaurant: PDV, mesas, KDS, delivery, estoque, financeiro, marketing, vendedor IA e relatórios gerenciais.',
    content: { sections: [
      { id: 'features', type: 'features', title: 'Tudo conectado, sem retrabalho', items: [
        { title: 'Frente de caixa e comandas', body: 'Venda em balcão, mesa e retirada com pagamentos no Pix, cartão e dinheiro, sangria, suprimento e fechamento.' },
        { title: 'Salão e QR Code', body: 'Cliente escaneia, vê o cardápio e faz o pedido; a cozinha recebe e o caixa acompanha.' },
        { title: 'Cozinha (KDS)', body: 'Fila por setor com tempos e alertas para pedidos atrasados.' },
        { title: 'Delivery e WhatsApp', body: 'Cardápio on-line próprio, pedidos por WhatsApp com Vendedor IA e gestão de entregadores.' },
        { title: 'Estoque e fichas técnicas', body: 'Baixa automática pelos pedidos, custo por porção, alertas de mínimo e movimentações.' },
        { title: 'Financeiro e DRE', body: 'Contas a pagar e receber, formas de pagamento, repasses de maquininha e lucro líquido.' },
        { title: 'Clientes e fidelidade', body: 'Histórico de consumo, aniversários, campanhas segmentadas e promoções.' },
        { title: 'Impressão automatizada', body: 'Impressoras de cozinha, bar e caixa com agente de impressão local.' },
        { title: 'Equipe e permissões', body: 'Cargos, pontos de acesso e registros de auditoria de cada ação.' },
        { title: 'Multiunidades', body: 'Gestão individual por unidade e visão consolidada para redes.' },
      ] },
      { id: 'cta', type: 'cta', title: 'Veja tudo funcionando no seu cardápio', body: 'Agende uma demonstração guiada com um especialista.', cta: { label: 'Ver planos', href: '/planos' }, secondaryCta: { label: 'Solicitar demonstração', href: '/demonstracao' } },
    ] },
  }),
  simplesPage({
    slug: 'ia', kind: 'AI', title: 'RM Vendedor IA', eyebrow: 'Inteligência artificial',
    headline: 'Seu vendedor incansável no WhatsApp.',
    subheadline: 'Atende, entende, monta pedidos e entrega para a cozinha sem deixar o cliente esperando.',
    seoTitle: 'RM Vendedor IA — atendimento e pedidos por WhatsApp com inteligência artificial',
    seoDescription: 'Vendedor IA do RM Restaurant: entende cardápio, adicionais e múltiplos itens, responde dúvidas e envia pedidos direto para o sistema.',
    content: { sections: [
      { id: 'ai-features', type: 'features', title: 'Atendimento que vende e organiza', items: [
        { title: 'Cardápio no contexto', body: 'Responder com base nos produtos, preços e opções ativos do seu cardápio.' },
        { title: 'Pedido em linguagem natural', body: '"Quero 2 calabresas grandes e 1 refrigerante" vira um pedido estruturado.' },
        { title: 'Troca de opções', body: 'Entende pedidos de troca de sabor ou acompanhamento sem confundir o item.' },
        { title: 'Transferência inteligente', body: 'Chama um atendente humano quando o cliente pede ou a situação exige.' },
        { title: 'Múltiplos canais', body: 'No WhatsApp oficial e no canal local, com histórico no painel.' },
        { title: 'Acompanhamento', body: 'Informa status do pedido e mantém o consumidor atualizado.' },
      ] },
      { id: 'cta', type: 'cta', title: 'Quer ver o Vendedor IA conversando?', body: 'Solicite uma demonstração e envie um pedido de teste.', cta: { label: 'Solicitar demonstração', href: '/demonstracao' }, secondaryCta: { label: 'Conhecer os planos', href: '/planos' } },
    ] },
  }),
  simplesPage({
    slug: 'modulos', kind: 'MODULES', title: 'Módulos e recursos', eyebrow: 'Módulos',
    headline: 'Ative apenas os módulos que o seu restaurante precisa.',
    subheadline: 'O catálogo de módulos abaixo é carregado do painel administrativo e mostra o que cada plano inclui.',
    seoTitle: 'Módulos do RM Restaurant — catálogo completo de gestão',
    seoDescription: 'Catálogo real de módulos do RM Restaurant, integrado aos planos publicados pela administração.',
    content: { sections: [
      { id: 'modules-live', type: 'module-catalog', title: 'Catálogo de módulos', body: 'Consulte o que está incluído em cada plano ou disponível como adicional.' },
      { id: 'cta', type: 'cta', title: 'Monte a combinação ideal', body: 'Compare os planos e escolha a configuração do seu restaurante.', cta: { label: 'Comparar planos', href: '/planos' }, secondaryCta: { label: 'Tirar dúvidas', href: '/faq' } },
    ] },
  }),
  simplesPage({
    slug: 'planos', kind: 'PRICING', title: 'Planos e preços', eyebrow: 'Planos',
    headline: 'Escolha o plano do tamanho da sua operação.',
    subheadline: 'Valores mensais e taxa de implantação publicados pela administração do RM Restaurant. Contratação imediata após a confirmação do pagamento.',
    seoTitle: 'Planos e preços RM Restaurant',
    seoDescription: 'Planos RM Start, Professional, Evolution e Enterprise com mensalidade, implantação e módulos explicados.',
    content: { sections: [
      { id: 'plans-live', type: 'plan-pricing', title: 'Planos publicados' },
      { id: 'faq-short', type: 'faq', title: 'Dúvidas frequentes', items: [
        { q: 'Existe fidelidade?', a: 'Os planos são mensais e podem ser cancelados a qualquer momento, conforme o contrato.' },
        { q: 'A taxa de implantação é obrigatória?', a: 'A taxa corresponde ao serviço de configuração e treinamento da sua empresa, e varia conforme o plano contratado.' },
        { q: 'Como funciona o pagamento?', a: 'Escolha Pix, boleto ou cartão no checkout. O acesso é liberado automaticamente após a confirmação do provedor de pagamento.' },
      ] },
    ] },
  }),
  simplesPage({
    slug: 'faq', kind: 'FAQ', title: 'Perguntas frequentes', eyebrow: 'FAQ', headline: 'Tudo o que você precisa saber antes de começar.', subheadline: 'Do primeiro contato à operação diária.',
    seoTitle: 'Perguntas frequentes — RM Restaurant', seoDescription: 'Respostas sobre implantação, planos, pagamentos, segurança e cancelamento do RM Restaurant.',
    content: { sections: [
      { id: 'faq', type: 'faq', items: [
        { q: 'Quanto tempo leva para começar a usar?', a: 'Com o catálogo cadastrado, o sistema pode começar a operar em poucos dias. A equipe de implantação acompanha a configuração inicial.' },
        { q: 'Preciso de internet muito rápida?', a: 'O sistema roda no navegador e em dispositivos móveis. Funciona bem em conexões comuns e é otimizado para o dia a dia do restaurante.' },
        { q: 'Meus dados ficam seguros?', a: 'Sim. Os dados são isolados por empresa, armazenados em servidores na nuvem com criptografia e seguem a LGPD.' },
        { q: 'Can I usar em mais de uma unidade?', a: 'Sim, planos com múltiplas unidades permitem gestão separada e visão consolidada.' },
        { q: 'Como funciona o cancelamento?', a: 'Cancele pelo painel ou com o suporte. O acesso permanece até o fim do período já pago.' },
      ] },
    ] },
  }),
  simplesPage({
    slug: 'contato', kind: 'CONTACT', title: 'Fale com a equipe RM Restaurant', eyebrow: 'Contato', headline: 'Vamos entender a sua operação?', subheadline: 'Envie uma mensagem e retornamos no horário comercial.',
    seoTitle: 'Contato — RM Restaurant', seoDescription: 'Fale com o time do RM Restaurant para tirar dúvidas, pedir uma demonstração ou negociar seu plano.',
    content: { sections: [{ id: 'contact', type: 'contact', title: 'Enviar mensagem', body: 'Conte o tamanho do seu restaurante e o que mais incomoda hoje.' }] },
  }),
  simplesPage({
    slug: 'demonstracao', kind: 'DEMO', title: 'Solicitar demonstração', eyebrow: 'Demonstração', headline: 'Veja o RM Restaurant no seu contexto.', subheadline: 'Escolha o melhor dia e horário. Um especialista mostra o sistema usando exemplos do seu segmento.',
    seoTitle: 'Solicitar demonstração — RM Restaurant', seoDescription: 'Agende uma demonstração gratuita do RM Restaurant, com apresentação dos módulos e do Vendedor IA.',
    content: { sections: [{ id: 'demo', type: 'demo-form', title: 'Agendar demonstração', body: 'Preencha os dados e avisaremos sobre a confirmação.' }] },
  }),
  simplesPage({
    slug: 'privacidade', kind: 'PRIVACY', title: 'Política de privacidade', eyebrow: 'LGPD', headline: 'Sua privacidade e os seus dados.', subheadline: 'Como coletamos, usamos e protegemos as informações no site e no sistema.',
    seoTitle: 'Política de privacidade — RM Restaurant', seoDescription: 'Política de privacidade e proteção de dados do RM Restaurant, em conformidade com a LGPD.',
    content: { sections: [{ id: 'text', type: 'rich-text', items: [
      { title: 'Dados coletados', body: 'Coletamos os dados fornecidos por você em formulários de contato, demonstração e contratação, como nome, empresa, e-mail, telefone e dados de faturamento.' },
      { title: 'Uso das informações', body: 'Os dados são usados para atender solicitações, criar e personalizar campeanhas comerciais, emitir cobranças e cumprir obrigações legais.' },
      { title: 'Compartilhamento', body: 'Compartilhamos apenas com prestadores necessários à operação, como meio de pagamento e infraestrutura em nuvem, sempre com contrato e finalidade definidos.' },
      { title: 'Seus direitos', body: 'Você pode solicitar acesso, correção ou exclusão dos seus dados pelo e-mail de privacidade informado nos canais de contato.' },
    ] }] },
  }),
  simplesPage({
    slug: 'termos', kind: 'TERMS', title: 'Termos de uso', eyebrow: 'Contrato', headline: 'Termos e condições de contratação.', subheadline: 'Regras para contratação, pagamento, uso e cancelamento dos planos RM Restaurant.',
    seoTitle: 'Termos de uso — RM Restaurant', seoDescription: 'Termos e condições de uso e contratação do RM Restaurant.',
    content: { sections: [{ id: 'text', type: 'rich-text', items: [
      { title: 'Contratação', body: 'Ao concluir o checkout, você declara estar autorizado a contratar em nome da empresa informada e aceita o plano, os valores e as condições apresentados.' },
      { title: 'Pagamento e liberação', body: 'O ambiente é liberado somente após a confirmação do pagamento pelo provedor. Mensalidades são renovadas conforme o período contratado.' },
      { title: 'Cancelamento', body: 'O cancelamento pode ser solicitado a qualquer momento, permanecendo o acesso até o fim do período já pago, respeitadas as condições contratuais.' },
      { title: 'Uso aceitável', body: 'É proibido usar o sistema para atividades ilícitas ou tentar acessar dados de outras empresas.' },
    ] }] },
  }),
  ...SEGMENTS.map(segment => ({
    slug: `segmentos/${segment.slug}`, kind: 'SEGMENT', title: `Sistema para ${segment.name}`, eyebrow: segment.eyebrow, headline: segment.headline, subheadline: segment.subheadline,
    seoTitle: `${segment.eyebrow}: ${segment.name} | RM Restaurant`, seoDescription: segment.subheadline,
    content: { segment: segment.slug, sections: [
      { id: 'segment-hero', type: 'segment-hero', segment: segment.slug },
      { id: 'features', type: 'features', title: 'O que o seu ${negocio} ganha com o RM Restaurant', items: [
        { title: 'Cardápio digital e pedidos rápidos', body: 'Site próprio, QR Code nas mesas e pedidos pelo WhatsApp com Vendedor IA.' },
        { title: 'Cozinha organizada', body: 'KDS com fila por setor e alertas de atraso para não perder o ponto.' },
        { title: 'Caixa e financeiro no controle', body: 'Fechamento por turno, formas de pagamento e relatório de lucro diário.' },
        { title: 'Estoque sem surpresa', body: 'Baixa automática por ficha técnica e alerta de insumos em falta.' },
      ] },
      { id: 'cta', type: 'cta', title: `Modernize a gestão da sua operação de ${segment.name.toLowerCase()}`, body: 'Contrate on-line ou fale com um especialista.', cta: { label: 'Ver planos', href: '/planos' }, secondaryCta: { label: 'Solicitar demonstração', href: '/demonstracao' } },
    ] },
  })),
];

export const DEFAULT_SETTINGS: Record<string, { group: string; value: Record<string, unknown> }> = {
  general: { group: 'general', value: { brandName: 'RM Restaurant', tagline: 'Tecnologia para restaurantes que querem crescer.', email: 'contato@rmrestaurant.com.br', phone: '(11) 4000-0000', whatsapp: '(11) 90000-0000', address: 'São Paulo — SP', supportHours: 'Segunda a sexta, 8h às 18h' } },
  seo: { group: 'seo', value: { siteTitle: 'RM Restaurant — Sistema de gestão para restaurantes', siteDescription: 'Sistema completo para restaurantes: PDV, delivery, estoque, financeiro, Vendedor IA e marketing. Planos para todos os portes.', keywords: ['sistema para restaurante', 'software para pizzaria', 'gestão de delivery', 'PDV restaurante'], canonicalUrl: 'https://www.rmrestaurant.com.br', ogImage: '' } },
  analytics: { group: 'analytics', value: { ga4Id: '', gtmId: '', metaPixelId: '', googleAdsConversionId: '', searchConsoleVerification: '' } },
  checkout: { group: 'checkout', value: { termsVersion: '2026.12', retryDays: [1, 3, 5], graceDays: 5, autoSuspend: true, defaultProvider: 'ASAAS', maxInstallment: 1 } },
  marketing: { group: 'marketing', value: { monthlyBudgetCap: 0, currency: 'BRL' } },
};

export type ProviderDefinition = {
  key: string; name: string; description: string; docsUrl: string; implemented: boolean;
  methods: string[]; capabilities: string[]; requiredFields: { key: string; label: string; secret?: boolean }[];
  sandboxUrl?: string; productionUrl?: string; webhookHint: string;
};

export const PAYMENT_PROVIDERS: ProviderDefinition[] = [
  { key: 'ASAAS', name: 'Asaas', description: 'Pix, boleto e cartão com webhook de confirmação.', docsUrl: 'https://docs.asaas.com/', implemented: true, methods: ['PIX', 'BOLETO', 'CREDIT_CARD'], capabilities: ['pix', 'boleto', 'credit_card', 'webhook', 'recurring', 'sandbox'], requiredFields: [{ key: 'apiKey', label: 'API Key', secret: true }, { key: 'webhookToken', label: 'Token do webhook (asaas-access-token)', secret: true }], sandboxUrl: 'https://sandbox.asaas.com/api/v3', productionUrl: 'https://api.asaas.com/v3', webhookHint: 'Cadastre a URL https://<api>/api/v1/site/webhooks/asaas e informe o mesmo token em asaas-access-token.' },
  { key: 'FBANK', name: 'FBank', description: 'Cobrança Pix e boleto — estrutura pronta, aguarda credenciais e homologação.', docsUrl: '', implemented: false, methods: ['PIX', 'BOLETO'], capabilities: ['pix', 'boleto', 'webhook_pending'], requiredFields: [{ key: 'clientId', label: 'Client ID' }, { key: 'clientSecret', label: 'Client Secret', secret: true }, { key: 'certificate', label: 'Certificado (PEM)', secret: true }], webhookHint: 'Aguardando documentação e credenciais do provedor.' },
  { key: 'SICREDI', name: 'Sicredi', description: 'Pix e boleto via API cooperativa — aguarda credenciais e homologação.', docsUrl: '', implemented: false, methods: ['PIX', 'BOLETO'], capabilities: ['pix', 'boleto', 'webhook_pending'], requiredFields: [{ key: 'clientId', label: 'Client ID' }, { key: 'clientSecret', label: 'Client Secret', secret: true }, { key: 'certificate', label: 'Certificado A1 (PEM)', secret: true }, { key: 'cooperativa', label: 'Cooperativa' }, { key: 'posto', label: 'Posto de atendimento' }], webhookHint: 'Aguardando acesso homologado da cooperativa.' },
  { key: 'BANCO_DO_BRASIL', name: 'Banco do Brasil', description: 'Pix e boleto — aguarda credenciais e homologação.', docsUrl: '', implemented: false, methods: ['PIX', 'BOLETO'], capabilities: ['pix', 'boleto', 'webhook_pending'], requiredFields: [{ key: 'clientId', label: 'Client ID' }, { key: 'clientSecret', label: 'Client Secret', secret: true }, { key: 'certificate', label: 'Certificado (PEM)', secret: true }, { key: 'agencia', label: 'Agência' }, { key: 'conta', label: 'Conta' }], webhookHint: 'Aguardando acesso homologado do banco.' },
  { key: 'CORA', name: 'Cora', description: 'Pix e boleto — aguarda credenciais e homologação.', docsUrl: '', implemented: false, methods: ['PIX', 'BOLETO'], capabilities: ['pix', 'boleto', 'webhook_pending'], requiredFields: [{ key: 'apiKey', label: 'API Key', secret: true }, { key: 'certificate', label: 'Certificado (PEM)', secret: true }], webhookHint: 'Aguardando credenciais da conta digital.' },
  { key: 'BANCO_INTER', name: 'Banco Inter', description: 'Pix e boleto — aguarda credenciais e homologação.', docsUrl: '', implemented: false, methods: ['PIX', 'BOLETO'], capabilities: ['pix', 'boleto', 'webhook_pending'], requiredFields: [{ key: 'clientId', label: 'Client ID' }, { key: 'clientSecret', label: 'Client Secret', secret: true }, { key: 'certificate', label: 'Certificado (PEM)', secret: true }, { key: 'conta', label: 'Conta corrente' }], webhookHint: 'Aguardando credenciais da conta PJ.' },
];

export const PAYMENT_METHODS = [
  { key: 'PIX', label: 'Pix' },
  { key: 'BOLETO', label: 'Boleto' },
  { key: 'CREDIT_CARD', label: 'Cartão de crédito' },
];

export const MARKETING_CHANNELS = [
  { key: 'INSTAGRAM', label: 'Instagram' },
  { key: 'FACEBOOK', label: 'Facebook' },
  { key: 'META_ADS', label: 'Meta Ads' },
  { key: 'GOOGLE_ADS', label: 'Google Ads' },
  { key: 'GOOGLE_ANALYTICS', label: 'Google Analytics' },
  { key: 'GOOGLE_SEARCH_CONSOLE', label: 'Google Search Console' },
  { key: 'EMAIL', label: 'E-mail' },
  { key: 'WHATSAPP', label: 'WhatsApp' },
  { key: 'ORGANIC', label: 'Busca orgânica / SEO' },
];

export const MARKETING_INTEGRATIONS = [
  { provider: 'META_ADS', label: 'Meta Ads', fields: [{ key: 'accessToken', label: 'Access Token', secret: true }, { key: 'adAccountId', label: 'ID da conta de anúncios' }, { key: 'pixelId', label: 'Pixel ID' }] },
  { provider: 'INSTAGRAM', label: 'Instagram', fields: [{ key: 'accessToken', label: 'Access Token', secret: true }, { key: 'businessAccountId', label: 'ID da conta profissional' }] },
  { provider: 'FACEBOOK', label: 'Facebook', fields: [{ key: 'accessToken', label: 'Access Token', secret: true }, { key: 'pageId', label: 'ID da página' }] },
  { provider: 'GOOGLE_ADS', label: 'Google Ads', fields: [{ key: 'developerToken', label: 'Developer token', secret: true }, { key: 'clientId', label: 'Client ID' }, { key: 'refreshToken', label: 'Refresh token', secret: true }, { key: 'customerId', label: 'ID da conta' }, { key: 'conversionId', label: 'ID de conversão' }] },
  { provider: 'GOOGLE_ANALYTICS', label: 'Google Analytics', fields: [{ key: 'measurementId', label: 'Measurement ID (G-XXXX)' }, { key: 'apiSecret', label: 'API Secret (Measurement Protocol)', secret: true }] },
  { provider: 'GOOGLE_SEARCH_CONSOLE', label: 'Google Search Console', fields: [{ key: 'verificationToken', label: 'Token de verificação HTML' }, { key: 'siteUrl', label: 'URL da propriedade' }] },
];

// Configuracao comercial inicial sugerida (editavel no Admin; nao representa preco homologado).
export const INITIAL_PLANS = [
  { key: 'rm-start', name: 'RM START', headline: 'Para quem está começando a organizar a operação', description: 'Essencial para sair das planilhas e controlar vendas, caixa e cardápio em um só lugar.', displayOrder: 1, activationFee: 590, monthly: 199.9, annual: 1999, maxUnits: 1, maxUsers: 5, trialDays: 0, benefits: ['PDV e comandas', 'Cardápio digital e QR Code', 'Controle de caixa', 'Cadastro de produtos e clientes', 'Relatórios básicos de vendas', 'Suporte por WhatsApp em horário comercial'], modules: ['pos', 'tables', 'financial', 'reports'] },
  { key: 'rm-professional', name: 'RM PROFESSIONAL', headline: 'Para restaurantes que querem crescer no delivery', description: 'Inclui delivery próprio, cozinha integrada e ferramentas de relacionamento com o cliente.', displayOrder: 2, activationFee: 990, monthly: 299.9, annual: 2999, maxUnits: 1, maxUsers: 15, trialDays: 0, highlight: 'Mais escolhido', benefits: ['Tudo do RM START', 'Delivery e cardápio on-line próprio', 'Cozinha integrada (KDS)', 'Estoque com baixa automática', 'Clientes, fidelidade e aniversários', 'Impressão de pedidos na cozinha', 'Relatórios gerenciais'], modules: ['pos', 'tables', 'financial', 'reports', 'delivery', 'kds', 'printing', 'inventory'] },
  { key: 'rm-evolution', name: 'RM EVOLUTION', headline: 'Gestão completa com IA e inteligência de vendas', description: 'Para operações que querem automatizar atendimento, reduzir desperdício e enxergar lucro por produto.', displayOrder: 3, activationFee: 1490, monthly: 399.9, annual: 3999, maxUnits: 2, maxUsers: 30, trialDays: 0, benefits: ['Tudo do RM PROFESSIONAL', 'RM Vendedor IA no WhatsApp', 'RM Comunicação 360°', 'Inteligência de vendas e margem por produto', 'Gestão de lucro e custos por porção', 'Marketing e promoções inteligentes', 'Até 2 unidades'], modules: ['pos', 'tables', 'financial', 'reports', 'delivery', 'kds', 'printing', 'inventory', 'whatsapp', 'wa-seller', 'marketing', 'intelligence', 'profit'] },
  { key: 'rm-enterprise', name: 'RM ENTERPRISE', headline: 'Para redes e operações de alto volume', description: 'Múltiplas unidades, integrações avançadas, controles fiscais e acompanhamento dedicado.', displayOrder: 4, activationFee: 2490, monthly: 699.9, annual: 6999, maxUnits: 10, maxUsers: 100, trialDays: 0, benefits: ['Tudo do RM EVOLUTION', 'Até 10 unidades', 'Visão consolidada da rede', 'Integrações bancárias e TEF disponíveis', 'Recursos fiscais disponíveis', 'Automações comerciais avançadas', 'Atendimento prioritário na implantação'], modules: ['pos', 'tables', 'financial', 'reports', 'delivery', 'kds', 'printing', 'inventory', 'whatsapp', 'wa-seller', 'marketing', 'intelligence', 'profit', 'fiscal', 'integrations', 'network', 'employees', 'wa-marketing', 'wa-campaigns', 'wa-reports', 'command-center'] },
];

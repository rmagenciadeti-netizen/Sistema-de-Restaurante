'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { nowIso } = require('./db');
const { hashPassword } = require('./lib/crypto');
const { ensureDir } = require('./config');

const DEFAULT_SETTINGS = {
  empresa: JSON.stringify({
    razao_social: 'RM AGÊNCIA DE TI',
    nome_fantasia: 'RM Agência de TI',
    cnpj: '',
    ie: '',
    endereco: '',
    cidade: '',
    estado: '',
    cep: '',
    telefone: '',
    email: '',
    site: '',
    responsavel: '',
    representacao: 'Representante comercial do Guappo ERP (TiApps Tecnologia)',
  }),
  operacao: JSON.stringify({
    dia_vencimento: 10,
    multa_percentual: 2,
    juros_percentual_mes: 1,
    dias_negociacao_padrao: 30,
    hora_inicio_cobranca: '08:00',
    hora_fim_cobranca: '18:00',
    envio_automatico_habilitado: false,
    backup_manter: 10,
  }),
  whatsapp: JSON.stringify({ base_url: '', session: 'rm-gestao', configured: false }),
  smtp: JSON.stringify({ host: '', port: 587, secure: false, user: '', from: '', configured: false }),
  botao_pix: JSON.stringify({ chave_pix: '' }),
};

const DEFAULT_TEMPLATES = [
  {
    key: 'lembrete_antecipado',
    name: 'Lembrete de vencimento (antecipado)',
    channel: 'whatsapp',
    subject: null,
    body: 'Olá, [NOME]! Tudo bem? 😊\n\nPassando para lembrar que a mensalidade [COMPETENCIA] de [VALOR] vence em [VENCIMENTO].\n\n[LINHA_DIGITAVEL]\n\nQualquer dúvida, estamos à disposição.\n[EMPRESA]',
  },
  {
    key: 'vencimento_hoje',
    name: 'Vencimento no dia',
    channel: 'whatsapp',
    subject: null,
    body: 'Olá, [NOME]! Hoje ([VENCIMENTO]) é o vencimento da mensalidade [COMPETENCIA] no valor de [VALOR].\n\nCaso já tenha pago, desconsidere e envie o comprovante para confirmarmos.\n\nLinha digitável:\n[LINHA_DIGITAVEL]\n\n[EMPRESA]',
  },
  {
    key: 'atraso',
    name: 'Aviso de atraso',
    channel: 'whatsapp',
    subject: null,
    body: 'Olá, [NOME]. Identificamos que a mensalidade [COMPETENCIA] de [VALOR], com vencimento em [VENCIMENTO], está em aberto há [DIAS] dia(s).\n\nPara regularizar, use a linha digitável:\n[LINHA_DIGITAVEL]\n\nSe já pagou, envie o comprovante. Podemos negociar um parcelamento se precisar.\n[EMPRESA]',
  },
  {
    key: 'boleto_emitido',
    name: 'Envio de boleto',
    channel: 'whatsapp',
    subject: null,
    body: 'Olá, [NOME]! Segue o boleto referente à competência [COMPETENCIA], no valor de [VALOR], vencimento [VENCIMENTO].\n\nNúmero do boleto: [BOLETO_NUMERO]\nLinha digitável: [LINHA_DIGITAVEL]\n\n[EMPRESA]',
  },
  {
    key: 'confirmacao_pagamento',
    name: 'Confirmação de pagamento',
    channel: 'whatsapp',
    subject: null,
    body: 'Olá, [NOME]! Confirmamos o recebimento de [VALOR] referente à competência [COMPETENCIA]. Obrigado!\n\n[EMPRESA]',
  },
  {
    key: 'negociacao',
    name: 'Proposta de negociação',
    channel: 'whatsapp',
    subject: null,
    body: 'Olá, [NOME]. Sobre os débitos em aberto no valor total de [VALOR], podemos parcelar conforme combinado. Responda esta mensagem para formalizarmos.\n\n[EMPRESA]',
  },
  {
    key: 'email_boleto',
    name: 'E-mail: envio de boleto',
    channel: 'email',
    subject: 'Boleto [COMPETENCIA] — [EMPRESA]',
    body: 'Olá, [NOME].\n\nSegue o boleto da competência [COMPETENCIA], valor [VALOR], vencimento [VENCIMENTO].\n\nNúmero do boleto: [BOLETO_NUMERO]\nLinha digitável: [LINHA_DIGITAVEL]\n\nAtenciosamente,\n[EMPRESA]',
  },
  {
    key: 'email_lembrete',
    name: 'E-mail: lembrete de vencimento',
    channel: 'email',
    subject: 'Lembrete: mensalidade [COMPETENCIA] vence em [VENCIMENTO]',
    body: 'Olá, [NOME].\n\nLembramos que a mensalidade [COMPETENCIA] de [VALOR] vence em [VENCIMENTO].\n\nLinha digitável:\n[LINHA_DIGITAVEL]\n\nAtenciosamente,\n[EMPRESA]',
  },
  {
    key: 'email_atraso',
    name: 'E-mail: aviso de atraso',
    channel: 'email',
    subject: 'Mensalidade [COMPETENCIA] em aberto — [EMPRESA]',
    body: 'Olá, [NOME].\n\nA mensalidade [COMPETENCIA] de [VALOR], vencida em [VENCIMENTO], segue em aberto há [DIAS] dia(s).\n\nLinha digitável:\n[LINHA_DIGITAVEL]\n\nAtenciosamente,\n[EMPRESA]',
  },
  {
    key: 'email_contrato',
    name: 'E-mail: envio de contrato',
    channel: 'email',
    subject: 'Contrato [CONTRATO] — [EMPRESA]',
    body: 'Olá, [NOME].\n\nSegue o contrato [CONTRATO] para sua conferência e assinatura.\n\nAtenciosamente,\n[EMPRESA]',
  },
];

const DEFAULT_RULES = [
  { event: 'pre_due', label: 'Lembrete pré-vencimento (2 dias antes)', offset_days: -2, template_key: 'lembrete_antecipado', channel: 'whatsapp' },
  { event: 'due', label: 'Aviso no dia do vencimento', offset_days: 0, template_key: 'vencimento_hoje', channel: 'whatsapp' },
  { event: 'overdue', label: 'Aviso de atraso (2 dias após)', offset_days: 2, template_key: 'atraso', channel: 'whatsapp' },
  { event: 'overdue', label: 'Aviso de atraso (7 dias após)', offset_days: 7, template_key: 'atraso', channel: 'email' },
];

const DEFAULT_CLIENTS_TEMPLATE = {
  name: 'Contrato padrão — Representação Guappo ERP',
  title: 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE REPRESENTAÇÃO COMERCIAL E LICENCIAMENTO DE SOFTWARE',
  body: `CONTRATO Nº {{contrato.numero}}

CONTRATADA: {{empresa.razao_social}}, inscrita no CNPJ nº {{empresa.cnpj}}, com sede em {{empresa.endereco}}, neste ato representada na forma de seus atos constitutivos.

CONTRATADO(A): {{cliente.razao_social}}, inscrita no CNPJ/CPF nº {{cliente.cpf_cnpj}}, com endereço em {{cliente.endereco_completo}}, neste ato representada por {{cliente.responsavel}}.

As partes acima qualificadas têm entre si justo e contratado o presente contrato, que se regerá pelas cláusulas seguintes:

CLÁUSULA 1ª — DO OBJETO
O presente contrato tem por objeto a prestação de serviços de representação comercial e licenciamento de uso dos módulos do sistema Guappo ERP (TiApps Tecnologia) relacionados a seguir:
{{modulos}}

CLÁUSULA 2ª — DO VALOR E FORMA DE PAGAMENTO
Pela prestação dos serviços, o(a) CONTRATADO(A) pagará à CONTRATADA o valor mensal de {{valor_mensal}} ({{valor_mensal_extenso}}), com vencimento todo dia {{dia_vencimento}} de cada mês, mediante boleto bancário ou PIX enviado pela CONTRATADA.
{{condicoes_especiais}}

CLÁUSULA 3ª — DO PRAZO
O presente contrato tem prazo de vigência de {{prazo}} meses, com início em {{data_inicio}} e término previsto em {{data_fim}}, renovável automaticamente por iguais e sucessivos períodos, salvo manifestação em contrário de qualquer das partes com antecedência mínima de 30 (trinta) dias.

CLÁUSULA 4ª — DAS OBRIGAÇÕES DA CONTRATADA
4.1. Disponibilizar o acesso aos módulos contratados e prestar suporte e orientação de uso.
4.2. Emitir os boletos e comunicar eventuais reajustes com antecedência mínima de 30 (trinta) dias.
4.3. Manter sigilo sobre as informações do(da) CONTRATADO(A).

CLÁUSULA 5ª — DAS OBRIGAÇÕES DO(A) CONTRATADO(A)
5.1. Efetuar os pagamentos nas datas de vencimento.
5.2. Fornecer informações corretas e manter seus dados cadastrais atualizados.
5.3. Utilizar o sistema conforme a legislação vigente e as condições de licenciamento do Guappo ERP.

CLÁUSULA 6ª — DO REAJUSTE
Os valores poderão ser reajustados anualmente pela variação do IPCA/IGP-M ou índice que vier a substituí-los, ou por negociação entre as partes, mediante comunicação prévia de 30 (trinta) dias.

CLÁUSULA 7ª — DA RESCISÃO
O presente contrato poderá ser rescindido por qualquer das partes mediante aviso prévio de 30 (trinta) dias, sem prejuízo das mensalidades vencidas e vincendas do período de aviso.

CLÁUSULA 8ª — DA LGPD E CONFIDENCIALIDADE
As partes se comprometem a tratar os dados pessoais compartilhados exclusivamente para a execução deste contrato, nos termos da Lei nº 13.709/2018 (LGPD).

CLÁUSULA 9ª — DO FORO
Fica eleito o foro da comarca de {{cidade}} para dirimir quaisquer controvérsias oriundas deste contrato.

{{clausulas}}

E, por estarem justas e contratadas, as partes assinam o presente instrumento em 2 (duas) vias de igual teor.

{{cidade}}, {{data_assinatura}}.


____________________________________________
{{empresa.razao_social}} — CONTRATADA


____________________________________________
{{cliente.razao_social}} — CONTRATADO(A)`,
};

const DEFAULT_CLAUSES = [
  { category: 'Comercial', title: 'SLA de suporte', body: 'CLÁUSULA — DO SUPORTE\nA CONTRATADA prestará suporte remoto aos usuários do(a) CONTRATADO(A) em dias úteis, das 08h às 18h, por WhatsApp, e-mail ou telefone, com prazo de resposta de até 1 (um) dia útil.' },
  { category: 'Comercial', title: 'Treinamento de implantação', body: 'CLÁUSULA — DO TREINAMENTO\nA CONTRATADA disponibilizará treinamento de implantação do sistema aos usuários indicados pelo(a) CONTRATADO(A), em ambiente remoto, conforme cronograma acordado entre as partes.' },
  { category: 'Financeiro', title: 'Pagamento em atraso (multa e juros)', body: 'CLÁUSULA — DA MORA\nO atraso no pagamento sujeitará o(a) CONTRATADO(A) a multa de 2% (dois por cento) sobre o valor em atraso, acrescida de juros de mora de 1% (um por cento) ao mês, calculados pro rata die.' },
  { category: 'Financeiro', title: 'Suspensão do serviço por inadimplência', body: 'CLÁUSULA — DA SUSPENSÃO\nDecorridos 15 (quinze) dias do vencimento sem pagamento, a CONTRATADA poderá suspender o acesso aos módulos até a regularização, sem prejuízo da cobrança dos valores devidos.' },
  { category: 'Operacional', title: 'Uso de dados e backups', body: 'CLÁUSULA — DOS DADOS\nO sistema é disponibilizado em nuvem e os dados lançados pelo(a) CONTRATADO(A) são de sua titularidade. A CONTRATADA realiza rotinas de backup conforme sua política de segurança.' },
  { category: 'Operacional', title: 'Sigilo', body: 'CLÁUSULA — DO SIGILO\nAs partes obrigam-se a manter em sigilo as informações comerciais, técnicas e financeiras a que tiverem acesso em razão deste contrato, durante sua vigência e por 2 (dois) anos após seu término.' },
  { category: 'Jurídico', title: 'Rescisão imotivada', body: 'CLÁUSULA — DA RESCISÃO\nQualquer das partes poderá rescindir o presente contrato sem justa causa, mediante aviso prévio por escrito de 30 (trinta) dias, arcando o(a) CONTRATADO(A) com as mensalidades vencidas e vincendas até o término do aviso.' },
  { category: 'Jurídico', title: 'Foro de eleição', body: 'CLÁUSULA — DO FORO\nAs partes elegem o foro da comarca de {{cidade}} para dirimir eventuais litígios, com renúncia a qualquer outro, por mais privilegiado que seja.' },
];

const DEFAULT_BANKS = [
  {
    code: 'cora',
    name: 'Cora PJ',
    priority: 1,
    base_url: 'https://matls-clients.api.cora.com.br',
    notes: 'Cora PJ — Integração Direta (mTLS) ou Parceria Cora (partners.cora.com.br). OAuth: POST {base}/oauth/token; boleto registrado: POST {base}/v2/invoices. Status: aguardando credenciais/homologação.',
  },
  {
    code: 'inter',
    name: 'Banco Inter PJ',
    priority: 2,
    base_url: 'https://cdpj.partners.bancointer.com.br',
    notes: 'Banco Inter — OAuth client_credentials: POST {base}/oauth/v2/token; cobrança: POST {base}/cobranca/v3/cobrancas; consulta: GET /cobranca/v3/cobrancas/{codigoSolicitacao}; cancelamento: POST /cobranca/v3/cobrancas/{codigoSolicitacao}/cancelar; PDF: GET .../pdf. Requer certificado mTLS.',
  },
  {
    code: 'sicoob',
    name: 'Sicoob',
    priority: 3,
    base_url: 'https://api.sicoob.com.br',
    notes: 'Sicoob — API Cobrança Bancária v3 (OAuth no portal developers.sicoob.com.br; endpoints configuráveis). Status: aguardando credenciais/homologação.',
  },
  {
    code: 'sicredi',
    name: 'Sicredi',
    priority: 4,
    base_url: 'https://api-parceiro.sicredi.com.br',
    notes: 'Sicredi — API Cobrança (OAuth + x-api-key; endpoints configuráveis). Status: aguardando credenciais/homologação.',
  },
];

const DEFAULT_MODULES = [
  ['PDV — Ponto de Venda', 'Frente de caixa para vendas no balcão.'],
  ['Gestão de Estoque', 'Controle de entradas, saídas, inventário e custo médio.'],
  ['Financeiro', 'Contas a pagar e receber, fluxo de caixa e conciliação.'],
  ['Fiscal', 'Emissão de NFC-e, NFe e SPED.'],
  ['Cardápio Digital', 'Cardápio online com QR Code na mesa.'],
  ['Delivery', 'Gestão de pedidos de entrega e integração com aplicativos.'],
  ['CRM', 'Cadastro de clientes, histórico e campanhas.'],
  ['Relatórios Gerenciais', 'Dashboards e relatórios de vendas, margem e estoque.'],
  ['Integração iFood', 'Sincronização de pedidos e cardápio com o iFood.'],
  ['Mesas e Comandas', 'Controle de mesas, comandas e divisão de contas.'],
  ['App do Cliente', 'Aplicativo próprio do estabelecimento para pedidos.'],
  ['Multi-loja', 'Gestão centralizada de várias unidades.'],
];

function seed(db) {
  const now = nowIso();
  const setIfMissing = db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) setIfMissing.run(k, v, now);

  const insertTpl = db.prepare('INSERT OR IGNORE INTO message_templates (key, name, channel, subject, body, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)');
  for (const t of DEFAULT_TEMPLATES) insertTpl.run(t.key, t.name, t.channel, t.subject, t.body, now, now);

  const ruleCount = db.prepare('SELECT COUNT(*) AS n FROM charge_rules').get().n;
  if (ruleCount === 0) {
    const ins = db.prepare('INSERT INTO charge_rules (event, label, offset_days, template_key, channel, enabled, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)');
    for (const r of DEFAULT_RULES) ins.run(r.event, r.label, r.offset_days, r.template_key, r.channel, now);
  }

  const tplCount = db.prepare('SELECT COUNT(*) AS n FROM contract_templates').get().n;
  const clauseCount = db.prepare('SELECT COUNT(*) AS n FROM clauses').get().n;
  if (tplCount === 0) {
    db.prepare('INSERT INTO contract_templates (name, title, body, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(DEFAULT_CLIENTS_TEMPLATE.name, DEFAULT_CLIENTS_TEMPLATE.title, DEFAULT_CLIENTS_TEMPLATE.body, now, now);
  }
  if (clauseCount === 0) {
    const ins = db.prepare('INSERT INTO clauses (category, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
    for (const c of DEFAULT_CLAUSES) ins.run(c.category, c.title, c.body, now, now);
  }

  const bankCount = db.prepare('SELECT COUNT(*) AS n FROM banks').get().n;
  if (bankCount === 0) {
    const ins = db.prepare('INSERT INTO banks (code, name, priority, base_url, notes, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const b of DEFAULT_BANKS) ins.run(b.code, b.name, b.priority, b.base_url, b.notes, 'nao_configurado', now, now);
  }

  const prodCount = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  if (prodCount === 0) {
    const prod = db.prepare('INSERT INTO products (name, description, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)')
      .run('Guappo ERP', 'Sistema de gestão para bares, restaurantes e food service — representação RM Agência de TI (TiApps Tecnologia).', now, now);
    const productId = Number(prod.lastInsertRowid);
    const insMod = db.prepare('INSERT OR IGNORE INTO modules (product_id, name, description, default_value, active, created_at, updated_at) VALUES (?, ?, ?, 0, 1, ?, ?)');
    for (const [name, desc] of DEFAULT_MODULES) insMod.run(productId, name, desc, now, now);
  }

  const accCount = db.prepare('SELECT COUNT(*) AS n FROM bank_accounts').get().n;
  if (accCount === 0) {
    db.prepare("INSERT INTO bank_accounts (name, kind, active, created_at) VALUES ('Caixa', 'caixa', 1, ?)").run(now);
  }

  // Usuário administrador inicial (sem dados fabricados: senha vem de env ou é gerada e exibida uma única vez).
  const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (userCount === 0) {
    const username = process.env.RM_GESTAO_ADMIN_USER || 'admin';
    let password = process.env.RM_GESTAO_ADMIN_PASSWORD;
    let generated = false;
    if (!password) {
      password = crypto.randomBytes(9).toString('base64url');
      generated = true;
    }
    const adminEmail = process.env.RM_GESTAO_ADMIN_EMAIL || (username.includes('@') ? username : 'rmagenciadeti@gmail.com');
    db.prepare('INSERT INTO users (username, name, email, password_hash, role, active, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?)')
      .run(username, 'Administrador', adminEmail, hashPassword(password), 'admin', now);
    if (generated) {
      const dbFile = db.prepare('PRAGMA database_list').get()?.file || '';
      if (!dbFile) {
        console.log(`[rm-gestao] Usuário administrador criado: ${username} (banco em memória; defina RM_GESTAO_ADMIN_PASSWORD para uma senha conhecida).`);
      } else {
        const dir = path.dirname(dbFile);
        try {
          ensureDir(dir);
          const target = path.join(dir, 'admin-inicial.txt');
          fs.writeFileSync(target, `Usuário: ${username}\nSenha inicial: ${password}\n\nAltere a senha no primeiro acesso (Configurações > Usuários).\n`, { mode: 0o600 });
          console.log(`[rm-gestao] Usuário administrador criado: ${username}. Senha inicial gravada em ${target}`);
        } catch (err) {
          console.log(`[rm-gestao] Usuário administrador criado: ${username} / senha inicial: ${password}`);
        }
      }
    }
  }
}

module.exports = { seed, DEFAULT_SETTINGS, DEFAULT_TEMPLATES, DEFAULT_RULES, DEFAULT_BANKS, DEFAULT_CLIENTS_TEMPLATE, DEFAULT_CLAUSES };

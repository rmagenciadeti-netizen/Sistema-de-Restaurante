import http from 'node:http';
import https from 'node:https';
import type { BankProviderConfig } from '@prisma/client';
import { prisma } from './prisma';
import { openWith, sealWith } from './secret-box';

// Central de Credenciamento Bancário. Cada instituição tem o seu próprio conjunto de serviços e de campos de
// credencial (nada é compartilhado entre instituições). Os valores ficam selados por tenant + instituição +
// serviço + ambiente e nunca são devolvidos pela API — apenas as chaves configuradas e o estado do teste.

export type BankEnvironment = 'HOMOLOGATION' | 'PRODUCTION';
export const BANK_ENVIRONMENTS: readonly BankEnvironment[] = ['HOMOLOGATION', 'PRODUCTION'];

export type BankServiceKey = 'accounts' | 'balance' | 'statement' | 'pix' | 'boleto' | 'dda' | 'charges' | 'payments' | 'webhooks';

export const BANK_SERVICE_LABELS: Record<BankServiceKey, string> = {
  accounts: 'Contas PJ',
  balance: 'Saldo',
  statement: 'Extrato',
  pix: 'Pix PJ',
  boleto: 'Boletos (emissão, consulta e baixa)',
  dda: 'DDA',
  charges: 'Cobranças',
  payments: 'Pagamentos',
  webhooks: 'Webhooks',
};

export const BANK_OPERATION_KEYS = ['statement', 'pix_statement', 'balance', 'pix', 'boleto', 'dda', 'charges', 'payments', 'reconciliation'] as const;
export type BankOperationKey = (typeof BANK_OPERATION_KEYS)[number];
export const BANK_OPERATION_LABELS: Record<BankOperationKey, string> = {
  statement: 'Extrato bancário',
  pix_statement: 'Extrato Pix',
  balance: 'Saldo',
  pix: 'Pix (cobrança e recebimento)',
  boleto: 'Boletos',
  dda: 'DDA',
  charges: 'Cobranças',
  payments: 'Pagamentos',
  reconciliation: 'Conciliação bancária',
};

export type CredentialFieldType = 'text' | 'password' | 'url' | 'textarea' | 'file';
export type CredentialFieldGroup = 'credenciamento' | 'certificado' | 'aplicativo' | 'conta' | 'endpoints' | 'webhook';
export type CredentialFieldDef = {
  key: string;
  label: string;
  type: CredentialFieldType;
  required: boolean;
  secret?: boolean;
  maxLength: number;
  format?: 'base64';
  accept?: string[];
  maxBytes?: number;
  fileKind?: 'pkcs12';
  placeholder?: string;
  help?: string;
  defaultValue?: string;
  defaultValueByEnvironment?: Partial<Record<BankEnvironment, string>>;
  group?: CredentialFieldGroup;
  example?: string;
  requiredIn?: BankEnvironment[];
  allowSpaces?: boolean;
};

export type BankServiceAuth = 'OAUTH2' | 'BEARER' | 'API_KEY';

export type BankServiceDef = {
  key: BankServiceKey;
  label: string;
  description: string;
  auth: BankServiceAuth;
  grantType?: 'client_credentials' | 'password';
  headerName?: string;
  docsUrl?: string | null;
  fields: CredentialFieldDef[];
};

export type BankResearch = {
  portal: string | null;
  authentication: string;
  credentials: string[];
  products: string[];
  certificates: string;
  webhooks: string;
  environments: string;
  openPoints: string | null;
  sources: { label: string; url: string }[];
};

export type BankCredentialInstitution = {
  slug: string;
  label: string;
  documentation: string | null;
  officialSite: string | null;
  research: BankResearch | null;
  services: BankServiceDef[];
};

export type BankCredentialStatus = 'NOT_CONFIGURED' | 'INCOMPLETE' | 'NOT_TESTED' | 'TEST_OK' | 'TEST_FAILED';

export const BANK_CREDENTIALS_ENV = ['BANK_CREDENTIALS_ENCRYPTION_KEY', 'INTEGRATION_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY'];
export const bankCredentialPurpose = (tenantId: string, institution: string, service: string, environment: BankEnvironment) =>
  `bank-credentials:${tenantId}:${institution}:${service}:${environment}`;

const textField = (key: string, label: string, options: Partial<CredentialFieldDef> = {}): CredentialFieldDef => ({
  key, label, type: 'text', required: false, maxLength: 120, group: 'conta', ...options,
});

const endpointField = (
  key: string,
  label: string,
  defaults: { prod?: string; homolog?: string; placeholder?: string },
  help: string,
): CredentialFieldDef => ({
  key, label, type: 'url', required: true, maxLength: 500, group: 'endpoints',
  placeholder: defaults.placeholder ?? 'https://...',
  ...(defaults.prod ? { defaultValue: defaults.prod } : {}),
  ...(defaults.prod || defaults.homolog ? {
    defaultValueByEnvironment: {
      ...(defaults.homolog ? { HOMOLOGATION: defaults.homolog } : {}),
      ...(defaults.prod ? { PRODUCTION: defaults.prod } : {}),
    },
  } : {}),
  help,
});

const certPfxField = (help?: string): CredentialFieldDef => ({
  key: 'certificatePfx', label: 'Certificado digital A1 (.pfx/.p12)', type: 'file', required: true, secret: true,
  maxLength: 20000, format: 'base64', accept: ['.pfx', '.p12'], maxBytes: 512 * 1024, fileKind: 'pkcs12', group: 'certificado',
  example: 'Arquivo .pfx/.p12 exportado com a chave privada',
  help: help ?? 'Certificado ICP-Brasil A1 com o CNPJ do estabelecimento, usado na autenticação mútua (mTLS). Selecione o arquivo .pfx/.p12 exportado; o servidor lê e valida o certificado, sem conversão manual para base64.',
});

const certPasswordField = (): CredentialFieldDef => ({
  key: 'certificatePassword', label: 'Senha do certificado digital', type: 'password', required: true, secret: true,
  maxLength: 200, group: 'certificado', help: 'Senha definida na exportação do certificado A1. Fica selada e nunca retorna para a tela.',
});

const webhookSecretField: CredentialFieldDef = {
  key: 'webhookSecret', label: 'Segredo de validação do webhook', type: 'password', required: false, secret: true,
  maxLength: 500, group: 'webhook', help: 'Usado para conferir a assinatura das notificações recebidas da instituição.',
};

type OAuthProfile = {
  tokenUrl?: { prod?: string; homolog?: string; placeholder?: string };
  apiUrl?: { prod?: string; homolog?: string; placeholder?: string };
  certHelp?: string;
  docsUrl?: string | null;
  extras?: Partial<Record<BankServiceKey, CredentialFieldDef[]>>;
};

const oauth2Service = (key: BankServiceKey, profile: OAuthProfile): BankServiceDef => {
  const fields: CredentialFieldDef[] = [
    { key: 'clientId', label: 'Client ID (ID do aplicativo PJ)', type: 'text', required: true, maxLength: 200, group: 'credenciamento', help: 'Identificador do aplicativo PJ criado no portal do desenvolvedor da instituição para esta empresa.' },
    { key: 'clientSecret', label: 'Client Secret (senha do aplicativo)', type: 'password', required: true, secret: true, maxLength: 500, group: 'credenciamento', help: 'Senha do aplicativo PJ gerada junto com o Client ID; fica selada e nunca volta para a tela.' },
    ...(profile.extras?.[key] ?? []),
    certPfxField(profile.certHelp),
    certPasswordField(),
    endpointField('tokenUrl', 'URL do token OAuth2', profile.tokenUrl ?? {}, 'Endpoint de token OAuth2 do ambiente selecionado (homologação ou produção), conforme a documentação oficial da instituição.'),
    endpointField('apiUrl', 'URL base da API', profile.apiUrl ?? {}, 'URL base da API deste serviço no ambiente selecionado, conforme a documentação oficial da instituição.'),
  ];
  if (key === 'webhooks' && !fields.some(item => item.key === 'webhookSecret')) fields.push(webhookSecretField);
  return {
    key, label: BANK_SERVICE_LABELS[key], description: BANK_DESCRIPTIONS[key],
    auth: 'OAUTH2', grantType: 'client_credentials', docsUrl: profile.docsUrl ?? null, fields,
  };
};

type BearerProfile = {
  apiUrl?: string;
  apiUrlPlaceholder?: string;
  probePath?: string;
  tokenLabel?: string;
  tokenHelp?: string;
  auth?: 'BEARER' | 'API_KEY';
  headerName?: string;
  extras?: CredentialFieldDef[];
  webhookExtraRequired?: boolean;
};

const bearerService = (key: BankServiceKey, profile: BearerProfile = {}): BankServiceDef => {
  const fields: CredentialFieldDef[] = [
    {
      key: 'accessToken', label: profile.tokenLabel ?? 'Access Token da conta PJ', type: 'password', required: true, secret: true,
      maxLength: 1000, group: 'credenciamento',
      help: profile.tokenHelp ?? 'Token de produção da conta PJ gerado no painel de desenvolvedor da instituição.',
    },
    endpointField('apiUrl', 'URL base da API', { prod: profile.apiUrl, placeholder: profile.apiUrlPlaceholder }, 'URL base da API documentada pela instituição para o ambiente de produção.'),
    {
      key: 'probePath', label: 'Caminho de teste autenticado (GET)', type: 'text', required: false, maxLength: 200,
      group: 'endpoints', ...(profile.probePath ? { defaultValue: profile.probePath } : {}),
      help: 'Caminho consultado pelo teste de conexão para validar o token (ex.: /users/me).',
    },
    ...(profile.extras ?? []),
  ];
  if (key === 'webhooks' && !fields.some(item => item.key === 'webhookSecret')) {
    fields.push(profile.webhookExtraRequired ? { ...webhookSecretField, required: true } : webhookSecretField);
  }
  return {
    key, label: BANK_SERVICE_LABELS[key], description: BANK_DESCRIPTIONS[key],
    auth: profile.auth ?? 'BEARER', ...(profile.headerName ? { headerName: profile.headerName } : {}), fields,
  };
};

const cresolBoletoFields: CredentialFieldDef[] = [
  { key: 'username', label: 'Usuário do portal de cobrança Cresol', type: 'text', required: true, maxLength: 200, group: 'credenciamento', help: 'O mesmo usuário de cobranca.cresol.coop.br, com a API de cobrança liberada pelo gerente.' },
  { key: 'password', label: 'Senha do portal de cobrança Cresol', type: 'password', required: true, secret: true, maxLength: 500, group: 'credenciamento', help: 'Senha do portal de cobrança. Fica selada e nunca retorna para a tela.' },
  { key: 'clientId', label: 'ID do cliente (Client ID)', type: 'text', required: true, maxLength: 200, group: 'credenciamento' },
  { key: 'clientSecret', label: 'Chave de acesso (Client Secret)', type: 'password', required: true, secret: true, maxLength: 500, group: 'credenciamento' },
  { key: 'agreementNumber', label: 'Número do convênio de cobrança', type: 'text', required: false, maxLength: 60, help: 'Convênio liberado pela cooperativa para emissão de boletos.' },
  { key: 'wallet', label: 'Carteira de cobrança', type: 'text', required: false, maxLength: 10, defaultValue: '09', help: 'Carteira padrão 09 (cobrança com registro).' },
  { key: 'tokenUrl', label: 'URL do token OAuth2', type: 'url', required: true, maxLength: 500, placeholder: 'https://auth-dev.governarti.com.br/auth/realms/cresol/protocol/openid-connect/token', help: 'Endpoint de token do ambiente informado pela Cresol (homologação/dev ou produção).' },
  { key: 'apiUrl', label: 'URL base da API', type: 'url', required: true, maxLength: 500, placeholder: 'https://api-dev.governarti.com.br/', help: 'URL base da API Cresol Cobrança Integrada no ambiente correspondente.' },
];

const BANK_SERVICE_KEYS: BankServiceKey[] = ['accounts', 'balance', 'statement', 'pix', 'boleto', 'dda', 'charges', 'payments', 'webhooks'];
const BANK_DESCRIPTIONS: Record<BankServiceKey, string> = {
  accounts: 'Consulta das contas PJ e dados da conta para os fluxos automáticos.',
  balance: 'Consulta de saldo da conta selecionada para a operação.',
  statement: 'Extrato bancário da conta selecionada (lançamentos separados por conta).',
  pix: 'Cobrança e recebimento via Pix PJ, incluindo consulta e devolução conforme a instituição.',
  boleto: 'Emissão, consulta, baixa e pagamento de boletos conforme o convênio liberado.',
  dda: 'Consulta de boletos e débitos automáticos (DDA) para a conciliação.',
  charges: 'Criação e consulta de cobranças (Pix, boleto e cartão conforme a instituição).',
  payments: 'Pagamentos a fornecedores quando autorizados pela instituição.',
  webhooks: 'Recebimento de notificações da instituição e validação da assinatura.',
};

const pixKeyField = (): CredentialFieldDef => textField('chavePix', 'Chave Pix da conta PJ', {
  maxLength: 120, placeholder: 'CNPJ, e-mail, telefone ou chave aleatória',
  help: 'Chave Pix vinculada à conta PJ no banco, usada nas cobranças e conciliação de recebimentos.',
});

const accountIdentityFields = (required: boolean): CredentialFieldDef[] => [
  textField('agency', 'Agência', { required, maxLength: 10, placeholder: '0000', help: 'Número da agência da conta PJ (com zero à esquerda quando o banco exigir).' }),
  textField('account', 'Conta corrente', { required, maxLength: 30, help: 'Número da conta corrente PJ, sem o dígito verificador.' }),
  textField('accountDigit', 'Dígito da conta', { required, maxLength: 3, help: 'Dígito verificador da conta corrente PJ.' }),
];

const boletoBeneficiary = (label: string, help: string, required = true): CredentialFieldDef =>
  textField('beneficiaryCode', label, { required, maxLength: 30, help });

const ALL_BANK_SERVICES = BANK_SERVICE_KEYS;

// ---- Perfis individuais por instituição (credenciais, endpoints e campos de negócio exigidos por serviço) ----

const sicrediProfile = (key: BankServiceKey): BankServiceDef => {
  const pixEndpoints = key === 'pix'
    ? { tokenUrl: { prod: 'https://api-pix.sicredi.com.br/oauth/token', homolog: 'https://api-pix-h.sicredi.com.br/oauth/token' }, apiUrl: { prod: 'https://api-pix.sicredi.com.br', homolog: 'https://api-pix-h.sicredi.com.br' } }
    : {};
  const cooperativa = textField('cooperativa', 'Código da cooperativa', { required: true, maxLength: 10, help: 'Número da cooperativa Sicredi do estabelecimento, sem dígito.' });
  const cedente = textField('cedente', 'Código do cedente/beneficiário', { required: true, maxLength: 15, help: 'Código do beneficiário liberado pela cooperativa para a carteira de cobrança.' });
  return oauth2Service(key, {
    ...pixEndpoints,
    docsUrl: 'https://developers.sicredi.com.br',
    certHelp: 'Certificado A1 do CNPJ (e-CNPJ) usado na autenticação mútua (mTLS) exigida pela API Sicredi.',
    extras: {
      boleto: [
        cooperativa,
        textField('posto', 'Código do posto de atendimento (PA)', { required: true, maxLength: 10, help: 'Código do posto de atendimento da conta PJ na cooperativa.' }),
        cedente,
        textField('cnpjBeneficiario', 'CNPJ do beneficiário', { maxLength: 18, placeholder: '00.000.000/0000-00', help: 'CNPJ da empresa titular da conta de cobrança, quando solicitado pela API de boleto.' }),
      ],
      charges: [cooperativa, cedente],
      dda: [cooperativa, cedente],
      accounts: [cooperativa, textField('contaCorrente', 'Conta corrente PJ', { maxLength: 30, help: 'Conta corrente PJ usada nas consultas de conta.' })],
      pix: [pixKeyField()],
    },
  });
};

const sicoobExtras: Partial<Record<BankServiceKey, CredentialFieldDef[]>> = {
  boleto: [
    textField('numeroCliente', 'Número do cliente (cooperado)', { required: true, maxLength: 20, help: 'Número do cliente Sicoob da empresa (aparece no extrato e no portal Sicoob).' }),
    textField('numeroContaCorrente', 'Número da conta corrente', { required: true, maxLength: 20, help: 'Número da conta corrente PJ na cooperativa, sem dígito.' }),
    textField('cooperativa', 'Código da cooperativa', { maxLength: 10, help: 'Número da cooperativa, quando solicitado no convênio de cobrança.' }),
    textField('modalidade', 'Modalidade de cobrança', { maxLength: 5, help: 'Modalidade do convênio de cobrança liberada para a cooperativa.' }),
  ],
  charges: [
    textField('numeroCliente', 'Número do cliente (cooperado)', { required: true, maxLength: 20 }),
    textField('numeroContaCorrente', 'Número da conta corrente', { required: true, maxLength: 20 }),
  ],
  dda: [
    textField('numeroCliente', 'Número do cliente (cooperado)', { required: true, maxLength: 20 }),
    textField('numeroContaCorrente', 'Número da conta corrente', { required: true, maxLength: 20 }),
  ],
  accounts: [textField('numeroContaCorrente', 'Número da conta corrente', { required: true, maxLength: 20 }), textField('numeroCliente', 'Número do cliente (cooperado)', { maxLength: 20 })],
  balance: [textField('numeroContaCorrente', 'Número da conta corrente', { required: true, maxLength: 20 }), textField('numeroCliente', 'Número do cliente (cooperado)', { maxLength: 20 })],
  statement: [textField('numeroContaCorrente', 'Número da conta corrente', { required: true, maxLength: 20 }), textField('numeroCliente', 'Número do cliente (cooperado)', { maxLength: 20 })],
};

const bbAppKey = () => textField('appKey', 'Chave do aplicativo (gw-dev-app-key)', {
  type: 'password', secret: true, required: true, maxLength: 200, group: 'aplicativo',
  help: 'Chave gerada ao criar a aplicação no Portal do Desenvolvedor do Banco do Brasil; vai no header gw-dev-app-key das chamadas. Fica selada e nunca retorna para a tela.',
});

const bbProfile = (key: BankServiceKey): BankServiceDef => oauth2Service(key, {
  tokenUrl: { prod: 'https://oauth.bb.com.br/oauth/token', homolog: 'https://oauth.sandbox.bb.com.br/oauth/token' },
  docsUrl: 'https://developers.bb.com.br',
  certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, exigido pelo Banco do Brasil em todas as APIs PJ.',
  extras: {
    accounts: [bbAppKey(), ...accountIdentityFields(false)],
    balance: [bbAppKey(), ...accountIdentityFields(false)],
    statement: [bbAppKey(), ...accountIdentityFields(false)],
    pix: [bbAppKey(), pixKeyField()],
    dda: [bbAppKey(), textField('convenio', 'Número do convênio', { maxLength: 10, help: 'Convênio de cobrança vinculado ao DDA, quando exigido.' })],
    charges: [bbAppKey(), textField('convenio', 'Número do convênio de cobrança', { required: true, maxLength: 10, help: 'Convênio de cobrança liberado pelo gerente no Banco do Brasil.' })],
    payments: [bbAppKey()],
    boleto: [
      bbAppKey(),
      textField('convenio', 'Número do convênio de cobrança', { required: true, maxLength: 10, help: 'Número do convênio de cobrança (até 7 dígitos) liberado no Banco do Brasil.' }),
      textField('carteira', 'Carteira de cobrança', { required: true, maxLength: 4, defaultValue: '17', help: 'Carteira liberada no convênio (ex.: 17).' }),
      textField('variacao', 'Variação da carteira', { required: true, maxLength: 5, defaultValue: '019', help: 'Código de variação da carteira (3 dígitos, ex.: 019).' }),
      textField('modalidade', 'Modalidade de cobrança', { required: true, maxLength: 4, defaultValue: '04', help: 'Modalidade do convênio de cobrança (ex.: 04, 05, 06, 08).' }),
    ],
  },
});

const caixaProfile = (key: BankServiceKey): BankServiceDef => oauth2Service(key, {
  docsUrl: 'https://developers.caixa.gov.br',
  certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, exigido nas APIs da Caixa.',
  extras: {
    boleto: [
      boletoBeneficiary('Código do beneficiário (6 dígitos)', 'Código do beneficiário CAIXA liberado para o convênio SIGCB.'),
      textField('modalidade', 'Modalidade de cobrança', { required: true, maxLength: 3, placeholder: '1, 2, 4 ou 5', help: 'Modalidade SIGCB: 1 (registrada), 2 (sem registro), 4 (carnê) ou 5 (sem registro informatizado).' }),
      textField('beneficiaryDigit', 'Dígito verificador do beneficiário', { maxLength: 3, help: 'Dígito verificador do código do beneficiário, quando informado no convênio.' }),
    ],
    charges: [
      boletoBeneficiary('Código do beneficiário (6 dígitos)', 'Código do beneficiário CAIXA liberado para o convênio SIGCB.'),
      textField('modalidade', 'Modalidade de cobrança', { required: true, maxLength: 3, placeholder: '1, 2, 4 ou 5' }),
    ],
    dda: [boletoBeneficiary('Código do beneficiário (6 dígitos)', 'Código do beneficiário usado na consulta de títulos.', false)],
    accounts: accountIdentityFields(false),
    balance: accountIdentityFields(false),
    statement: accountIdentityFields(false),
    pix: [pixKeyField()],
  },
});

const itauApiKey = () => textField('apiKey', 'API Key (x-itau-apikey)', {
  type: 'password', secret: true, maxLength: 200, group: 'aplicativo',
  help: 'Chave do aplicativo enviada no header x-itau-apikey nas APIs Itaú que a exigem; preencha conforme o portal do desenvolvedor. Fica selada e nunca retorna para a tela.',
});

const itauProfile = (key: BankServiceKey): BankServiceDef => oauth2Service(key, {
  docsUrl: 'https://developer.itau.com.br',
  certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS. Se o Itaú emitir certificado dinâmico para o aplicativo, use o arquivo fornecido pelo banco.',
  extras: {
    boleto: [
      itauApiKey(),
      ...accountIdentityFields(true),
      textField('wallet', 'Carteira de cobrança', { required: true, maxLength: 10, help: 'Carteira de cobrança liberada no convênio Itaú (ex.: 109, 175, 198).' }),
      boletoBeneficiary('Código do beneficiário/cedente', 'Código do beneficiário, quando diferente do informado no convênio.', false),
    ],
    charges: [itauApiKey(), ...accountIdentityFields(true), textField('wallet', 'Carteira de cobrança', { maxLength: 10 })],
    accounts: [itauApiKey(), ...accountIdentityFields(true)],
    balance: [itauApiKey(), ...accountIdentityFields(true)],
    statement: [itauApiKey(), ...accountIdentityFields(true)],
    dda: [itauApiKey()],
    pix: [itauApiKey(), pixKeyField()],
    payments: [itauApiKey()],
  },
});

const bradescoProfile = (key: BankServiceKey): BankServiceDef => oauth2Service(key, {
  docsUrl: 'https://developers.bradesco.com.br',
  certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, exigido no fluxo OAuth2 do Bradesco.',
  extras: {
    boleto: [
      boletoBeneficiary('Código do beneficiário (5 dígitos)', 'Código do beneficiário Bradesco liberado para a conta PJ.'),
      textField('wallet', 'Carteira de cobrança', { required: true, maxLength: 5, help: 'Carteira de cobrança liberada no convênio (ex.: 09, 17, 18).' }),
      ...accountIdentityFields(false),
    ],
    charges: [boletoBeneficiary('Código do beneficiário (5 dígitos)', 'Código do beneficiário Bradesco liberado para a conta PJ.'), textField('wallet', 'Carteira de cobrança', { maxLength: 5 })],
    dda: [boletoBeneficiary('Código do beneficiário (5 dígitos)', 'Código do beneficiário usado na consulta de títulos.', false)],
    accounts: accountIdentityFields(false),
    balance: accountIdentityFields(false),
    statement: accountIdentityFields(false),
    pix: [pixKeyField()],
  },
});

const santanderApplicationKey = () => textField('applicationKey', 'X-Application-Key', {
  type: 'password', secret: true, required: true, maxLength: 200, group: 'aplicativo',
  help: 'Chave da aplicação gerada no portal do desenvolvedor Santander; enviada no header X-Application-Key junto ao token OAuth2. Fica selada e nunca retorna para a tela.',
});

const santanderProfile = (key: BankServiceKey): BankServiceDef => {
  const workspace = (required: boolean) => textField('workspace', 'Código do workspace de cobrança', {
    required, maxLength: 30, help: 'Workspace de cobrança (ambiente do convênio) informado pelo Santander para a empresa.',
  });
  return oauth2Service(key, {
    docsUrl: 'https://developer.santander.com.br',
    certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, usado junto com o X-Application-Key.',
    extras: {
      accounts: [santanderApplicationKey(), ...accountIdentityFields(false)],
      balance: [santanderApplicationKey(), ...accountIdentityFields(false)],
      statement: [santanderApplicationKey(), ...accountIdentityFields(false)],
      pix: [santanderApplicationKey(), pixKeyField()],
      dda: [santanderApplicationKey(), workspace(false)],
      charges: [santanderApplicationKey(), workspace(true)],
      payments: [santanderApplicationKey()],
      boleto: [
        santanderApplicationKey(),
        workspace(true),
        boletoBeneficiary('Código do beneficiário/convênio', 'Código do beneficiário com dígito verificador, conforme o convênio de cobrança.'),
      ],
    },
  });
};

const interProfile = (key: BankServiceKey): BankServiceDef => {
  const account = textField('accountNumber', 'Conta corrente PJ (com dígito)', {
    required: true, maxLength: 30, placeholder: '1234567', help: 'Número da conta corrente PJ usada nas APIs do Inter Empresas; compõe o caminho das requisições.',
  });
  const scopes = textField('scopes', 'Escopos liberados no aplicativo', {
    maxLength: 500, group: 'aplicativo', allowSpaces: true, placeholder: 'boleto-cobranca.write pix.write extrato.read saldo.read',
    help: 'Escopos marcados ao criar o aplicativo no portal Inter Empresas; o token só acessa o que estiver liberado.',
  });
  return oauth2Service(key, {
    tokenUrl: { prod: 'https://cdpj.partners.bancointer.com.br/oauth/v2/token', homolog: 'https://cdpj-sandbox.partners.bancointer.com.br/oauth/v2/token' },
    apiUrl: { prod: 'https://cdpj.partners.bancointer.com.br', homolog: 'https://cdpj-sandbox.partners.bancointer.com.br' },
    docsUrl: 'https://developers.inter.co',
    certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, obrigatório nas APIs do Inter Empresas.',
    extras: {
      accounts: [account, scopes],
      balance: [account, scopes],
      statement: [account, scopes],
      pix: [account, scopes, pixKeyField()],
      charges: [account, scopes],
      payments: [account, scopes],
      dda: [scopes],
      boleto: [account, scopes, textField('cnpjBeneficiario', 'CNPJ do beneficiário', { maxLength: 18, placeholder: '00.000.000/0000-00', help: 'CNPJ da empresa beneficiária dos boletos, quando solicitado.' })],
    },
  });
};

const c6Profile = (key: BankServiceKey): BankServiceDef => oauth2Service(key, {
  docsUrl: 'https://developers.c6bank.com.br',
  certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, usado no fluxo OAuth2 do C6 Bank.',
  extras: {
    accounts: accountIdentityFields(false),
    balance: accountIdentityFields(false),
    statement: accountIdentityFields(false),
    pix: [pixKeyField()],
    boleto: [boletoBeneficiary('Código do beneficiário/convênio', 'Código do beneficiário liberado pelo C6 para o produto de cobrança.')],
    charges: [boletoBeneficiary('Código do beneficiário/convênio', 'Código do beneficiário liberado pelo C6 para o produto de cobrança.')],
  },
});

const btgProfile = (key: BankServiceKey): BankServiceDef => oauth2Service(key, {
  docsUrl: 'https://developers.btgpactual.com',
  certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, exigido nas APIs do BTG Pactual Empresas.',
  extras: {
    accounts: accountIdentityFields(false),
    balance: accountIdentityFields(false),
    statement: accountIdentityFields(false),
    pix: [pixKeyField()],
    boleto: [boletoBeneficiary('Código do beneficiário', 'Código do beneficiário liberado pelo BTG para emissão de boletos.')],
  },
});

const mercadopagoExtras = (key: BankServiceKey): CredentialFieldDef[] => [
  textField('collectorId', 'User ID / Collector ID da conta PJ', { maxLength: 60, help: 'ID numérico da conta vendedora Mercado Pago (aparece no painel de credenciais do aplicativo).' }),
  textField('applicationId', 'Application ID (Client ID da aplicação)', { maxLength: 120, group: 'credenciamento', help: 'Client ID da aplicação criada no Mercado Pago Developers (necessário em fluxos OAuth).' }),
  { key: 'clientSecret', label: 'Client Secret da aplicação', type: 'password', required: false, secret: true, maxLength: 500, group: 'credenciamento', help: 'Secret da aplicação Mercado Pago, usado em fluxos OAuth de terceiros.' },
  textField('publicKey', 'Public Key (chave pública)', { maxLength: 200, group: 'aplicativo', help: 'Chave pública do aplicativo para inicializar o checkout no navegador.' }),
  ...(key === 'webhooks' ? [{
    key: 'webhookSecret', label: 'Chave secreta de assinatura do webhook (x-signature)', type: 'password' as const, required: true, secret: true,
    maxLength: 500, group: 'webhook' as const, help: 'Chave secreta exibida nas notificações do Mercado Pago; usada para validar o header x-signature.',
  }] : []),
];

const pagbankExtras: CredentialFieldDef[] = [
  textField('accountEmail', 'E-mail da conta PagBank PJ', { maxLength: 200, help: 'E-mail cadastrado na conta PJ usada na integração (conferência de conciliação).' }),
  { key: 'applicationKey', label: 'Application Key (quando exigida)', type: 'password', required: false, secret: true, maxLength: 500, group: 'aplicativo', help: 'Chave adicional da aplicação, quando o portal PagBank exigir para o produto contratado.' },
];

const institution = (
  slug: string,
  label: string,
  documentation: string | null,
  services: BankServiceDef[],
  meta: { officialSite?: string | null; research?: BankResearch | null } = {},
): BankCredentialInstitution => ({
  slug, label, documentation,
  officialSite: meta.officialSite ?? null,
  research: meta.research ?? (documentation ? {
    portal: documentation,
    authentication: 'OAuth2 client_credentials + certificado digital A1 (mTLS) com escopos por produto.',
    credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado'],
    products: services.map(service => BANK_SERVICE_LABELS[service.key]),
    certificates: 'Certificado digital A1 (e-CNPJ) para autenticação mútua.',
    webhooks: 'Segredo de validação configurável por serviço; a instituição define o formato da assinatura.',
    environments: 'Homologação e produção, com endpoints distintos por produto.',
    openPoints: 'Liberação do aplicativo PJ, produtos e escopos depende do credenciamento junto à instituição.',
    sources: [{ label: 'Portal do desenvolvedor', url: documentation }],
  } : null),
  services,
});

// Slugs e documentação espelham o catálogo único do app web (apps/web/lib/banking.ts). O teste de consistência
// garante que nenhuma instituição do catálogo fique sem definição de credenciamento (e vice-versa).
export const BANK_CREDENTIAL_INSTITUTIONS: BankCredentialInstitution[] = [
  institution('sicredi', 'Sicredi', 'https://developers.sicredi.com.br', ALL_BANK_SERVICES.map(sicrediProfile), {
    officialSite: 'https://www.sicredi.com.br',
    research: {
      portal: 'https://developers.sicredi.com.br',
      authentication: 'OAuth2 client_credentials com autenticação básica (client_id/client_secret) e certificado A1 (mTLS) no token; escopo por produto.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'cooperativa', 'posto', 'cedente (cobrança)'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Webhook por aplicativo com segredo de validação.',
      environments: 'Produção e homologação (domínios api-pix.sicredi.com.br / api-pix-h.sicredi.com.br para Pix).',
      openPoints: 'Pix é liberado pela cooperativa/assessoria; demais produtos têm endpoints e escopos próprios no portal.',
      sources: [{ label: 'Portal do Desenvolvedor Sicredi', url: 'https://developers.sicredi.com.br' }],
    },
  }),
  institution('sicoob', 'Sicoob', 'https://developers.sicoob.com.br', ALL_BANK_SERVICES.map(key => oauth2Service(key, {
    docsUrl: 'https://developers.sicoob.com.br',
    certHelp: 'Certificado A1 do CNPJ (e-CNPJ) para mTLS, obrigatório no token e nas chamadas do Sicoob.',
    extras: sicoobExtras,
  })), {
    officialSite: 'https://www.sicoob.com.br',
    research: {
      portal: 'https://developers.sicoob.com.br',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS); cliente e conta identificados por número do cliente e conta corrente.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'número do cliente', 'conta corrente'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações configuradas no portal do desenvolvedor; segredo de validação por serviço.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'A liberação de produtos e escopos é feita pela cooperativa no portal Sicoob Developers.',
      sources: [{ label: 'Portal do Desenvolvedor Sicoob', url: 'https://developers.sicoob.com.br' }],
    },
  }),
  institution('bb', 'Banco do Brasil', 'https://developers.bb.com.br', ALL_BANK_SERVICES.map(bbProfile), {
    officialSite: 'https://www.bb.com.br',
    research: {
      portal: 'https://developers.bb.com.br',
      authentication: 'OAuth2 client_credentials com certificado A1 (mTLS) e header gw-dev-app-key (chave do aplicativo) nas chamadas.',
      credentials: ['client_id', 'client_secret', 'chave do aplicativo (gw-dev-app-key)', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'convênio, carteira, variação e modalidade (boletos)'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações com segredo de validação configurado por serviço.',
      environments: 'Produção (oauth.bb.com.br) e sandbox/homologação (oauth.sandbox.bb.com.br).',
      openPoints: 'Cada API precisa estar contratada e liberada no Portal do Desenvolvedor BB para a empresa.',
      sources: [{ label: 'Portal do Desenvolvedor Banco do Brasil', url: 'https://developers.bb.com.br' }],
    },
  }),
  institution('caixa', 'Caixa', 'https://developers.caixa.gov.br', ALL_BANK_SERVICES.map(caixaProfile), {
    officialSite: 'https://www.caixa.gov.br',
    research: {
      portal: 'https://developers.caixa.gov.br',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS); cobrança SIGCB usa código do beneficiário, modalidade e dígito.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'código do beneficiário', 'modalidade SIGCB'],
      products: ['Pix', 'Cobrança SIGCB (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações com segredo de validação por serviço.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'Liberação do convênio SIGCB e do aplicativo PJ depende da agência/gerente da Caixa.',
      sources: [{ label: 'Portal do Desenvolvedor Caixa', url: 'https://developers.caixa.gov.br' }],
    },
  }),
  institution('itau', 'Itaú', 'https://developer.itau.com.br', ALL_BANK_SERVICES.map(itauProfile), {
    officialSite: 'https://www.itau.com.br',
    research: {
      portal: 'https://developer.itau.com.br',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS); APIs específicas exigem o header x-itau-apikey e agência/conta/carteira.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'x-itau-apikey (quando exigido)', 'agência, conta, dígito e carteira'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS; o banco pode emitir certificado dinâmico por aplicativo.',
      webhooks: 'Notificações com segredo de validação por serviço.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'Liberação do aplicativo e dos produtos no portal do desenvolvedor Itaú (algumas APIs exigem parecer comercial).',
      sources: [{ label: 'Portal do Desenvolvedor Itaú', url: 'https://developer.itau.com.br' }],
    },
  }),
  institution('bradesco', 'Bradesco', 'https://developers.bradesco.com.br', ALL_BANK_SERVICES.map(bradescoProfile), {
    officialSite: 'https://www.bradesco.com.br',
    research: {
      portal: 'https://developers.bradesco.com.br',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS); cobrança usa código do beneficiário e carteira.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'código do beneficiário', 'carteira'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações com segredo de validação por serviço.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'Liberação do aplicativo e do convênio de cobrança no portal Bradesco Developers.',
      sources: [{ label: 'Portal do Desenvolvedor Bradesco', url: 'https://developers.bradesco.com.br' }],
    },
  }),
  institution('santander', 'Santander', 'https://developer.santander.com.br', ALL_BANK_SERVICES.map(santanderProfile), {
    officialSite: 'https://www.santander.com.br',
    research: {
      portal: 'https://developer.santander.com.br',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS) + header X-Application-Key; cobrança usa workspace e código do beneficiário.',
      credentials: ['client_id', 'client_secret', 'X-Application-Key', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'workspace de cobrança', 'código do beneficiário'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações com segredo de validação por serviço.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'Liberação do aplicativo e do workspace de cobrança no portal Santander Developers.',
      sources: [{ label: 'Portal do Desenvolvedor Santander', url: 'https://developer.santander.com.br' }],
    },
  }),
  institution('inter', 'Inter Empresas', 'https://developers.inter.co', ALL_BANK_SERVICES.map(interProfile), {
    officialSite: 'https://www.bancointer.com.br',
    research: {
      portal: 'https://developers.inter.co',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS); escopos definidos no aplicativo e conta corrente PJ no caminho das APIs.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'conta corrente PJ', 'escopos do aplicativo'],
      products: ['Pix', 'Cobrança (boletos)', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações com segredo de validação por serviço.',
      environments: 'Produção (cdpj.partners.bancointer.com.br) e sandbox (cdpj-sandbox.partners.bancointer.com.br).',
      openPoints: 'O aplicativo PJ é criado no portal Inter Empresas com os escopos de cada produto; só a modalidade PJ é usada.',
      sources: [{ label: 'Portal do Desenvolvedor Inter Empresas', url: 'https://developers.inter.co' }],
    },
  }),
  institution('nubank', 'Nubank', null, [], {
    officialSite: 'https://www.nubank.com.br',
    research: {
      portal: null,
      authentication: 'Sem API bancária PJ pública documentada para contas Nubank.',
      credentials: [],
      products: [],
      certificates: 'Não aplicável.',
      webhooks: 'Não aplicável.',
      environments: 'Não aplicável.',
      openPoints: 'A conta PJ Nubank opera pela conciliação manual/extrato; a API PF nunca é usada como PJ.',
      sources: [{ label: 'Portal Nubank PJ', url: 'https://www.nubank.com.br' }],
    },
  }),
  institution('c6', 'C6 Bank', 'https://developers.c6bank.com.br', ALL_BANK_SERVICES.map(c6Profile), {
    officialSite: 'https://www.c6bank.com.br',
    research: {
      portal: 'https://developers.c6bank.com.br',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS) para aplicações PJ liberadas.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'dados da conta PJ'],
      products: ['Pix', 'Cobrança', 'Conta/Extrato', 'DDA', 'Pagamentos e Webhooks'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Notificações com segredo de validação por serviço.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'Aplicativo e produtos liberados pelo gerente/portal C6 Developers para a conta PJ.',
      sources: [{ label: 'Portal do Desenvolvedor C6 Bank', url: 'https://developers.c6bank.com.br' }],
    },
  }),
  institution('btg', 'BTG Pactual', 'https://developers.btgpactual.com', (['accounts', 'balance', 'statement', 'pix', 'boleto', 'dda', 'payments'] as BankServiceKey[]).map(btgProfile), {
    officialSite: 'https://www.btgpactual.com',
    research: {
      portal: 'https://developers.btgpactual.com',
      authentication: 'OAuth2 client_credentials + certificado A1 (mTLS) para aplicações PJ do BTG Pactual Empresas.',
      credentials: ['client_id', 'client_secret', 'certificado A1 (.pfx/.p12)', 'senha do certificado', 'dados da conta PJ'],
      products: ['Pix', 'Boletos', 'Conta/Extrato', 'DDA', 'Pagamentos'],
      certificates: 'Certificado digital A1 do CNPJ (e-CNPJ) para mTLS.',
      webhooks: 'Não listado como serviço PJ neste catálogo; confirme com o BTG antes de contratar.',
      environments: 'Homologação e produção com endpoints distintos por produto.',
      openPoints: 'Liberação do aplicativo e dos produtos no portal BTG Pactual Developers.',
      sources: [{ label: 'Portal do Desenvolvedor BTG Pactual', url: 'https://developers.btgpactual.com' }],
    },
  }),
  institution('mercadopago', 'Mercado Pago', 'https://www.mercadopago.com.br/developers', [
    bearerService('pix', { apiUrl: 'https://api.mercadopago.com', probePath: '/users/me', extras: mercadopagoExtras('pix') }),
    bearerService('charges', { apiUrl: 'https://api.mercadopago.com', probePath: '/users/me', extras: mercadopagoExtras('charges') }),
    bearerService('payments', { apiUrl: 'https://api.mercadopago.com', probePath: '/users/me', extras: mercadopagoExtras('payments') }),
    bearerService('webhooks', { apiUrl: 'https://api.mercadopago.com', probePath: '/users/me', extras: mercadopagoExtras('webhooks'), webhookExtraRequired: true }),
  ], {
    officialSite: 'https://www.mercadopago.com.br',
    research: {
      portal: 'https://www.mercadopago.com.br/developers',
      authentication: 'Access Token de produção da conta PJ (Bearer) criado no painel de aplicações; OAuth opcional com Application ID e Client Secret.',
      credentials: ['Access Token de produção', 'Collector ID / User ID', 'Application ID e Client Secret (fluxos OAuth)', 'Public Key', 'chave secreta de webhook'],
      products: ['Pix', 'Cobranças', 'Pagamentos', 'Webhooks'],
      certificates: 'Não exige certificado A1; a autenticação é por token.',
      webhooks: 'Notificações assinadas no header x-signature com a chave secreta da aplicação.',
      environments: 'Produção em api.mercadopago.com; credenciais de teste ficam no painel de cada aplicação.',
      openPoints: 'Conta PJ aprovada e aplicação criada no Mercado Pago Developers para gerar o Access Token e a chave de webhook.',
      sources: [{ label: 'Mercado Pago Developers', url: 'https://www.mercadopago.com.br/developers' }],
    },
  }),
  institution('pagbank', 'PagBank', 'https://developer.pagbank.com.br', [
    bearerService('pix', { extras: pagbankExtras, tokenLabel: 'Token de produção da conta PagBank PJ', tokenHelp: 'Token de produção gerado no portal do desenvolvedor PagBank para a conta PJ. Fica selado e nunca volta para a tela.', apiUrlPlaceholder: 'https://api.pagseguro.com' }),
    bearerService('charges', { extras: pagbankExtras, tokenLabel: 'Token de produção da conta PagBank PJ', tokenHelp: 'Token de produção gerado no portal do desenvolvedor PagBank para a conta PJ. Fica selado e nunca volta para a tela.', apiUrlPlaceholder: 'https://api.pagseguro.com' }),
    bearerService('webhooks', { extras: pagbankExtras, tokenLabel: 'Token de produção da conta PagBank PJ', tokenHelp: 'Token de produção gerado no portal do desenvolvedor PagBank para a conta PJ. Fica selado e nunca volta para a tela.', apiUrlPlaceholder: 'https://api.pagseguro.com' }),
  ], {
    officialSite: 'https://pagbank.com.br',
    research: {
      portal: 'https://developer.pagbank.com.br',
      authentication: 'Token de produção da conta PJ enviado como Bearer no header Authorization.',
      credentials: ['Token de produção da conta PJ', 'e-mail da conta', 'Application Key (quando exigida)'],
      products: ['Pix', 'Cobranças', 'Webhooks'],
      certificates: 'Não exige certificado A1; a autenticação é por token.',
      webhooks: 'URL de notificação configurada por aplicação no portal PagBank.',
      environments: 'Produção; a URL base do produto contratado é informada no portal do desenvolvedor.',
      openPoints: 'Conta PJ PagBank aprovada e aplicação/token gerados no portal do desenvolvedor.',
      sources: [{ label: 'Portal do Desenvolvedor PagBank', url: 'https://developer.pagbank.com.br' }],
    },
  }),
  institution('picpay', 'PicPay Empresas', 'https://developers.picpay.com', [
    bearerService('pix', {
      auth: 'API_KEY', headerName: 'x-seller-token', apiUrlPlaceholder: 'https://appws.picpay.com/ecommerce/public',
      tokenLabel: 'x-seller-token (token do vendedor PJ)', tokenHelp: 'Token do vendedor PJ obtido no portal PicPay Empresas; enviado no header x-seller-token.',
    }),
    bearerService('charges', {
      auth: 'API_KEY', headerName: 'x-seller-token', apiUrlPlaceholder: 'https://appws.picpay.com/ecommerce/public',
      tokenLabel: 'x-seller-token (token do vendedor PJ)', tokenHelp: 'Token do vendedor PJ obtido no portal PicPay Empresas; enviado no header x-seller-token.',
    }),
    bearerService('webhooks', {
      auth: 'API_KEY', headerName: 'x-seller-token', apiUrlPlaceholder: 'https://appws.picpay.com/ecommerce/public',
      tokenLabel: 'x-seller-token (token do vendedor PJ)', tokenHelp: 'Token do vendedor PJ obtido no portal PicPay Empresas; enviado no header x-seller-token.',
    }),
  ], {
    officialSite: 'https://picpay.com',
    research: {
      portal: 'https://developers.picpay.com',
      authentication: 'Token do vendedor PJ no header x-seller-token (API E-commerce/PicPay Empresas).',
      credentials: ['x-seller-token', 'URL base da API', 'segredo de validação do webhook'],
      products: ['Pix', 'Cobranças', 'Webhooks'],
      certificates: 'Não exige certificado A1; a autenticação é por token do vendedor.',
      webhooks: 'URL de callback/notificação informada nas cobranças; segredo de validação configurável por serviço.',
      environments: 'Produção; URL base informada no portal do desenvolvedor PicPay.',
      openPoints: 'Conta PicPay Empresas aprovada e token do vendedor gerado no portal.',
      sources: [{ label: 'Portal do Desenvolvedor PicPay', url: 'https://developers.picpay.com' }],
    },
  }),
  institution('cresol', 'Cresol', 'https://developers.cresol.com.br', [
    { key: 'boleto', label: BANK_SERVICE_LABELS.boleto, description: 'Emissão, consulta e baixa de boletos pela API Cresol Cobrança Integrada (convênio de cobrança liberado pela cooperativa).', auth: 'OAUTH2', grantType: 'password', docsUrl: 'https://developers.cresol.com.br', fields: cresolBoletoFields },
  ], {
    officialSite: 'https://www.cresol.com.br',
    research: {
      portal: 'https://developers.cresol.com.br',
      authentication: 'OAuth2 password grant: usuário e senha do portal de cobrança + client_id/client_secret, com token OAuth2 por ambiente.',
      credentials: ['usuário do portal de cobrança', 'senha do portal', 'client_id', 'client_secret', 'convênio de cobrança', 'carteira'],
      products: ['Cobrança Integrada (boletos)'],
      certificates: 'Não exige certificado A1 no fluxo de cobrança atual.',
      webhooks: 'Não listado como serviço neste catálogo.',
      environments: 'Homologação/dev e produção com URLs próprias (governarti) informadas pela Cresol.',
      openPoints: 'API de cobrança liberada pelo gerente da cooperativa e convênio/carteira definidos pela Cresol.',
      sources: [{ label: 'Portal do Desenvolvedor Cresol', url: 'https://developers.cresol.com.br' }],
    },
  }),
];

export const findBankCredentialInstitution = (slug: string): BankCredentialInstitution | undefined =>
  BANK_CREDENTIAL_INSTITUTIONS.find(item => item.slug === slug);
export const findBankServiceDef = (institutionSlug: string, service: string): BankServiceDef | undefined =>
  findBankCredentialInstitution(institutionSlug)?.services.find(item => item.key === service);

export function publicServiceDef(def: BankServiceDef) {
  return {
    key: def.key,
    label: def.label,
    description: def.description,
    auth: def.auth,
    grantType: def.grantType ?? null,
    headerName: def.headerName ?? null,
    docsUrl: def.docsUrl ?? null,
    fields: def.fields.map(field => ({
      key: field.key, label: field.label, type: field.type, required: field.required, secret: Boolean(field.secret),
      maxLength: field.maxLength, placeholder: field.placeholder ?? null, help: field.help ?? null,
      accept: field.accept ?? null, maxBytes: field.maxBytes ?? null, fileKind: field.fileKind ?? null,
      defaultValue: field.defaultValue ?? null, defaultValueByEnvironment: field.defaultValueByEnvironment ?? null,
      group: field.group ?? null, example: field.example ?? null, requiredIn: field.requiredIn ?? null,
    })),
  };
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const normalizeBase64 = (value: string) => value.replace(/\s+/g, '');
const isValidBase64 = (value: string) => {
  if (!BASE64_RE.test(value)) return false;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length > 0 && decoded.toString('base64') === value;
};

export type CredentialValidation = { ok: boolean; errors: string[]; cleaned: Record<string, string> };

export function validateBankCredentialValues(def: BankServiceDef, raw: Record<string, string>, environment: BankEnvironment): CredentialValidation {
  const byKey = new Map(def.fields.map(field => [field.key, field]));
  const errors: string[] = [];
  const cleaned: Record<string, string> = {};
  for (const [key, original] of Object.entries(raw)) {
    const field = byKey.get(key);
    if (!field) { errors.push(`Campo "${key}" não se aplica ao serviço ${def.key}.`); continue; }
    let value = typeof original === 'string' ? original.trim() : '';
    if (field.format === 'base64') value = normalizeBase64(value);
    if (value.length === 0) continue;
    if (value.length > field.maxLength) { errors.push(`${field.label}: excede ${field.maxLength} caracteres.`); continue; }
    if (field.format === 'base64') {
      if (!isValidBase64(value)) { errors.push(`${field.label}: conteúdo não é um base64 válido.`); continue; }
    }
    if (field.type === 'url') {
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:' && !(environment === 'HOMOLOGATION' && url.protocol === 'http:')) {
          errors.push(`${field.label}: use HTTPS${environment === 'HOMOLOGATION' ? ' (HTTP aceito apenas em homologação)' : ''}.`);
          continue;
        }
        if (url.username || url.password) { errors.push(`${field.label}: não inclua usuário/senha na URL.`); continue; }
      } catch { errors.push(`${field.label}: URL inválida.`); continue; }
    }
    if (field.type === 'text' && /\s/.test(value) && !field.allowSpaces && field.key !== 'probePath') { errors.push(`${field.label}: não deve conter espaços.`); continue; }
    cleaned[key] = value;
  }
  return { ok: errors.length === 0, errors, cleaned };
}

export const missingRequiredKeys = (def: BankServiceDef, credentials: Record<string, string>, environment?: BankEnvironment) =>
  def.fields
    .filter(field => {
      if (credentials[field.key]) return false;
      if (!field.required) return false;
      if (field.requiredIn && environment && !field.requiredIn.includes(environment)) return false;
      return true;
    })
    .map(field => field.key);

export function sealBankCredentials(tenantId: string, institutionSlug: string, service: string, environment: BankEnvironment, credentials: Record<string, string>): string {
  return sealWith(bankCredentialPurpose(tenantId, institutionSlug, service, environment), BANK_CREDENTIALS_ENV, JSON.stringify(credentials));
}

export function openBankCredentials(tenantId: string, institutionSlug: string, service: string, environment: BankEnvironment, sealed: string): Record<string, string> {
  return JSON.parse(openWith(bankCredentialPurpose(tenantId, institutionSlug, service, environment), BANK_CREDENTIALS_ENV, sealed)) as Record<string, string>;
}

export function readRowCredentials(tenantId: string, row: BankProviderConfig): Record<string, string> | null {
  if (!row.credentialsEnc) return null;
  try {
    return openBankCredentials(tenantId, row.institution, row.service, row.environment as BankEnvironment, row.credentialsEnc);
  } catch (error) {
    console.error(`[BankCredentials] Credenciais ilegíveis para ${row.institution}/${row.service}/${row.environment} do tenant ${tenantId}; recadastre-as.`, error instanceof Error ? error.message : error);
    return null;
  }
}

export type CredentialFileRef = { fieldKey: string };

const mergeFileKeys = (credentials: Record<string, string> | null, files?: CredentialFileRef[]): Record<string, string> => {
  const merged = { ...(credentials ?? {}) };
  for (const file of files ?? []) if (!merged[file.fieldKey]) merged[file.fieldKey] = '[arquivo]';
  return merged;
};

export function deriveBankCredentialStatus(def: BankServiceDef, row: BankProviderConfig | undefined, credentials: Record<string, string> | null, environment?: BankEnvironment, files?: CredentialFileRef[]): BankCredentialStatus {
  const merged = mergeFileKeys(credentials, files);
  if ((!row && (files ?? []).length === 0) || Object.keys(merged).length === 0) return 'NOT_CONFIGURED';
  if (missingRequiredKeys(def, merged, environment ?? (row?.environment as BankEnvironment | undefined)).length > 0) return 'INCOMPLETE';
  if (row?.lastTestOk === true) return 'TEST_OK';
  if (row?.lastTestOk === false) return 'TEST_FAILED';
  return 'NOT_TESTED';
}

export type BankEnvironmentStatus = {
  environment: BankEnvironment;
  configured: boolean;
  configuredKeys: string[];
  missingRequired: string[];
  status: BankCredentialStatus;
  credentialsUpdatedAt: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  lastTestLatencyMs: number | null;
};

export function environmentStatus(tenantId: string, def: BankServiceDef, environment: BankEnvironment, row: BankProviderConfig | undefined, files?: CredentialFileRef[]): BankEnvironmentStatus {
  const credentials = row ? readRowCredentials(tenantId, row) : null;
  const configuredKeys = [...new Set([...Object.keys(credentials ?? {}), ...(files ?? []).map(file => file.fieldKey)])].sort();
  return {
    environment,
    configured: configuredKeys.length > 0,
    configuredKeys,
    missingRequired: missingRequiredKeys(def, mergeFileKeys(credentials, files), environment),
    status: deriveBankCredentialStatus(def, row, credentials, environment, files),
    credentialsUpdatedAt: row?.credentialsUpdatedAt?.toISOString() ?? null,
    lastTestAt: row?.lastTestAt?.toISOString() ?? null,
    lastTestOk: row?.lastTestOk ?? null,
    lastTestMessage: row?.lastTestMessage ?? null,
    lastTestLatencyMs: row?.lastTestLatencyMs ?? null,
  };
}

export async function saveBankCredentials(
  tenantId: string,
  def: BankServiceDef,
  institutionSlug: string,
  environment: BankEnvironment,
  incoming: Record<string, string>,
  clearKeys: string[] = [],
  files?: CredentialFileRef[],
): Promise<{ stored: Record<string, string>; missingRequired: string[] }> {
  const key = { tenantId_institution_service_environment: { tenantId, institution: institutionSlug, service: def.key, environment } };
  const existing = await prisma.bankProviderConfig.findUnique({ where: key });
  const current = existing ? readRowCredentials(tenantId, existing) ?? {} : {};
  const next: Record<string, string> = { ...current };
  for (const clearKey of clearKeys) delete next[clearKey];
  for (const [fieldKey, value] of Object.entries(incoming)) next[fieldKey] = value;
  const sealed = sealBankCredentials(tenantId, institutionSlug, def.key, environment, next);
  const changed = JSON.stringify(next) !== JSON.stringify(current);
  await prisma.bankProviderConfig.upsert({
    where: key,
    create: { tenantId, institution: institutionSlug, service: def.key, environment, credentialsEnc: sealed, credentialsUpdatedAt: new Date() },
    // Alterar credenciais invalida o teste anterior: evidência antiga não vale para credencial nova.
    update: { credentialsEnc: sealed, credentialsUpdatedAt: new Date(), ...(changed ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null, lastTestLatencyMs: null } : {}) },
  });
  const remainingFiles = (files ?? []).filter(file => !clearKeys.includes(file.fieldKey));
  return { stored: next, missingRequired: missingRequiredKeys(def, mergeFileKeys(next, remainingFiles), environment) };
}

export async function clearBankCredentials(tenantId: string, institutionSlug: string, service: string, environment?: BankEnvironment) {
  if (environment) {
    await prisma.bankProviderConfig.updateMany({ where: { tenantId, institution: institutionSlug, service, environment }, data: { credentialsEnc: null, credentialsUpdatedAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null, lastTestLatencyMs: null } });
    return;
  }
  await prisma.bankProviderConfig.updateMany({ where: { tenantId, institution: institutionSlug, service }, data: { credentialsEnc: null, credentialsUpdatedAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null, lastTestLatencyMs: null } });
}

// ---- Teste de conexão real ----
// Faz a chamada de autenticação de verdade: OAuth2 (client_credentials ou password, com mTLS quando há
// certificado A1) ou GET autenticado com Bearer. Sem credenciais completas não há chamada e nada é marcado como
// homologado. Timeout curto; retry único com jitter apenas em GET (idempotente).

export type BankProbeResult = { ok: boolean; message: string; latencyMs: number; httpStatus: number | null };

const PROBE_TIMEOUT_MS = 8000;
const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?$)/i;

export function assertProbeTarget(urlValue: string, environment: BankEnvironment): URL {
  let url: URL;
  try { url = new URL(urlValue); } catch { throw new Error('URL inválida.'); }
  if (url.protocol !== 'https:' && !(environment === 'HOMOLOGATION' && url.protocol === 'http:')) throw new Error('URL deve usar HTTPS.');
  const host = url.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  if (PRIVATE_HOST_RE.test(host) && !local) throw new Error('Endereços de rede privada não são permitidos no teste de conexão.');
  if (local && process.env.NODE_ENV === 'production') throw new Error('Host local não é permitido no teste de conexão em produção.');
  return url;
}

type HttpResult = { status: number; body: string };

function requestOnce(url: URL, options: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; pfx?: Buffer; passphrase?: string }): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(url, {
      method: options.method,
      headers: { accept: 'application/json', ...(options.headers ?? {}) },
      ...(url.protocol === 'https:' && options.pfx ? { pfx: options.pfx, passphrase: options.passphrase } : {}),
    }, response => {
      const chunks: Buffer[] = [];
      let total = 0;
      response.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total <= 64 * 1024) chunks.push(chunk);
      });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(PROBE_TIMEOUT_MS, () => req.destroy(new Error('TIMEOUT')));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const sanitize = (text: string) => text.replace(/[\r\n\t]+/g, ' ').replace(/[\w-]{24,}/g, '[redigido]').slice(0, 200);

function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const detail = parsed.error_description ?? parsed.error ?? parsed.message;
    return typeof detail === 'string' ? sanitize(detail) : '';
  } catch { return ''; }
}

export async function probeBankService(def: BankServiceDef, credentials: Record<string, string>, environment: BankEnvironment): Promise<BankProbeResult> {
  const missing = missingRequiredKeys(def, credentials, environment);
  if (missing.length > 0) return { ok: false, message: `Credenciais incompletas: ${missing.join(', ')}.`, latencyMs: 0, httpStatus: null };
  const started = Date.now();
  const pfx = credentials.certificatePfx ? Buffer.from(normalizeBase64(credentials.certificatePfx), 'base64') : undefined;
  const passphrase = credentials.certificatePassword || undefined;
  try {
    if (def.auth === 'OAUTH2') {
      const tokenUrl = assertProbeTarget(credentials.tokenUrl, environment);
      const form = new URLSearchParams();
      if (def.grantType === 'password') {
        form.set('grant_type', 'password');
        form.set('username', credentials.username);
        form.set('password', credentials.password);
      } else {
        form.set('grant_type', 'client_credentials');
      }
      const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64');
      const result = await requestOnce(tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${basic}` },
        body: form.toString(), pfx, passphrase,
      });
      const latencyMs = Date.now() - started;
      if (result.status >= 200 && result.status < 300) {
        let token = '';
        try { const parsed = JSON.parse(result.body) as Record<string, unknown>; token = String(parsed.access_token ?? parsed.token ?? ''); } catch { /* resposta não-JSON */ }
        if (token) return { ok: true, message: 'Autenticação aceita pela instituição (token emitido).', latencyMs, httpStatus: result.status };
        return { ok: false, message: 'A instituição respondeu sem emitir token de acesso.', latencyMs, httpStatus: result.status };
      }
      const detail = errorDetail(result.body);
      const reason = result.status < 500 ? 'requisição recusada' : 'erro da instituição';
      return { ok: false, message: `HTTP ${result.status}: ${reason}${detail ? ` — ${detail}` : ''}.`, latencyMs, httpStatus: result.status };
    }
    const base = assertProbeTarget(credentials.apiUrl, environment);
    const probePath = credentials.probePath?.trim();
    const target = new URL(base.toString());
    if (probePath) target.pathname = `${target.pathname.replace(/\/+$/, '')}/${probePath.replace(/^\/+/, '')}`;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const authHeaders = def.auth === 'API_KEY'
          ? { [def.headerName ?? 'x-seller-token']: credentials.accessToken }
          : { authorization: `Bearer ${credentials.accessToken}` };
        const result = await requestOnce(target, { method: 'GET', headers: authHeaders });
        const latencyMs = Date.now() - started;
        if (result.status >= 200 && result.status < 300) return { ok: true, message: 'Token aceito pela instituição.', latencyMs, httpStatus: result.status };
        if (result.status < 500 || attempt === 1) {
          const detail = errorDetail(result.body);
          const reason = result.status < 500 ? 'requisição recusada pela instituição' : 'erro da instituição';
          return { ok: false, message: `HTTP ${result.status}: ${reason}${detail ? ` — ${detail}` : ''}.`, latencyMs, httpStatus: result.status };
        }
      } catch (error) { lastError = error; if (attempt === 1) break; }
      await sleep(100 + Math.floor(Math.random() * 200));
    }
    const message = lastError instanceof Error && lastError.message === 'TIMEOUT' ? `Tempo esgotado (${PROBE_TIMEOUT_MS} ms) ao contatar a instituição.` : 'Não foi possível contatar a instituição (rede ou certificado digital).';
    return { ok: false, message, latencyMs: Date.now() - started, httpStatus: null };
  } catch (error) {
    const message = error instanceof Error && error.message === 'TIMEOUT' ? `Tempo esgotado (${PROBE_TIMEOUT_MS} ms) ao contatar a instituição.` : error instanceof Error ? error.message : 'Falha no teste de conexão.';
    return { ok: false, message, latencyMs: Date.now() - started, httpStatus: null };
  }
}

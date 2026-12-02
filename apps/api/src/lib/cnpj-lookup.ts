import { isValidCnpj, normalizeCnpj } from './cnpj';

// Real company lookup by CNPJ over public Receita Federal registry data, through integrated query services (no simulation):
//   brasilapi  https://brasilapi.com.br/api/cnpj/v1/{cnpj}   free, no credentials, Receita Federal open data (needs a User-Agent)
//   cnpjws     https://publica.cnpj.ws/cnpj/{cnpj}            free (3 req/min per IP) or, with CNPJ_WS_TOKEN, https://comercial.cnpj.ws; adds the state registrations (IE)
//   receitaws  https://receitaws.com.br/v1/cnpj/{cnpj}        free (3 req/min per IP) or, with RECEITAWS_TOKEN, the paid plan
// Credentials come only from the server environment: they are never returned, logged or put in an error message.
export type Cnae = { code: string; description: string };
export type StateRegistration = { number: string; state: string; active: boolean };
export type CnpjLookup = {
  cnpj: string; legalName: string; tradeName: string;
  registrationStatus: string; registrationStatusDate: string | null; openedAt: string | null;
  legalNature: string; companySize: string; mainCnae: Cnae | null; secondaryCnaes: Cnae[]; stateRegistrations: StateRegistration[];
  zip: string; street: string; number: string; complement: string; district: string; city: string; state: string; country: string;
  email: string; phone: string; branchType: 'MATRIZ' | 'FILIAL' | null;
  sources: string[]; fetchedAt: string;
};
export type LookupErrorCode = 'INVALID' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNAVAILABLE';
export class CnpjLookupError extends Error {
  constructor(message: string, readonly code: LookupErrorCode, readonly status: number) { super(message); }
}

type ProviderName = 'brasilapi' | 'cnpjws' | 'receitaws';
const PROVIDER_NAMES: ProviderName[] = ['brasilapi', 'cnpjws', 'receitaws'];
const USER_AGENT = 'RM-Restaurant-Admin/1.0 (+https://github.com/rmagenciadeti-netizen/Sistema-de-Restaurante)';
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;

class ProviderFailure extends Error {
  constructor(readonly provider: ProviderName, readonly kind: 'NOT_FOUND' | 'RATE_LIMITED' | 'UNAVAILABLE', message: string) { super(message); }
}

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim() : '');
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const digits = (value: unknown) => text(value).replace(/\D/g, '');
function isoDate(value: unknown): string | null {
  const raw = text(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  return br ? `${br[3]}-${br[2]}-${br[1]}` : null;
}
// CNAE subclass 6422100 -> 6422-1/00 (the mask the Receita Federal uses). Providers that send it as a number drop the leading zero (600001 -> 0600-0/01).
function formatCnae(code: unknown): string {
  const raw = digits(code);
  const value = raw.length > 0 && raw.length < 7 ? raw.padStart(7, '0') : raw;
  return value.length === 7 ? `${value.slice(0, 4)}-${value.slice(4, 5)}/${value.slice(5)}` : text(code);
}
// Natureza jurídica 2062 -> "206-2 - Sociedade Empresária Limitada".
function formatNature(code: unknown, description: unknown): string {
  const value = digits(code);
  const label = text(description).replace(/^\d{3}-\d\s*-\s*/, '');
  const masked = value.length === 4 ? `${value.slice(0, 3)}-${value.slice(3)}` : '';
  return masked && label ? `${masked} - ${label}` : label || masked;
}
const cnaeList = (items: unknown[], codeKey: string, descriptionKey: string): Cnae[] => items.flatMap(item => {
  const row = obj(item); const code = digits(row[codeKey]);
  return code && Number(code) > 0 ? [{ code: formatCnae(code), description: text(row[descriptionKey]) }] : [];
});
function streetWithType(type: unknown, name: unknown): string {
  const kind = text(type); const street = text(name);
  return kind && street && !street.toUpperCase().startsWith(kind.toUpperCase()) ? `${kind} ${street}` : street || kind;
}
const phoneOf = (ddd: unknown, number: unknown) => { const area = digits(ddd); const rest = digits(number); return rest ? (area ? `${area}${rest}` : rest) : ''; };

function blank(source: ProviderName): CnpjLookup {
  return {
    cnpj: '', legalName: '', tradeName: '', registrationStatus: '', registrationStatusDate: null, openedAt: null, legalNature: '', companySize: '', mainCnae: null, secondaryCnaes: [], stateRegistrations: [],
    zip: '', street: '', number: '', complement: '', district: '', city: '', state: '', country: 'Brasil', email: '', phone: '', branchType: null, sources: [source], fetchedAt: new Date().toISOString(),
  };
}

function parseBrasilApi(json: unknown): CnpjLookup {
  const d = obj(json); const out = blank('brasilapi');
  out.cnpj = normalizeCnpj(text(d.cnpj)); out.legalName = text(d.razao_social); out.tradeName = text(d.nome_fantasia);
  out.registrationStatus = text(d.descricao_situacao_cadastral); out.registrationStatusDate = isoDate(d.data_situacao_cadastral); out.openedAt = isoDate(d.data_inicio_atividade);
  out.legalNature = formatNature(d.codigo_natureza_juridica, d.natureza_juridica); out.companySize = text(d.porte) || text(d.descricao_porte);
  const mainCode = digits(d.cnae_fiscal);
  out.mainCnae = mainCode && Number(mainCode) > 0 ? { code: formatCnae(mainCode), description: text(d.cnae_fiscal_descricao) } : null;
  out.secondaryCnaes = cnaeList(list(d.cnaes_secundarios), 'codigo', 'descricao');
  out.zip = digits(d.cep); out.street = streetWithType(d.descricao_tipo_de_logradouro, d.logradouro); out.number = text(d.numero); out.complement = text(d.complemento);
  out.district = text(d.bairro); out.city = text(d.municipio); out.state = text(d.uf).toUpperCase();
  out.email = text(d.email).toLowerCase(); out.phone = digits(d.ddd_telefone_1);
  out.branchType = d.identificador_matriz_filial === 1 ? 'MATRIZ' : d.identificador_matriz_filial === 2 ? 'FILIAL' : null;
  return out;
}

function parseCnpjWs(json: unknown): CnpjLookup {
  const d = obj(json); const e = obj(d.estabelecimento); const out = blank('cnpjws');
  const rootCnpj = text(e.cnpj);
  out.cnpj = normalizeCnpj(rootCnpj); out.legalName = text(d.razao_social); out.tradeName = text(e.nome_fantasia);
  out.registrationStatus = text(e.situacao_cadastral).toUpperCase(); out.registrationStatusDate = isoDate(e.data_situacao_cadastral); out.openedAt = isoDate(e.data_inicio_atividade);
  const nature = obj(d.natureza_juridica); out.legalNature = formatNature(nature.id, nature.descricao); out.companySize = text(obj(d.porte).descricao).toUpperCase();
  const main = obj(e.atividade_principal);
  out.mainCnae = digits(main.id) ? { code: formatCnae(main.id), description: text(main.descricao) } : null;
  out.secondaryCnaes = cnaeList(list(e.atividades_secundarias), 'id', 'descricao');
  out.stateRegistrations = list(e.inscricoes_estaduais).flatMap(item => {
    const row = obj(item); const number = text(row.inscricao_estadual);
    return number ? [{ number, state: text(obj(row.estado).sigla).toUpperCase(), active: row.ativo !== false }] : [];
  });
  out.zip = digits(e.cep); out.street = streetWithType(e.tipo_logradouro, e.logradouro); out.number = text(e.numero); out.complement = text(e.complemento);
  out.district = text(e.bairro); out.city = text(obj(e.cidade).nome); out.state = text(obj(e.estado).sigla).toUpperCase();
  out.email = text(e.email).toLowerCase(); out.phone = phoneOf(e.ddd1, e.telefone1);
  out.branchType = /^matriz$/i.test(text(e.tipo)) ? 'MATRIZ' : /^filial$/i.test(text(e.tipo)) ? 'FILIAL' : null;
  return out;
}

function parseReceitaWs(json: unknown): CnpjLookup {
  const d = obj(json); const out = blank('receitaws');
  if (text(d.status).toUpperCase() === 'ERROR') throw new ProviderFailure('receitaws', /n[ãa]o encontrado|inv[áa]lido/i.test(text(d.message)) ? 'NOT_FOUND' : 'UNAVAILABLE', 'receitaws error');
  out.cnpj = normalizeCnpj(text(d.cnpj)); out.legalName = text(d.nome); out.tradeName = text(d.fantasia);
  out.registrationStatus = text(d.situacao).toUpperCase(); out.registrationStatusDate = isoDate(d.data_situacao); out.openedAt = isoDate(d.abertura);
  out.legalNature = text(d.natureza_juridica); out.companySize = text(d.porte).toUpperCase();
  const main = obj(list(d.atividade_principal)[0]); const mainDigits = digits(main.code);
  out.mainCnae = mainDigits ? { code: formatCnae(mainDigits), description: text(main.text) } : null;
  out.secondaryCnaes = cnaeList(list(d.atividades_secundarias), 'code', 'text');
  out.zip = digits(d.cep); out.street = text(d.logradouro); out.number = text(d.numero); out.complement = text(d.complemento); out.district = text(d.bairro);
  out.city = text(d.municipio); out.state = text(d.uf).toUpperCase(); out.email = text(d.email).toLowerCase(); out.phone = digits(String(text(d.telefone).split('/')[0]));
  out.branchType = /^matriz$/i.test(text(d.tipo)) ? 'MATRIZ' : /^filial$/i.test(text(d.tipo)) ? 'FILIAL' : null;
  return out;
}

type Env = NodeJS.ProcessEnv;
function enabledProviders(env: Env): ProviderName[] {
  const wanted = (env.CNPJ_LOOKUP_PROVIDERS ?? PROVIDER_NAMES.join(',')).split(',').map(item => item.trim().toLowerCase()).filter((item): item is ProviderName => (PROVIDER_NAMES as string[]).includes(item));
  return wanted.length ? [...new Set(wanted)] : [...PROVIDER_NAMES];
}
function requestFor(provider: ProviderName, cnpj: string, env: Env): { url: string; headers: Record<string, string> } {
  if (provider === 'brasilapi') return { url: `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, headers: {} };
  if (provider === 'cnpjws') return env.CNPJ_WS_TOKEN ? { url: `https://comercial.cnpj.ws/cnpj/${cnpj}`, headers: { x_api_token: env.CNPJ_WS_TOKEN } } : { url: `https://publica.cnpj.ws/cnpj/${cnpj}`, headers: {} };
  return { url: `https://receitaws.com.br/v1/cnpj/${cnpj}`, headers: env.RECEITAWS_TOKEN ? { Authorization: `Bearer ${env.RECEITAWS_TOKEN}` } : {} };
}
const PARSERS: Record<ProviderName, (json: unknown) => CnpjLookup> = { brasilapi: parseBrasilApi, cnpjws: parseCnpjWs, receitaws: parseReceitaWs };

// What the admin screen may show about the integration: which services are on and whether they use credentials. Never the credentials themselves.
export function cnpjLookupStatus(env: Env = process.env) {
  return {
    providers: enabledProviders(env).map(name => ({ name, authenticated: name === 'cnpjws' ? Boolean(env.CNPJ_WS_TOKEN) : name === 'receitaws' ? Boolean(env.RECEITAWS_TOKEN) : false })),
    timeoutMs: Number(env.CNPJ_LOOKUP_TIMEOUT_MS) > 0 ? Number(env.CNPJ_LOOKUP_TIMEOUT_MS) : 10_000,
  };
}

export type LookupOptions = { fetchImpl?: typeof fetch; env?: Env; useCache?: boolean; now?: () => number };
const cache = new Map<string, { at: number; value: CnpjLookup }>();
const inflight = new Map<string, Promise<CnpjLookup>>();
export const clearCnpjLookupCache = () => { cache.clear(); inflight.clear(); };

async function fetchProvider(provider: ProviderName, cnpj: string, fetchImpl: typeof fetch, env: Env): Promise<CnpjLookup> {
  const { url, headers } = requestFor(provider, cnpj, env);
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(cnpjLookupStatus(env).timeoutMs) });
  } catch { throw new ProviderFailure(provider, 'UNAVAILABLE', `${provider} did not answer`); }
  if (response.status === 404) throw new ProviderFailure(provider, 'NOT_FOUND', `${provider}: not found`);
  if (response.status === 429) throw new ProviderFailure(provider, 'RATE_LIMITED', `${provider}: rate limited`);
  if (!response.ok) throw new ProviderFailure(provider, 'UNAVAILABLE', `${provider}: HTTP ${response.status}`);
  let json: unknown;
  try { json = await response.json(); } catch { throw new ProviderFailure(provider, 'UNAVAILABLE', `${provider}: invalid response`); }
  const parsed = PARSERS[provider](json);
  if (!parsed.legalName || !parsed.cnpj) throw new ProviderFailure(provider, 'UNAVAILABLE', `${provider}: incomplete response`);
  return parsed;
}

async function resolveLookup(cnpj: string, fetchImpl: typeof fetch, env: Env): Promise<CnpjLookup> {
  const order = enabledProviders(env);
  const primary = order[0];
  // The state registrations (IE) only come from CNPJ.ws, so it is asked in parallel and only enriches the primary answer (best effort).
  const enrichment: ProviderName | undefined = order.includes('cnpjws') && primary !== 'cnpjws' ? 'cnpjws' : undefined;
  const results = new Map<ProviderName, CnpjLookup>(); const failures: ProviderFailure[] = [];
  const run = async (name: ProviderName) => { try { results.set(name, await fetchProvider(name, cnpj, fetchImpl, env)); } catch (error) { failures.push(error instanceof ProviderFailure ? error : new ProviderFailure(name, 'UNAVAILABLE', `${name} failed`)); } };
  await Promise.all([run(primary), enrichment ? run(enrichment) : Promise.resolve()]);
  let base = results.get(primary);
  if (!base) {
    if (failures.some(failure => failure.provider === primary && failure.kind === 'NOT_FOUND')) throw new CnpjLookupError('CNPJ não encontrado na base da Receita Federal. Confira o número ou preencha os dados manualmente.', 'NOT_FOUND', 404);
    base = enrichment ? results.get(enrichment) : undefined;
    for (const name of order.filter(item => item !== primary && item !== enrichment)) { if (base) break; await run(name); base = results.get(name); }
  }
  if (!base) {
    if (failures.every(failure => failure.kind === 'NOT_FOUND')) throw new CnpjLookupError('CNPJ não encontrado na base da Receita Federal. Confira o número ou preencha os dados manualmente.', 'NOT_FOUND', 404);
    if (failures.some(failure => failure.kind === 'RATE_LIMITED')) throw new CnpjLookupError('O serviço de consulta recebeu consultas demais neste momento. Aguarde um minuto e tente de novo, ou preencha os dados manualmente.', 'RATE_LIMITED', 429);
    throw new CnpjLookupError('O serviço de consulta de CNPJ não respondeu. Tente novamente em instantes ou preencha os dados manualmente.', 'UNAVAILABLE', 502);
  }
  const extra = enrichment ? results.get(enrichment) : undefined;
  if (extra && extra !== base) {
    base.stateRegistrations = extra.stateRegistrations;
    for (const key of ['tradeName', 'email', 'phone', 'complement', 'companySize', 'legalNature'] as const) if (!base[key]) base[key] = extra[key];
    base.sources = [...new Set([...base.sources, ...extra.sources])];
  }
  base.cnpj ||= cnpj;
  return base;
}

export async function lookupCnpj(input: string, options: LookupOptions = {}): Promise<CnpjLookup> {
  const cnpj = normalizeCnpj(input);
  if (!isValidCnpj(cnpj)) throw new CnpjLookupError('CNPJ inválido. Confira os dígitos informados.', 'INVALID', 400);
  const now = options.now?.() ?? Date.now();
  const useCache = options.useCache !== false;
  const cached = cache.get(cnpj);
  if (useCache && cached && now - cached.at < CACHE_TTL_MS) return structuredClone(cached.value);
  const pending = useCache ? inflight.get(cnpj) : undefined;
  if (pending) return structuredClone(await pending);
  const task = resolveLookup(cnpj, options.fetchImpl ?? fetch, options.env ?? process.env);
  if (useCache) inflight.set(cnpj, task);
  try {
    const value = await task;
    if (useCache) { if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string); cache.set(cnpj, { at: now, value }); }
    return structuredClone(value);
  } finally { inflight.delete(cnpj); }
}

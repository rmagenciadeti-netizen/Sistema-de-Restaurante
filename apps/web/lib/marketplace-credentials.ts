// Pure helpers for the marketplace outbound credentials screen (Integrações › Marketplaces).
// The API never returns secret values: inputs always start empty and placeholders only say that a value exists.

export type MarketplaceCredentialField = { key: string; label: string; secret?: boolean; required?: boolean; hint?: string };
export type MarketplaceProviderInfo = {
  provider: string;
  label: string;
  fields: MarketplaceCredentialField[];
  active: boolean;
  credentialsUpdatedAt: string | null;
  configuredKeys: string[];
  missingRequired: string[];
};

// Brand identity per provider (no external assets): accent colour and monogram, used on cards and panels.
export const PROVIDER_BRAND: Record<string, { accent: string; monogram: string }> = {
  ifood: { accent: 'bg-[#EA1D2C]', monogram: 'iF' },
  rappi: { accent: 'bg-[#FF441F]', monogram: 'R' },
  'delivery-much': { accent: 'bg-[#00A868]', monogram: 'DM' },
};

export const providerBrand = (provider: string): { accent: string; monogram: string } =>
  PROVIDER_BRAND[provider] ?? { accent: 'bg-slate-600', monogram: provider.slice(0, 2).toUpperCase() };

// Official brand identity for the integrations screen. Logos come from brand files shipped in /public/brands
// (Simple Icons brand assets — the providers' official symbol and colour — and, for iFood, Delivery Much, KEETA and
// Helpness, the official full-colour square artwork supplied by the owner). Providers whose official asset was NOT
// reachable during implementation get an honest typographic wordmark on a neutral tile — never an invented symbol or
// a generic placeholder pretending to be the brand. Colours marked "official" come from the brand files themselves;
// unconfirmed colours stay neutral (null) instead of guessing.
export type ProviderBrandIdentity = { label: string; accent: string | null; logo: string | null; wordmark: string };

export const PROVIDER_BRAND_IDENTITY: Record<string, ProviderBrandIdentity> = {
  ifood: { label: 'iFood', accent: '#EA1D2C', logo: '/brands/ifood.jpg', wordmark: 'iFood' },
  // Round 15 §2: the catalog slug is `99food` — the old `99` key made the real partner fall into the generic
  // fallback (slug as title, grey tile). The correct key keeps the official colour and the honest wordmark.
  '99food': { label: '99Food', accent: '#FFB100', logo: null, wordmark: '99Food' },
  mercadopago: { label: 'Mercado Pago', accent: '#00B1EA', logo: '/brands/mercadopago.svg', wordmark: 'Mercado Pago' },
  sumup: { label: 'SumUp', accent: '#1E1C1C', logo: '/brands/sumup.svg', wordmark: 'SumUp' },
  pagseguro: { label: 'PagSeguro', accent: '#FFC801', logo: '/brands/pagseguro.svg', wordmark: 'PagSeguro' },
  nubank: { label: 'Nubank', accent: '#820AD1', logo: '/brands/nubank.svg', wordmark: 'Nubank' },
  picpay: { label: 'PicPay', accent: '#21C25E', logo: '/brands/picpay.svg', wordmark: 'PicPay' },
  rappi: { label: 'Rappi', accent: '#FF441F', logo: '/brands/rappi.svg', wordmark: 'Rappi' },
  'delivery-much': { label: 'Delivery Much', accent: '#AA140F', logo: '/brands/delivery-much.png', wordmark: 'Delivery Much' },
  getnet: { label: 'Getnet', accent: '#FFCC00', logo: null, wordmark: 'Getnet' },
  stone: { label: 'Stone', accent: '#111111', logo: '/brands/stone.svg', wordmark: 'Stone' },
  cielo: { label: 'Cielo', accent: null, logo: null, wordmark: 'Cielo' },
  rede: { label: 'Rede', accent: null, logo: null, wordmark: 'Rede' },
  pagbank: { label: 'PagBank', accent: null, logo: null, wordmark: 'PagBank' },
  infinitepay: { label: 'InfinitePay', accent: null, logo: null, wordmark: 'InfinitePay' },
  aiqfome: { label: 'Aiqfome', accent: '#7A1FA2', logo: '/brands/aiqfome.svg', wordmark: 'aiqfome' },
  keeta: { label: 'KEETA', accent: '#FFE421', logo: '/brands/keeta.jpg', wordmark: 'KEETA' },
  // Round 15 §2: every catalog partner has a human label here (title/alt never show the raw slug again) and the
  // delivery hubs get honest, consistent wordmarks — no invented logos, no monograms in squares.
  'delivery-direto': { label: 'Delivery Direto', accent: null, logo: null, wordmark: 'Delivery Direto' },
  'anota-ai': { label: 'Anota AI', accent: null, logo: null, wordmark: 'Anota AI' },
  'delivery-manager': { label: 'Delivery Manager', accent: null, logo: null, wordmark: 'Delivery Manager' },
  helpness: { label: 'Helpness Entregas', accent: '#8C0D08', logo: '/brands/helpness.jpg', wordmark: 'Helpness' },
  primavera: { label: 'Primavera Delivery', accent: null, logo: null, wordmark: 'Primavera' },
  'mt-entregas': { label: 'MT Entregas', accent: null, logo: null, wordmark: 'MT Entregas' },
  nova: { label: 'Nova Entregas', accent: null, logo: null, wordmark: 'Nova Entregas' },
  happy: { label: 'Happy Entregas', accent: null, logo: null, wordmark: 'Happy Entregas' },
};

// Round 15 §2: the fallback label is the slug with separators turned into spaces and the first letter capitalised —
// a raw slug ("delivery-manager") never reaches the user even for a provider missing from the maps above.
export const providerBrandFull = (provider: string): ProviderBrandIdentity =>
  PROVIDER_BRAND_IDENTITY[provider] ?? { label: providerBrandLabel(provider), accent: null, logo: null, wordmark: provider.slice(0, 2).toUpperCase() };

const providerBrandLabel = (provider: string): string =>
  provider.replace(/[-_]+/g, ' ').replace(/^\w/, character => character.toUpperCase());

// Builds the PUT payload from what the user typed. Only non-empty values of known field keys are sent (the API
// refuses unknown keys), and keys explicitly cleared by the user go to clearCredentials so stored values are removed.
export function buildCredentialPayload(fields: MarketplaceCredentialField[], inputs: Record<string, string>, cleared: string[]): { credentials: Record<string, string>; clearCredentials: string[] } {
  const known = new Set(fields.map(field => field.key));
  const credentials: Record<string, string> = {};
  for (const [key, value] of Object.entries(inputs)) {
    if (!known.has(key)) continue;
    if (typeof value === 'string' && value.trim() !== '') credentials[key] = value.trim();
  }
  const clearCredentials = Array.from(new Set(cleared)).filter(key => known.has(key) && !(key in credentials));
  return { credentials, clearCredentials };
}

// Human status of one provider: what is configured (never the values), what is missing and when it was last saved.
export function credentialSummary(item: MarketplaceProviderInfo, formatDateTime: (value?: string | null) => string): { tone: 'green' | 'amber' | 'slate'; text: string } {
  if (item.configuredKeys.length === 0) return { tone: 'slate', text: 'Sem credenciais cadastradas' };
  const missing = item.missingRequired.length > 0 ? ` · faltam: ${item.missingRequired.join(', ')}` : '';
  const saved = item.credentialsUpdatedAt ? ` · atualizado em ${formatDateTime(item.credentialsUpdatedAt)}` : '';
  return { tone: item.missingRequired.length > 0 ? 'amber' : 'green', text: `${item.configuredKeys.length} campo(s) cadastrado(s)${missing}${saved}` };
}

// Whether the screen should offer saving: providers without a real adapter never accept credentials.
export const credentialFieldsFilled = (fields: MarketplaceCredentialField[], inputs: Record<string, string>): boolean =>
  fields.some(field => (inputs[field.key] ?? '').trim() !== '');

// Homologation is ALWAYS an external fact (the provider certifies the app): until evidence is attached, the
// status is honestly "pendente" — never "homologado" by configuration alone.
export const homologationLabel = (item: MarketplaceProviderInfo): { tone: 'amber'; text: string } => ({
  tone: 'amber',
  text: item.credentialsUpdatedAt ? 'Homologação: pendente no portal do parceiro' : 'Homologação: inicia após o credenciamento',
});

// Tile presentation of a partner inside the Central (reference design): the partner's own brand colour as the
// tile background with the official logo on top — recoloured to white/black exactly like the official brand
// treatments on coloured surfaces (the Simple Icons assets are monochrome, so the filter only restores the
// official contrast) — or an honest typographic wordmark when no official asset exists. Partners whose brand
// colour was never confirmed stay on neutral grey; nothing is invented.
export type ProviderTileWordmark = { main: string; sub?: string; glyph?: { text: string; bg: string; color: string }; className: string; color: string };
// `art` marks an official full-colour square artwork (the brand file already carries its own background): it is drawn
// as the whole mark (rounded square, cover) instead of a monochrome glyph recoloured over the brand colour.
export type ProviderTile = { bg: string; ring: string; logo?: string; art?: boolean; wordmark?: ProviderTileWordmark };

const BRAND_TILES: Record<string, ProviderTile> = {
  ifood: { bg: '#EA1D2C', ring: 'ring-black/20', logo: '/brands/ifood.jpg', art: true },
  mercadopago: { bg: '#00B1EA', ring: 'ring-black/20', logo: '/brands/mercadopago.svg' },
  sumup: { bg: '#1E1C1C', ring: 'ring-white/25', logo: '/brands/sumup.svg' },
  pagseguro: { bg: '#FFC801', ring: 'ring-black/20', logo: '/brands/pagseguro.svg' },
  nubank: { bg: '#820AD1', ring: 'ring-black/20', logo: '/brands/nubank.svg' },
  picpay: { bg: '#21C25E', ring: 'ring-black/20', logo: '/brands/picpay.svg' },
  rappi: { bg: '#FFFFFF', ring: 'ring-black/15', logo: '/brands/rappi.svg' },
  // Round 15 §2: no monogram-in-a-square — the scope forbids letters posing as the brand. Honest wordmarks only.
  'delivery-much': { bg: '#FFFFFF', ring: 'ring-black/15', logo: '/brands/delivery-much.png', art: true },
  '99food': { bg: '#FFB100', ring: 'ring-black/20', wordmark: { main: '99', sub: 'Food', className: 'font-black leading-none', color: '#111111' } },
  getnet: { bg: '#FFCC00', ring: 'ring-black/20', wordmark: { main: 'Getnet', className: 'font-black tracking-tight', color: '#111111' } },
  stone: { bg: '#FFFFFF', ring: 'ring-black/15', logo: '/brands/stone.svg' },
  cielo: { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'Cielo', className: 'font-black tracking-tight', color: '#1E293B' } },
  rede: { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'Rede', className: 'font-black tracking-tight', color: '#1E293B' } },
  pagbank: { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'PagBank', className: 'font-black tracking-tight', color: '#1E293B' } },
  infinitepay: { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'InfinitePay', className: 'font-black tracking-tight', color: '#1E293B' } },
  aiqfome: { bg: '#7A1FA2', ring: 'ring-black/20', logo: '/brands/aiqfome.svg' },
  'delivery-direto': { bg: '#FFFFFF', ring: 'ring-black/15', wordmark: { main: 'Delivery', sub: 'Direto', className: 'font-black leading-tight tracking-tight', color: '#B45309' } },
  'anota-ai': { bg: '#0F172A', ring: 'ring-white/25', wordmark: { main: 'Anota AI', className: 'font-black tracking-tight', color: '#FFFFFF' } },
  keeta: { bg: '#FFE421', ring: 'ring-black/20', logo: '/brands/keeta.jpg', art: true },
  'delivery-manager': { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'Delivery', sub: 'Manager', className: 'font-black leading-tight tracking-tight', color: '#1E293B' } },
  helpness: { bg: '#8C0D08', ring: 'ring-black/20', logo: '/brands/helpness.jpg', art: true },
  primavera: { bg: '#FFFFFF', ring: 'ring-black/15', wordmark: { main: 'Primavera', sub: 'Delivery', className: 'font-black leading-tight', color: '#15803D' } },
  'mt-entregas': { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'MT', sub: 'Entregas', className: 'font-black leading-none', color: '#1E293B' } },
  nova: { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: 'Nova', sub: 'Entregas', className: 'font-black leading-tight', color: '#1E293B' } },
  happy: { bg: '#FFFFFF', ring: 'ring-black/15', wordmark: { main: 'Happy', sub: 'Entregas', className: 'font-black leading-tight', color: '#EA580C' } },
};

export const providerBrandTile = (provider: string): ProviderTile =>
  BRAND_TILES[provider] ?? { bg: '#E2E8F0', ring: 'ring-black/10', wordmark: { main: providerBrandFull(provider).wordmark, className: 'font-black uppercase tracking-tight', color: '#1E293B' } };
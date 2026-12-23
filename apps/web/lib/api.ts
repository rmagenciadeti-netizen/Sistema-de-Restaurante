import { permissionLabel } from './access';

export const API_BASE = '/api-proxy';
export const isAdminApp = process.env.NEXT_PUBLIC_RM_APP === 'admin';
export const userStorageKey = isAdminApp ? 'rm_admin_user' : 'rm_restaurant_user';
export const tokenStorageKey = isAdminApp ? 'rm_admin_token' : 'rm_restaurant_token';
export const unitStorageKey = isAdminApp ? 'rm_admin_unit' : 'rm_restaurant_unit';

export class ApiError extends Error {
  status: number;
  payload: { message?: string; error?: string | null } & Record<string, unknown>;
  constructor(message: string, status: number, payload: ApiError['payload'] = {}) { super(message); this.status = status; this.payload = payload; }
}

const PUBLIC_PATHS = ['/login', '/forgot-password', '/reset-password'];
let redirecting = false;

// Unit chosen by users whose group operates in several units but who have none of their own (see components/access/unit-switcher). The API validates it on every request.
export function selectedUnit(): string | null {
  try { return typeof window === 'undefined' ? null : localStorage.getItem(unitStorageKey); } catch { return null; }
}
export function selectUnit(unitId: string | null) {
  try { if (unitId) localStorage.setItem(unitStorageKey, unitId); else localStorage.removeItem(unitStorageKey); } catch { /* storage unavailable */ }
}

// Every answer carries the version of the user's permissions; when an administrator changes them the new version reaches open sessions right away (see lib/shell-profile).
type AccessVersionListener = (version: number) => void;
let versionListener: AccessVersionListener | null = null;
export function onAccessVersion(listener: AccessVersionListener | null) { versionListener = listener; }
function noteAccessVersion(response: Response) {
  const header = response.headers?.get?.('x-access-version');
  const version = header ? Number(header) : NaN;
  if (Number.isInteger(version) && versionListener) versionListener(version);
}

// Readable text of a refusal by the permission engine (the raw payload stays on ApiError.payload).
const DENIED_CODES = new Set(['PERMISSION_DENIED', 'ROUTE_NOT_AUTHORIZED']);
export const FORBIDDEN_MESSAGE = 'Seu perfil não tem permissão para esta ação.';
function deniedMessage(payload: ApiError['payload']): string | null {
  if (typeof payload.code === 'string' ? !DENIED_CODES.has(payload.code) : payload.message !== 'Insufficient permissions') return null;
  const label = typeof payload.permission === 'string' ? permissionLabel(payload.permission) : null;
  return label && label !== payload.permission ? `${FORBIDDEN_MESSAGE.slice(0, -1)} (${label}).` : FORBIDDEN_MESSAGE;
}

// The cookie mirrors the token so the Next proxy (lib/session-guard.ts) can redirect unauthenticated page requests on the server.
export function setSessionCookie(token: string) {
  document.cookie = `${tokenStorageKey}=${encodeURIComponent(token)}; Path=/; Max-Age=28800; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`;
}
export function clearSessionCookie() { document.cookie = `${tokenStorageKey}=; Path=/; Max-Age=0; SameSite=Lax`; }
export const hasSessionCookie = () => document.cookie.split('; ').some(entry => entry.startsWith(`${tokenStorageKey}=`) && entry.length > tokenStorageKey.length + 1);
// A token in localStorage without the cookie is a leftover (the server already rejected it): forget it so /login does not loop.
export function dropStaleSession() {
  if (localStorage.getItem(tokenStorageKey) && !hasSessionCookie()) { localStorage.removeItem(tokenStorageKey); localStorage.removeItem(userStorageKey); localStorage.removeItem(unitStorageKey); }
}

export function endSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(tokenStorageKey);
  localStorage.removeItem(userStorageKey);
  localStorage.removeItem(unitStorageKey);
  clearSessionCookie();
  if (redirecting || PUBLIC_PATHS.some(path => window.location.pathname.startsWith(path))) return;
  redirecting = true;
  window.location.replace('/login');
}

async function request<T>(path: string, options: RequestInit, withToken: boolean): Promise<T> {
  const token = withToken && typeof window !== 'undefined' ? localStorage.getItem(tokenStorageKey) : null;
  const unit = token ? selectedUnit() : null;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(unit ? { 'X-Unit-Id': unit } : {}),
        ...options.headers,
      },
      cache: 'no-store',
    });
  } catch {
    // The API could not be reached at all (offline, DNS, connection reset, proxy refused): a readable message instead of
    // the browser's raw "Failed to fetch". The session is kept — the server did not reject it — and the next call retries.
    throw new ApiError('Não foi possível conectar ao servidor do RM. Verifique sua conexão e tente novamente.', 0);
  }
  if (token) noteAccessVersion(response);
  if (response.status === 204) return undefined as T;
  // A 401 on an authenticated call means the session is missing, expired or revoked: drop it and send the user to the login screen.
  if (response.status === 401 && withToken) endSession();
  const payload = await response.json().catch(() => ({}));
  // The unit chosen earlier is no longer allowed for the user's group: forget it, so the next calls use the default unit.
  if (response.status === 403 && payload.code === 'UNIT_NOT_ALLOWED' && unit) selectUnit(null);
  const denied = response.status === 403 ? deniedMessage(payload) : null;
  if (denied) throw new ApiError(denied, 403, payload);
  // Restaurant data (fiscal, settings, orders...) is isolated per company; the Master user has none.
  if (response.status === 403 && payload.message === 'Tenant context required') throw new ApiError('Esta tela usa dados de um restaurante e o usuário Master não tem empresa vinculada. Entre com um usuário do restaurante (administrador ou gerente).', 403, payload);
  if (!response.ok) {
    // A gateway/proxy hiccup (502/503/504) usually carries no JSON body: say the service is unavailable instead of a generic failure.
    // 503 is also what GET /health answers when the production database is unreachable; the session is not dropped.
    const outage = [502, 503, 504].includes(response.status);
    const fallback = outage ? `O serviço está temporariamente indisponível (HTTP ${response.status}). Tente novamente em instantes.` : 'Falha ao comunicar com a API';
    throw new ApiError(payload.message ?? payload.error ?? fallback, response.status, payload);
  }
  return payload as T;
}

export function api<T>(path: string, options: RequestInit = {}): Promise<T> { return request<T>(path, options, true); }
// Public endpoints (customer QR menu) must never carry the staff token.
export function publicApi<T>(path: string, options: RequestInit = {}): Promise<T> { return request<T>(path, options, false); }

// Authenticated call for the binary helpers below: same token, unit choice and permission-version tracking as api().
async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem(tokenStorageKey);
  const unit = token ? selectedUnit() : null;
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(unit ? { 'X-Unit-Id': unit } : {}), ...init.headers }, cache: 'no-store' });
  if (token) noteAccessVersion(response);
  return response;
}
// Authenticated binary download (e.g. XML ZIP export); saves the file with the server-provided name.
export async function downloadFile(path: string, fallbackName: string): Promise<Headers> {
  const response = await authorizedFetch(path);
  if (response.status === 401) endSession();
  if (!response.ok) { const payload = await response.json().catch(() => ({})); throw new ApiError((response.status === 403 ? deniedMessage(payload) : null) ?? payload.message ?? 'Falha ao baixar o arquivo', response.status, payload); }
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const link = document.createElement('a'); link.href = URL.createObjectURL(await response.blob()); link.download = name; link.click(); URL.revokeObjectURL(link.href);
  return response.headers;
}
// Authenticated binary fetch that hands the file to the caller (preview in a frame, print, save as...) instead of downloading it right away.
export async function fetchBlob(path: string): Promise<{ blob: Blob; filename: string | null }> {
  const response = await authorizedFetch(path);
  if (response.status === 401) endSession();
  if (!response.ok) { const payload = await response.json().catch(() => ({})); throw new ApiError((response.status === 403 ? deniedMessage(payload) : null) ?? payload.message ?? 'Falha ao baixar o arquivo', response.status, payload); }
  return { blob: await response.blob(), filename: /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? null };
}
// Authenticated raw upload (the file is the request body); used by the migration engine.
export async function uploadFile<T>(path: string, file: File): Promise<T> {
  const response = await authorizedFetch(path, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
  if (response.status === 401) endSession();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(payload.message ?? 'Falha ao enviar o arquivo', response.status, payload);
  return payload as T;
}
export function saveText(text: string, fileName: string, type = 'application/xml') {
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([text], { type })); link.download = fileName; link.click(); URL.revokeObjectURL(link.href);
}

export function errorMessage(error: unknown, fallback: string) { return error instanceof Error ? error.message : fallback; }
export function formatMoney(value: string | number | null | undefined) { return `R$ ${Number(value ?? 0).toFixed(2).replace('.', ',')}`; }
export function formatDateTime(value?: string | null) { return value ? new Date(value).toLocaleString('pt-BR') : '—'; }
export function toIso(localValue: string) { return localValue ? new Date(localValue).toISOString() : undefined; }
// The signed-in user as stored at login. Users without a unit of their own (groups that operate in selected units) work in the unit they chose.
export function storedUser(): { id?: string; unitId?: string | null; role?: string } {
  try {
    const user = JSON.parse(localStorage.getItem(userStorageKey) ?? '{}');
    return user && !user.unitId && selectedUnit() ? { ...user, unitId: selectedUnit() } : user;
  } catch { return {}; }
}

export type ListResponse<T> = { items: T[]; total: number; page?: number; pageSize?: number };
export type Unit = { id: string; name: string; code?: string | null; address?: string | null; status: string; serviceFeePercent?: string | number; waiterSharePercent?: string | number };
export type Employee = { id: string; fullName: string; cpf?: string | null; phone?: string | null; email?: string | null; position?: string | null; status: string; unitId?: string | null };
export type Sector = { id: string; name: string };
export type ProductCategory = { id: string; name: string };
export type Product = { id: string; name: string; isCombo?: boolean; allowFractionalQuantity?: boolean; packagingEnabled?: boolean; packagingPrice?: string | number; stockControlled?: boolean; stockQuantity?: string | number; stockMin?: string | number | null; availableDigitalMenu?: boolean; availableVirtualStore?: boolean; availableWhatsappAi?: boolean; availablePosTerminal?: boolean; code?: string | null; price: string | number; cost?: string | number | null; active: boolean; category?: ProductCategory | null; sector?: Sector | null; unitId?: string | null };
export type Order = { id: string; code: string; channel: string; status: string; customerName?: string | null; tableLabel?: string | null; subtotal?: string | number; discount?: string | number; serviceFee?: string | number; deliveryFee?: string | number; total: string | number; createdAt: string; paymentMethodId?: string | null; paymentLabel?: string | null; paymentEquivalent?: string | null; paymentChangeFor?: string | number | null; payments?: { id: string; amount: string | number; method: string; methodLabel?: string | null }[]; items: { id: string; quantity: number | string; product: { name: string }; modifiers?: OrderItemModifier[] }[] };
export type Tenant = { id: string; name: string; slug: string; plan: string; status: string; _count?: { units: number; users: number }; company?: { legalName: string; tradeName: string; document: string; email: string; phone: string; responsibleName: string } | null };

export type ProductionSector = { id: string; name: string; code?: string | null; color?: string | null; description?: string | null; sortOrder: number; avgPrepMinutes?: number | null; autoPrint: boolean; showOnKds: boolean; active: boolean; unitId?: string | null };
export type Printer = { id: string; name: string; kind: 'KITCHEN' | 'RECEIPT' | 'LABEL'; connectionType: 'NETWORK' | 'USB' | 'SHARED' | 'SERIAL' | 'WINDOWS'; agentId?: string | null; address?: string | null; port?: number | null; paperWidthMm: number; sectorId?: string | null; sector?: { id: string; name: string } | null; isPrimary: boolean; autoCut: boolean; cashDrawer: boolean; active: boolean };
export type WindowsPrinter = { name: string; isDefault?: boolean; driver?: string; port?: string; status?: string };
export type PrintAgent = { id: string; name: string; unitId?: string | null; active: boolean; lastSeenAt?: string | null; createdAt?: string; printers?: WindowsPrinter[]; printersReportedAt?: string | null };
export type PrintJob = { id: string; kind: string; status: string; attempts: number; error?: string | null; createdAt: string; printedAt?: string | null; printer?: { id: string; name: string } | null; sector?: { id: string; name: string } | null };
export type OrderItemModifier = { id: string; optionId?: string | null; name: string; price: string | number; quantity: number };
export type KdsStage = { key: string; label: string; phase: 'PENDING' | 'PREPARING' | 'READY' | 'DELIVERED'; color: string };
export type KdsItem = { id: string; stage?: KdsStage; modifiers?: OrderItemModifier[]; parentItem?: { product: { name: string } } | null; quantity: number | string; notes?: string | null; status: 'PENDING' | 'PREPARING' | 'READY'; createdAt: string; startedAt?: string | null; product: { name: string; sector?: { id: string; name: string; avgPrepMinutes?: number | null } | null }; order: { id: string; code: string; channel: string; tableLabel?: string | null; customerName?: string | null; createdAt: string; priority?: boolean; createdBy?: { name: string } | null } };
export type RestaurantTable = { id: string; unitId: string; label: string; seats: number; qrToken: string; active: boolean };
export type PublicMenu = { restaurant: string; unit: string; table: string; serviceFeePercent: string | number; categories: { id: string | null; name: string; products: PublicProduct[] }[] };
export type PublicOrderResult = { id: string; code: string; status: string; total: string | number; serviceFee: string | number; awaitingConfirmation?: boolean };
export type Customer = { id: string; name: string; phone: string; email?: string | null; birthDate?: string | null; document?: string | null; address?: string | null; street?: string | null; addressNumber?: string | null; complement?: string | null; district?: string | null; zip?: string | null; city?: string | null; cityIbge?: string | null; state?: string | null; stateRegistration?: string | null; contributorIndicator?: string | null; notes?: string | null; marketingConsent: boolean; loyaltyPoints: number; createdAt: string; orders?: { id: string; code: string; channel: string; status: string; total: string | number; createdAt: string }[] };
export type Coupon = { id: string; code: string; type: 'PERCENT' | 'FIXED'; value: string | number; minOrder?: string | number | null; maxUses?: number | null; usedCount: number; validFrom?: string | null; validUntil?: string | null; active: boolean };
export type Reservation = { id: string; unitId: string; tableId?: string | null; table?: { id: string; label: string } | null; customerName: string; phone?: string | null; partySize: number; reservedAt: string; status: 'PENDING' | 'CONFIRMED' | 'SEATED' | 'CANCELLED' | 'NO_SHOW'; notes?: string | null };
export type Supplier = { id: string; name: string; document?: string | null; phone?: string | null; email?: string | null };
export type Ingredient = { id: string; unitId?: string | null; name: string; unitOfMeasure: string; currentStock: string | number; minimumStock?: string | number | null };
export type PurchaseOrder = { id: string; code: string; status: 'DRAFT' | 'RECEIVED' | 'CANCELLED'; total: string | number; dueAt?: string | null; createdAt: string; supplier: { id: string; name: string }; items: { id: string; quantity: string | number; unitCost: string | number; ingredient: { id: string; name: string; unitOfMeasure: string } }[] };
export type InventoryAdjustment = { ingredientId: string; name: string; previous: string | number; counted: string | number; difference: string | number };
export type DeliveryZone = { id: string; name: string; fee: string | number; minOrder?: string | number | null; estimatedMinutes?: number | null; neighborhoods?: string[]; active: boolean };
export type DeliveryJob = { id: string; orderId: string; courierName?: string | null; courierPhone?: string | null; address?: string | null; status: 'PENDING' | 'ASSIGNED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED'; provider?: string | null; createdAt: string; order?: Order };

export type ModifierOption = { id: string; name: string; price: string | number; active?: boolean; sectorId?: string | null; ingredientId?: string | null; ingredientQuantity?: string | number | null };
export type ModifierPricingMode = 'SUM' | 'HIGHEST' | 'AVERAGE';
export type ModifierGroupView = { id: string; name: string; minSelect: number; maxSelect: number; pricingMode?: ModifierPricingMode; options: ModifierOption[] };
export type ModifierGroup = ModifierGroupView & { active: boolean; products?: { productId: string }[] };
export type ProductComposition = { id: string; name: string; isCombo: boolean; comboComponents: { quantity: number; product: { id: string; name: string } }[]; modifierGroups: { groupId: string }[] };
export type PublicProduct = { id: string; name: string; description?: string | null; price: string | number; isCombo?: boolean; allowFractionalQuantity?: boolean; packagingEnabled?: boolean; packagingPrice?: string | number; comboComponents?: { quantity: number; product: { name: string } }[]; modifierGroups?: ModifierGroupView[] };

export type AppUser = { id: string; name: string; username?: string | null; email: string; role: string; status: 'ACTIVE' | 'INACTIVE' | 'BLOCKED'; unitId?: string | null; employeeId?: string | null; commissionPercent?: string | number | null; createdAt: string };
export type Shift = { id: string; employeeId: string; unitId: string; startsAt: string; endsAt: string; position?: string | null; notes?: string | null; employee?: { id: string; fullName: string; position?: string | null } };
export type PaymentCharge = { id: string; orderId: string; provider: string; method: string; amount: string | number; status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED'; qrPayload?: string | null; error?: string | null; createdAt: string; paidAt?: string | null };
export type FiscalDocument = { id: string; orderId: string; provider: string; kind: 'NFCE' | 'NFE'; status: FiscalStatus; series?: string | null; number?: string | null; accessKey?: string | null; documentUrl?: string | null; error?: string | null; createdAt: string; order?: { code: string; total: string | number; customerName?: string | null; customer?: { name: string; document?: string | null } | null };
  environment: 'HOMOLOGATION' | 'PRODUCTION'; protocol?: string | null; statusCode?: string | null; contingency: boolean; attempts: number; lastAttemptAt?: string | null; hasXml?: boolean };
export type FiscalStatus = 'PENDING' | 'AUTHORIZED' | 'REJECTED' | 'CANCELLED' | 'PROCESSING' | 'CONTINGENCY' | 'DENIED';
export type Integration = { id: string; provider: string; name: string; unitId?: string | null; active: boolean; lastUsedAt?: string | null; createdAt: string };
export type ReportOverview = { period: { from: string; to: string }; orders: number; totals: { subtotal: string | null; serviceFee: string | null; deliveryFee: string | null; discount: string | null; total: string | null }; paidExpenses: string | number; paymentsByMethod: { method: string; _count: number; _sum: { amount: string | null } }[]; bestSellers: { productId: string; name: string; quantity: number | null; sales: string | null }[] };
export type WaiterReportRow = { userId: string | null; name: string; orders: number; sales: string | null; serviceFee: string | null; total: string | null };
export type ServiceFeeDistribution = { period: { from: string; to: string }; items: { userId: string | null; name: string; serviceFeeCollected: string; waiterAmount: string; poolAmount: string; commission: string }[]; totals: { serviceFeeCollected: string; waiterAmount: string; poolAmount: string; commission: string } };
export type WhatsappMessage = { id: string; orderId?: string | null; toPhone: string; template: string; status: 'QUEUED' | 'SENT' | 'FAILED'; error?: string | null; createdAt: string; sentAt?: string | null };

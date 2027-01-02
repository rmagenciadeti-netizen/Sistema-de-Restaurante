import { permissionLabel } from './access';
import { resetFetchCache } from './fetch-cache';

export const API_BASE = '/api-proxy';
export const isAdminApp = process.env.NEXT_PUBLIC_RM_APP === 'admin';
export const userStorageKey = isAdminApp ? 'rm_admin_user' : 'rm_restaurant_user';
export const unitStorageKey = isAdminApp ? 'rm_admin_unit' : 'rm_restaurant_unit';
// Only the signed-in profile is kept in localStorage. The session itself lives in an HttpOnly cookie set by the API, never readable by page scripts.
const LEGACY_TOKEN_KEYS = ['rm_restaurant_token', 'rm_admin_token'];
const CSRF_COOKIE = 'rm_csrf';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') return null;
  for (const entry of document.cookie.split('; ')) {
    const index = entry.indexOf('=');
    if (index > 0 && entry.slice(0, index) === name) { try { return decodeURIComponent(entry.slice(index + 1)); } catch { return entry.slice(index + 1); } }
  }
  return null;
}
export function csrfHeaders(method: string): Record<string, string> {
  if (!MUTATING_METHODS.has(method.toUpperCase())) return {};
  const csrf = readCookie(CSRF_COOKIE);
  return csrf ? { 'X-CSRF-Token': csrf } : {};
}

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

// Removes tokens left by older builds (localStorage and the script-written cookie). The HttpOnly session cookie cannot be read or forged by scripts.
export function dropStaleSession() {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LEGACY_TOKEN_KEYS) {
      localStorage.removeItem(key);
      document.cookie = `${key}=; Path=/; Max-Age=0; SameSite=Lax`;
    }
  } catch { /* storage unavailable */ }
}

async function clearSessionCaches() {
  try { navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_SESSION_CACHES' }); } catch { /* service worker unavailable */ }
  try { if ('caches' in window) for (const key of await caches.keys()) if (!key.startsWith('rm-static-')) await caches.delete(key); } catch { /* cache storage unavailable */ }
}

export async function logout() {
  if (typeof window === 'undefined') return;
  try { await fetch(`${API_BASE}/auth/logout`, { method: 'POST', headers: csrfHeaders('POST'), cache: 'no-store', keepalive: true }); } catch { /* the server clears the cookies on the next expired request */ }
  endSession();
}

export function endSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(userStorageKey);
  localStorage.removeItem(unitStorageKey);
  dropStaleSession();
  resetFetchCache();
  void clearSessionCaches();
  if (redirecting || PUBLIC_PATHS.some(path => window.location.pathname.startsWith(path))) return;
  redirecting = true;
  window.location.replace('/login');
}

// Continuity for sessions opened by older builds: the token they kept in localStorage is exchanged for the HttpOnly cookie and the legacy copy is erased.
function readLegacyToken(): string | null {
  try { for (const key of LEGACY_TOKEN_KEYS) { const legacy = localStorage.getItem(key); if (legacy) return legacy; } } catch { /* storage unavailable */ }
  return null;
}
async function exchangeLegacyToken(legacy: string): Promise<boolean> {
  let ok = false;
  try {
    const response = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Authorization: `Bearer ${legacy}` } });
    ok = response.ok;
  } catch { return false; }
  dropStaleSession();
  return ok;
}
export async function migrateLegacySession(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const legacy = readLegacyToken();
  return legacy ? exchangeLegacyToken(legacy) : false;
}

async function request<T>(path: string, options: RequestInit, withToken: boolean): Promise<T> {
  if (withToken && typeof window !== 'undefined') { const legacy = readLegacyToken(); if (legacy) await exchangeLegacyToken(legacy); }
  const unit = withToken && typeof window !== 'undefined' ? selectedUnit() : null;
  const method = (options.method ?? 'GET').toString();
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(withToken ? csrfHeaders(method) : {}),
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
  if (withToken) noteAccessVersion(response);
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
// Public endpoints (customer QR menu) never depend on the staff session cookie.
export function publicApi<T>(path: string, options: RequestInit = {}): Promise<T> { return request<T>(path, options, false); }

// Authenticated call for the binary helpers below: same token, unit choice and permission-version tracking as api().
async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const unit = selectedUnit();
  const response = await fetch(`${API_BASE}${path}`, { ...init, credentials: 'same-origin', headers: { ...csrfHeaders(init.method ?? 'GET'), ...(unit ? { 'X-Unit-Id': unit } : {}), ...init.headers }, cache: 'no-store' });
  noteAccessVersion(response);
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
export type Unit = { id: string; name: string; code?: string | null; address?: string | null; status: string; serviceFeePercent?: string | number; waiterSharePercent?: string | number; kind?: 'HEADQUARTERS' | 'BRANCH' | 'FRANCHISE' | string | null; franchiseeName?: string | null; royaltyPercent?: string | number | null };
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
export type DeliveryJob = { id: string; orderId: string; courierName?: string | null; courierPhone?: string | null; address?: string | null; status: 'PENDING' | 'ASSIGNED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED'; provider?: string | null; createdAt: string; courierLatitude?: number | null; courierLongitude?: number | null; courierLocationAt?: string | null; order?: Order };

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
  environment: 'HOMOLOGATION' | 'PRODUCTION'; protocol?: string | null; statusCode?: string | null; contingency: boolean; attempts: number; lastAttemptAt?: string | null; hasXml?: boolean; qrVersion?: number | null; receipt?: string | null };
export type FiscalStatus = 'PENDING' | 'AUTHORIZED' | 'REJECTED' | 'CANCELLED' | 'PROCESSING' | 'CONTINGENCY' | 'DENIED';
export type Integration = { id: string; provider: string; name: string; unitId?: string | null; active: boolean; lastUsedAt?: string | null; createdAt: string };
export type ReportOverview = { period: { from: string; to: string }; orders: number; totals: { subtotal: string | null; serviceFee: string | null; deliveryFee: string | null; discount: string | null; total: string | null }; paidExpenses: string | number; paymentsByMethod: { method: string; _count: number; _sum: { amount: string | null } }[]; bestSellers: { productId: string; name: string; quantity: number | null; sales: string | null }[] };
export type WaiterReportRow = { userId: string | null; name: string; orders: number; sales: string | null; serviceFee: string | null; total: string | null };
export type ServiceFeeDistribution = { period: { from: string; to: string }; items: { userId: string | null; name: string; serviceFeeCollected: string; waiterAmount: string; poolAmount: string; commission: string }[]; totals: { serviceFeeCollected: string; waiterAmount: string; poolAmount: string; commission: string } };
export type WhatsappMessage = { id: string; orderId?: string | null; toPhone: string; template: string; status: 'QUEUED' | 'SENT' | 'FAILED'; error?: string | null; createdAt: string; sentAt?: string | null };

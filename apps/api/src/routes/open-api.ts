import { Router, type Request, type Response } from 'express';
import { DeliveryStatus, OrderStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { apiRequestContext, getApiContext, requireApiKey, sendApiError } from '../lib/api-credentials';
import { buildOpenApiDocument, OPEN_API_VERSION } from '../lib/openapi';

// Partner Open API v1 (machine-to-machine): scoped API keys, cursor pagination, structured errors and a call log for the developer portal.
export const openApiRoutes = Router();
openApiRoutes.use(apiRequestContext);

const n = (value: unknown) => Number(value ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;

const route = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await handler(req, res); }
  catch (error) {
    const context = getApiContext(res);
    console.error(JSON.stringify({ level: 'error', service: 'partner-api', requestId: context?.requestId, path: req.originalUrl.split('?')[0], message: error instanceof Error ? error.message : String(error) }));
    if (!res.headersSent) sendApiError(res, 500, 'INTERNAL_ERROR', 'Erro interno ao processar a chamada.');
  }
};

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(64).optional(),
  updatedSince: z.string().datetime({ offset: true }).optional(),
  unitId: z.string().uuid().optional(),
  status: z.string().max(40).optional(),
});
type ParsedQuery = z.infer<typeof querySchema>;

const parseQuery = (req: Request, res: Response): ParsedQuery | null => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) { sendApiError(res, 400, 'VALIDATION_FAILED', 'Parâmetros inválidos.', parsed.error.flatten()); return null; }
  const credential = getApiContext(res).credential!;
  if (credential.unitId && parsed.data.unitId && parsed.data.unitId !== credential.unitId) {
    sendApiError(res, 403, 'UNIT_NOT_ALLOWED', 'Esta chave está vinculada a outra unidade.');
    return null;
  }
  return parsed.data;
};

const effectiveUnit = (res: Response, query: ParsedQuery) => getApiContext(res).credential!.unitId ?? query.unitId ?? null;
const productUnitFilter = (unitId: string | null) => (unitId ? { OR: [{ unitId }, { unitId: null }] } : {});
const since = (query: ParsedQuery) => (query.updatedSince ? { gte: new Date(query.updatedSince) } : undefined);

type Page<T> = { rows: T[]; hasMore: boolean; nextCursor: string | null };
const paginate = <T>(rows: T[], limit: number, idOf: (row: T) => string): Page<T> => {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  return { rows: pageRows, hasMore, nextCursor: hasMore && last ? idOf(last) : null };
};
const meta = (page: { hasMore: boolean; nextCursor: string | null }, limit: number) => ({ limit, hasMore: page.hasMore, nextCursor: page.nextCursor });
// A cursor must point at a row visible to the same credential; otherwise Prisma would paginate from another tenant's row or silently return an empty page.
const cursorArgs = async (exists: (cursor: string) => Promise<{ id: string } | null>, cursor?: string) => {
  if (!cursor) return undefined;
  const found = await exists(cursor);
  return found ? { cursor: { id: found.id }, skip: 1 } : null;
};
const invalidCursor = (res: Response) => sendApiError(res, 400, 'INVALID_CURSOR', 'Cursor de paginação inválido ou expirado.');

const mapProduct = (row: { id: string; name: string; code: string | null; barcode: string | null; categoryId: string | null; price: unknown; active: boolean; unitId: string | null; stockControlled: boolean; stockQuantity: unknown; stockMin: unknown; updatedAt: Date }) => ({
  id: row.id, name: row.name, code: row.code, barcode: row.barcode, categoryId: row.categoryId, price: n(row.price), active: row.active, unitId: row.unitId,
  stockControlled: row.stockControlled, stockQuantity: n(row.stockQuantity), stockMin: row.stockMin === null ? null : n(row.stockMin), updatedAt: row.updatedAt,
});
const productSelect = { id: true, name: true, code: true, barcode: true, categoryId: true, price: true, active: true, unitId: true, stockControlled: true, stockQuantity: true, stockMin: true, updatedAt: true } as const;

const mapPayment = (row: { id: string; orderId: string | null; method: string; methodLabel: string | null; amount: unknown; status: string; paidAt: Date; unitId: string | null }) => ({
  id: row.id, orderId: row.orderId, method: row.method, methodLabel: row.methodLabel, amount: n(row.amount), status: row.status, paidAt: row.paidAt, unitId: row.unitId,
});
const paymentSelect = { id: true, orderId: true, method: true, methodLabel: true, amount: true, status: true, paidAt: true, unitId: true } as const;

openApiRoutes.get('/openapi.json', (_req, res) => res.json(buildOpenApiDocument()));
openApiRoutes.get('/v1/status', (_req, res) => res.json({ data: { status: 'ok', apiVersion: OPEN_API_VERSION, time: new Date().toISOString() } }));

openApiRoutes.get('/v1/me', requireApiKey(), route(async (_req, res) => {
  const credential = getApiContext(res).credential!;
  const row = await prisma.apiCredential.findUnique({ where: { id: credential.id }, select: { id: true, name: true, mode: true, scopes: true, unitId: true, rateLimitPerMin: true, expiresAt: true, lastUsedAt: true } });
  return res.json({ data: row });
}));

openApiRoutes.get('/v1/products', requireApiKey('catalog:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const unitId = effectiveUnit(res, query);
  const where = { tenantId: getApiContext(res).credential!.tenantId, ...productUnitFilter(unitId), ...(since(query) ? { updatedAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.product.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.product.findMany({
    where, select: productSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({ data: page.rows.map(mapProduct), meta: meta(page, query.limit) });
}));

openApiRoutes.get('/v1/products/:id', requireApiKey('catalog:read'), route(async (req, res) => {
  const credential = getApiContext(res).credential!;
  const row = await prisma.product.findFirst({
    where: { id: req.params.id, tenantId: credential.tenantId, ...(credential.unitId ? { OR: [{ unitId: credential.unitId }, { unitId: null }] } : {}) },
    select: { ...productSelect, description: true, category: { select: { id: true, name: true } }, unitPrices: { select: { unitId: true, price: true, updatedAt: true } } },
  });
  if (!row) return sendApiError(res, 404, 'PRODUCT_NOT_FOUND', 'Produto não encontrado.');
  const { description, category, unitPrices, ...base } = row;
  return res.json({ data: { ...mapProduct(base), description, category, unitPrices: unitPrices.map(item => ({ unitId: item.unitId, price: n(item.price), updatedAt: item.updatedAt })) } });
}));

openApiRoutes.get('/v1/categories', requireApiKey('catalog:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const where = { tenantId: getApiContext(res).credential!.tenantId };
  const cursor = await cursorArgs(id => prisma.productCategory.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.productCategory.findMany({
    where, select: { id: true, name: true, parentId: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({ data: page.rows, meta: meta(page, query.limit) });
}));

openApiRoutes.get('/v1/stock/products', requireApiKey('stock:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const credential = getApiContext(res).credential!;
  const unitId = effectiveUnit(res, query);
  const where = { tenantId: credential.tenantId, AND: [...(unitId ? [{ OR: [{ unitId }, { unitId: null }] }] : []), { OR: [{ stockControlled: true }, { stockMin: { not: null } }] }], ...(since(query) ? { updatedAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.product.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.product.findMany({
    where,
    select: { id: true, name: true, unitId: true, stockQuantity: true, stockMin: true, updatedAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({
    data: page.rows.map(row => ({ productId: row.id, name: row.name, unitId: row.unitId, quantity: n(row.stockQuantity), minimum: row.stockMin === null ? null : n(row.stockMin), belowMinimum: row.stockMin !== null && n(row.stockQuantity) <= n(row.stockMin), updatedAt: row.updatedAt })),
    meta: meta(page, query.limit),
  });
}));

openApiRoutes.get('/v1/stock/ingredients', requireApiKey('stock:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const credential = getApiContext(res).credential!;
  const unitId = effectiveUnit(res, query);
  const where = { tenantId: credential.tenantId, active: true, ...(unitId ? { unitId } : {}), ...(since(query) ? { updatedAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.ingredient.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.ingredient.findMany({
    where,
    select: { id: true, name: true, unitOfMeasure: true, unitId: true, currentStock: true, minimumStock: true, expiresAt: true, updatedAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({
    data: page.rows.map(row => ({ id: row.id, name: row.name, unitOfMeasure: row.unitOfMeasure, unitId: row.unitId, currentStock: n(row.currentStock), minimumStock: row.minimumStock === null ? null : n(row.minimumStock), belowMinimum: row.minimumStock !== null && n(row.currentStock) <= n(row.minimumStock), expiresAt: row.expiresAt, updatedAt: row.updatedAt })),
    meta: meta(page, query.limit),
  });
}));

openApiRoutes.get('/v1/orders', requireApiKey('orders:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  if (query.status && !(Object.values(OrderStatus) as string[]).includes(query.status)) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Status de pedido inválido.');
  const credential = getApiContext(res).credential!;
  const unitId = effectiveUnit(res, query);
  const where = { tenantId: credential.tenantId, ...(unitId ? { unitId } : {}), ...(query.status ? { status: query.status as OrderStatus } : {}), ...(since(query) ? { updatedAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.order.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.order.findMany({
    where,
    select: { id: true, code: true, status: true, channel: true, unitId: true, customerName: true, tableLabel: true, subtotal: true, serviceFee: true, deliveryFee: true, discount: true, total: true, priority: true, createdAt: true, updatedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({ data: page.rows.map(row => ({ ...row, subtotal: n(row.subtotal), serviceFee: n(row.serviceFee), deliveryFee: n(row.deliveryFee), discount: n(row.discount), total: n(row.total) })), meta: meta(page, query.limit) });
}));

openApiRoutes.get('/v1/orders/:id', requireApiKey('orders:read'), route(async (req, res) => {
  const credential = getApiContext(res).credential!;
  const row = await prisma.order.findFirst({
    where: { id: req.params.id, tenantId: credential.tenantId, ...(credential.unitId ? { unitId: credential.unitId } : {}) },
    select: {
      id: true, code: true, status: true, channel: true, unitId: true, customerName: true, tableLabel: true, subtotal: true, serviceFee: true, deliveryFee: true, discount: true, total: true, priority: true, createdAt: true, updatedAt: true,
      items: { select: { id: true, productId: true, product: { select: { name: true } }, quantity: true, unitPrice: true, total: true, notes: true, status: true } },
      payments: { select: paymentSelect },
      deliveryJob: { select: { id: true, status: true, courierName: true, provider: true, dispatchedAt: true, deliveredAt: true } },
    },
  });
  if (!row) return sendApiError(res, 404, 'ORDER_NOT_FOUND', 'Pedido não encontrado.');
  const { items, payments, deliveryJob, ...base } = row;
  return res.json({
    data: {
      ...base, subtotal: n(base.subtotal), serviceFee: n(base.serviceFee), deliveryFee: n(base.deliveryFee), discount: n(base.discount), total: n(base.total),
      items: items.map(item => ({ id: item.id, productId: item.productId, productName: item.product.name, quantity: n(item.quantity), unitPrice: n(item.unitPrice), total: n(item.total), notes: item.notes, status: item.status })),
      payments: payments.map(mapPayment), deliveryJob,
    },
  });
}));

openApiRoutes.get('/v1/customers', requireApiKey('customers:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const where = { tenantId: getApiContext(res).credential!.tenantId, ...(since(query) ? { updatedAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.customer.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.customer.findMany({
    where,
    select: { id: true, name: true, phone: true, email: true, city: true, state: true, loyaltyPoints: true, createdAt: true, updatedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({ data: page.rows, meta: meta(page, query.limit) });
}));

openApiRoutes.get('/v1/payments', requireApiKey('payments:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const credential = getApiContext(res).credential!;
  const unitId = effectiveUnit(res, query);
  const where = { tenantId: credential.tenantId, ...(unitId ? { unitId } : {}), ...(since(query) ? { paidAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.payment.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.payment.findMany({
    where, select: paymentSelect, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({ data: page.rows.map(mapPayment), meta: meta(page, query.limit) });
}));

openApiRoutes.get('/v1/deliveries', requireApiKey('deliveries:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  if (query.status && !(Object.values(DeliveryStatus) as string[]).includes(query.status)) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Status de entrega inválido.');
  const credential = getApiContext(res).credential!;
  const unitId = effectiveUnit(res, query);
  const where = { tenantId: credential.tenantId, ...(unitId ? { unitId } : {}), ...(query.status ? { status: query.status as DeliveryStatus } : {}), ...(since(query) ? { updatedAt: since(query) } : {}) };
  const cursor = await cursorArgs(id => prisma.deliveryJob.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }), query.cursor);
  if (cursor === null) return invalidCursor(res);
  const rows = await prisma.deliveryJob.findMany({
    where,
    select: { id: true, orderId: true, status: true, courierName: true, provider: true, unitId: true, dispatchedAt: true, deliveredAt: true, createdAt: true, updatedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1, ...cursor,
  });
  const page = paginate(rows, query.limit, row => row.id);
  return res.json({ data: page.rows, meta: meta(page, query.limit) });
}));

openApiRoutes.get('/v1/units', requireApiKey('units:read'), route(async (req, res) => {
  const query = parseQuery(req, res); if (!query) return;
  const credential = getApiContext(res).credential!;
  const units = await prisma.unit.findMany({
    where: { tenantId: credential.tenantId, ...(credential.unitId ? { id: credential.unitId } : {}) },
    select: { id: true, name: true, code: true, kind: true, status: true }, orderBy: { name: 'asc' }, take: 100,
  });
  return res.json({ data: units });
}));

openApiRoutes.get('/v1/reports/sales', requireApiKey('reports:read'), route(async (req, res) => {
  const parsed = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), unitId: z.string().uuid().optional() }).safeParse(req.query);
  if (!parsed.success) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Informe from e to em ISO 8601 (ex.: 2026-12-01T00:00:00Z).', parsed.error.flatten());
  const from = new Date(parsed.data.from); const to = new Date(parsed.data.to);
  if (from > to) return sendApiError(res, 400, 'VALIDATION_FAILED', 'from deve ser anterior a to.');
  if (to.getTime() - from.getTime() > 366 * 86_400_000) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Período máximo de 366 dias.');
  const credential = getApiContext(res).credential!;
  if (credential.unitId && parsed.data.unitId && parsed.data.unitId !== credential.unitId) return sendApiError(res, 403, 'UNIT_NOT_ALLOWED', 'Esta chave está vinculada a outra unidade.');
  const unitId = credential.unitId ?? parsed.data.unitId ?? null;
  const orders = await prisma.order.findMany({ where: { tenantId: credential.tenantId, ...(unitId ? { unitId } : {}), createdAt: { gte: from, lte: to } }, select: { status: true, total: true, createdAt: true } });
  const completed = orders.filter(order => order.status === OrderStatus.COMPLETED);
  const revenue = round2(completed.reduce((sum, order) => sum + n(order.total), 0));
  const byDay = new Map<string, { orders: number; revenue: number }>();
  for (const order of completed) {
    const key = order.createdAt.toISOString().slice(0, 10);
    const day = byDay.get(key) ?? { orders: 0, revenue: 0 };
    day.orders += 1; day.revenue += n(order.total);
    byDay.set(key, day);
  }
  return res.json({
    data: {
      from, to, orders: completed.length, revenue, averageTicket: completed.length > 0 ? round2(revenue / completed.length) : null,
      cancelledOrders: orders.filter(order => order.status === OrderStatus.CANCELLED).length,
      byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, orders: value.orders, revenue: round2(value.revenue) })),
    },
  });
}));

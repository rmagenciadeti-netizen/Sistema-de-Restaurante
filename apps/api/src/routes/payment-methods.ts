import { Router } from 'express';
import { PaymentMethod } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { allowRead, ALL_TENANT_ROLES, MANAGEMENT_ROLES } from '../lib/permissions';
import { activeFilter, audit, isUniqueViolation, listQuerySchema, validationError } from '../lib/registry';
import { DEFAULT_PAYMENT_METHODS, methodProblem, paymentOptions, paysOnline } from '../lib/payment-methods';
import { normalizePixKey } from '../lib/pix';

export const paymentMethodRoutes = Router();
paymentMethodRoutes.use(requireAuth, requireTenant, allowRead(ALL_TENANT_ROLES, MANAGEMENT_ROLES));

export { DEFAULT_PAYMENT_METHODS };

const fields = {
  name: z.string().trim().min(2).max(60),
  equivalent: z.nativeEnum(PaymentMethod),
  active: z.boolean(), showLocal: z.boolean(), showStore: z.boolean(), showApp: z.boolean(),
  allowChange: z.boolean(), requireDocument: z.boolean(),
  sortOrder: z.number().int().min(0).max(9999),
  // Digital menu: offered for delivery / pickup, the message under the name, and the Pix key of a method equivalent to PIX.
  storeDelivery: z.boolean(), storePickup: z.boolean(),
  storeNote: z.string().trim().max(200).nullable(),
  pixKey: z.string().trim().max(77).nullable(),
};
const createSchema = z.object({
  name: fields.name, equivalent: fields.equivalent.default(PaymentMethod.OTHER),
  active: fields.active.default(true), showLocal: fields.showLocal.default(true), showStore: fields.showStore.default(true), showApp: fields.showApp.default(true),
  allowChange: fields.allowChange.default(false), requireDocument: fields.requireDocument.default(false), sortOrder: fields.sortOrder.default(0),
  storeDelivery: fields.storeDelivery.default(true), storePickup: fields.storePickup.default(true), storeNote: fields.storeNote.optional(), pixKey: fields.pixKey.optional(),
});
// A change names only what it changes: nothing is filled in with a default (zod's partial() would reset every field that was not sent).
const changeSchema = z.object(fields).partial();
const conflict = { message: 'Já existe uma forma de pagamento com esse nome.' };
// The key is saved the way the bank wants it; an empty message or key means "none".
const cleaned = <T extends { pixKey?: string | null; storeNote?: string | null }>(data: T): T => ({
  ...data,
  ...(data.pixKey !== undefined ? { pixKey: data.pixKey && data.pixKey.trim() ? normalizePixKey(data.pixKey)?.key ?? data.pixKey.trim() : null } : {}),
  ...(data.storeNote !== undefined ? { storeNote: data.storeNote && data.storeNote.trim() ? data.storeNote.trim() : null } : {}),
});

// Declared before any `/:id` route so that "options" is never read as an id.
paymentMethodRoutes.get('/options', async (req, res, next) => {
  try {
    const items = await paymentOptions(prisma, req.auth!.tenantId!);
    return res.json({ items: items.map(option => ({
      id: option.id, name: option.name, equivalent: option.equivalent, allowChange: option.allowChange, showLocal: option.showLocal, showStore: option.showStore, showApp: option.showApp,
      requireDocument: option.requireDocument, sortOrder: option.sortOrder, storeDelivery: option.storeDelivery, storePickup: option.storePickup, storeNote: option.storeNote, payOnline: paysOnline(option),
    })) });
  } catch (error) { return next(error); }
});

// Persists the six default methods (skipping names that already exist) so the tenant can edit them.
paymentMethodRoutes.post('/defaults', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const result = await prisma.paymentMethodConfig.createMany({ data: DEFAULT_PAYMENT_METHODS.map((method, index) => ({ tenantId, ...method, sortOrder: index })), skipDuplicates: true });
    await audit(req, 'PAYMENT_METHODS_DEFAULTS_CREATED', 'PaymentMethodConfig', tenantId, { created: result.count });
    return res.status(201).json({ created: result.count });
  } catch (error) { return next(error); }
});

paymentMethodRoutes.get('/', async (req, res, next) => {
  try {
    const query = listQuerySchema.safeParse(req.query); if (!query.success) return res.status(400).json(validationError(query.error));
    const { q, active } = query.data;
    const items = await prisma.paymentMethodConfig.findMany({ where: { tenantId: req.auth!.tenantId!, ...activeFilter(active), ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}) }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 500 });
    return res.json({ items, total: items.length });
  } catch (error) { return next(error); }
});

paymentMethodRoutes.post('/', async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json(validationError(parsed.error));
    const problem = methodProblem(parsed.data.equivalent, parsed.data.pixKey); if (problem) return res.status(400).json({ message: problem });
    const tenantId = req.auth!.tenantId!;
    if (await prisma.paymentMethodConfig.findFirst({ where: { tenantId, name: { equals: parsed.data.name, mode: 'insensitive' } } })) return res.status(409).json(conflict);
    const created = await prisma.paymentMethodConfig.create({ data: { ...cleaned(parsed.data), tenantId } });
    await audit(req, 'PAYMENT_METHOD_CREATED', 'PaymentMethodConfig', created.id);
    return res.status(201).json(created);
  } catch (error) { return isUniqueViolation(error) ? res.status(409).json(conflict) : next(error); }
});

paymentMethodRoutes.patch('/:id', async (req, res, next) => {
  try {
    const parsed = changeSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json(validationError(parsed.error));
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.paymentMethodConfig.findFirst({ where: { id: req.params.id, tenantId } }); if (!current) return res.status(404).json({ message: 'Forma de pagamento não encontrada.' });
    // A method that stops being Pix loses its key; a Pix key is only accepted on a method equivalent to PIX.
    const equivalent = parsed.data.equivalent ?? current.equivalent;
    const pixKey = parsed.data.pixKey !== undefined ? parsed.data.pixKey : equivalent === PaymentMethod.PIX ? current.pixKey : null;
    const problem = methodProblem(equivalent, pixKey); if (problem) return res.status(400).json({ message: problem });
    if (parsed.data.name && await prisma.paymentMethodConfig.findFirst({ where: { tenantId, id: { not: current.id }, name: { equals: parsed.data.name, mode: 'insensitive' } } })) return res.status(409).json(conflict);
    const data = cleaned({ ...parsed.data, ...(parsed.data.pixKey !== undefined || equivalent !== current.equivalent ? { pixKey } : {}) });
    const updated = await prisma.paymentMethodConfig.update({ where: { id: current.id }, data });
    await audit(req, parsed.data.active !== undefined && parsed.data.active !== current.active ? (parsed.data.active ? 'PAYMENT_METHOD_ACTIVATED' : 'PAYMENT_METHOD_DEACTIVATED') : 'PAYMENT_METHOD_UPDATED', 'PaymentMethodConfig', current.id);
    return res.json(updated);
  } catch (error) { return isUniqueViolation(error) ? res.status(409).json(conflict) : next(error); }
});

// Payments store only the `equivalent` enum, never this record, so a delete never breaks history.
paymentMethodRoutes.delete('/:id', async (req, res, next) => {
  try {
    const current = await prisma.paymentMethodConfig.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } }); if (!current) return res.status(404).json({ message: 'Forma de pagamento não encontrada.' });
    await prisma.paymentMethodConfig.delete({ where: { id: current.id } });
    await audit(req, 'PAYMENT_METHOD_DELETED', 'PaymentMethodConfig', current.id);
    return res.json({ deleted: true, deactivated: false });
  } catch (error) { return next(error); }
});

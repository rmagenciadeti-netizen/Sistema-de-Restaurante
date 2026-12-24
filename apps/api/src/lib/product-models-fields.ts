import type { Request } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';

// Product body shared by the plain product routes and the product model routes (pastel, açaí), so both validate and store the same fields.
export const productSchema = z.object({ name: z.string().min(2).max(160), categoryId: z.string().uuid().optional().nullable(), sectorId: z.string().uuid().optional().nullable(), unitId: z.string().uuid().optional().nullable(), code: z.string().max(50).optional().nullable(), description: z.string().max(2000).optional().nullable(), price: z.number().nonnegative(), cost: z.number().nonnegative().optional().nullable(), active: z.boolean().default(true), prepTimeMinutes: z.number().int().nonnegative().optional().nullable(),
  barcode: z.string().trim().max(40).optional().nullable(), favorite: z.boolean().optional(), soldByWeight: z.boolean().optional(), sendToScale: z.boolean().optional(),
  scaleCode: z.number().int().min(1).max(9999999).optional().nullable(), scaleDepartment: z.number().int().min(0).max(99).optional().nullable(), shelfLifeDays: z.number().int().min(0).max(999).optional().nullable(),
  scaleNotes: z.string().trim().max(500).optional().nullable(), ncm: z.string().regex(/^\d{8}$/, 'NCM deve ter 8 dígitos').optional().nullable(), cest: z.string().regex(/^\d{7}$/, 'CEST deve ter 7 dígitos').optional().nullable(),
  taxRuleId: z.string().uuid().optional().nullable(),
  gtin: z.string().regex(/^(\d{8}|\d{12}|\d{13}|\d{14})$/, 'GTIN deve ter 8, 12, 13 ou 14 dígitos').optional().nullable(),
  measureUnit: z.enum(['UN', 'KG', 'G', 'L', 'ML', 'CX', 'PCT', 'PORC']).optional(), localOnly: z.boolean().optional(), isComponent: z.boolean().optional(),
  availableDigitalMenu: z.boolean().optional(), availableVirtualStore: z.boolean().optional(), availableWhatsappAi: z.boolean().optional(), availablePosTerminal: z.boolean().optional(),
  allowNotes: z.boolean().optional(), allowFreePrice: z.boolean().optional(), alwaysShowDescription: z.boolean().optional(), allowFractionalQuantity: z.boolean().optional(), pickupTicket: z.boolean().optional(), allowIngredientRemoval: z.boolean().optional(), allowIngredientSubstitution: z.boolean().optional(), packagingEnabled: z.boolean().optional(), packagingPrice: z.number().min(0).max(9999999999.99).refine(value => new Prisma.Decimal(value).decimalPlaces() <= 2).optional(), stockControlled: z.boolean().optional(), stockMin: z.number().min(0).max(999999999.999).refine(value => new Prisma.Decimal(value).decimalPlaces() <= 3).nullable().optional(), productType: z.enum(['MERCHANDISE', 'RAW_MATERIAL', 'PACKAGING', 'IN_PROCESS', 'FINISHED', 'BY_PRODUCT', 'CONSUMABLE', 'SERVICE', 'OTHER']).optional() });
export const initialStockField = z.number().min(0).max(999999999.999).refine(value => new Prisma.Decimal(value).decimalPlaces() <= 3);
export const createProductSchema = productSchema.extend({ initialStock: initialStockField.optional() });

export const emptyToNull = <T extends { barcode?: string | null; scaleNotes?: string | null }>(data: T): T => ({ ...data, ...(data.barcode !== undefined ? { barcode: data.barcode || null } : {}), ...(data.scaleNotes !== undefined ? { scaleNotes: data.scaleNotes || null } : {}) });
export const duplicateMessage = (error: unknown) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null;
  const target = Array.isArray(error.meta?.target) ? error.meta.target.join(',') : String(error.meta?.target ?? '');
  return target.includes('scaleCode') ? 'Já existe um produto com esse código de balança.' : 'Já existe um produto com esse código.';
};
export async function validateCatalogFields(
  tenantId: string,
  data: {
    sendToScale?: boolean; scaleCode?: number | null; taxRuleId?: string | null;
    localOnly?: boolean; isComponent?: boolean;
    availableDigitalMenu?: boolean; availableVirtualStore?: boolean; availableWhatsappAi?: boolean;
  },
  current?: {
    sendToScale: boolean; scaleCode: number | null;
    localOnly: boolean; isComponent: boolean;
    availableDigitalMenu: boolean; availableVirtualStore: boolean; availableWhatsappAi: boolean;
  },
) {
  if ((data.sendToScale ?? current?.sendToScale) && (data.scaleCode === undefined ? current?.scaleCode : data.scaleCode) == null) return 'Informe o código da balança para enviar o produto à balança.';
  if (data.taxRuleId && !await prisma.taxRule.findFirst({ where: { id: data.taxRuleId, tenantId } })) return 'A regra tributária não pertence a este restaurante.';
  // Coerência dos canais independentes: "somente atendimento local" (localOnly) e "componente" (isComponent) nunca ficam
  // publicados nos canais online — o próprio filtro do catálogo público os oculta. Um pedido que os mantenha marcados
  // ao mesmo tempo criaria um produto que parece publicado mas nunca aparece: rejeitamos a contradição com uma mensagem clara.
  const localOnly = data.localOnly ?? current?.localOnly ?? false;
  const isComponent = data.isComponent ?? current?.isComponent ?? false;
  const virtualStore = data.availableVirtualStore ?? current?.availableVirtualStore ?? true;
  const whatsappAi = data.availableWhatsappAi ?? current?.availableWhatsappAi ?? true;
  const digitalMenu = data.availableDigitalMenu ?? current?.availableDigitalMenu ?? true;
  if (localOnly && (virtualStore || whatsappAi)) return 'Produtos "somente atendimento local" não podem estar disponíveis na loja virtual nem no robô (desmarque esses canais ou desative a opção).';
  if (isComponent && (virtualStore || whatsappAi || digitalMenu)) return 'Produtos "componente" não são vendidos sozinhos online (desmarque os canais Cardápio Digital, Loja Virtual e RM Vendedor IA, ou desative a opção).';
  return null;
}

// Unit-bound users only reach the products of their own unit (or shared ones).
export const productScope = (req: Request, id: string) => ({ id, tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { OR: [{ unitId: req.auth!.unitId }, { unitId: null }] } : {}) });

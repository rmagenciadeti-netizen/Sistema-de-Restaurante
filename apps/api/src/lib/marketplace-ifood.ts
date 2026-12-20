import { Prisma } from '@prisma/client';
import { MarketplaceProvider } from './providers';

export class IfoodProvider implements MarketplaceProvider {
  readonly name = 'ifood';

  async sendStatusUpdate(externalId: string, status: string, context: { tenantId: string; unitId?: string | null; payload?: any }): Promise<void> {
    const statusMap: Record<string, string> = {
      PREPARING: 'CONFIRMED',
      READY: 'READY_FOR_PICKUP',
      DISPATCHED: 'DISPATCHED',
      COMPLETED: 'CONCLUDED',
      CANCELLED: 'CANCELLED',
    };

    const ifoodStatus = statusMap[status];
    if (!ifoodStatus) return;

    console.log(`[iFood] Notificando status ${ifoodStatus} para pedido ${externalId} (Tenant: ${context.tenantId})`);
  }

  async syncProduct(product: { code: string; price: string; active: boolean }, context: { tenantId: string; unitId?: string | null }): Promise<void> {
    console.log(`[iFood] Sincronizando produto ${product.code} (Preço: ${product.price}, Ativo: ${product.active}) para tenant ${context.tenantId}`);
  }
}

export const ifoodProvider = new IfoodProvider();

export async function notifyIfoodStatus(tx: Prisma.TransactionClient, orderId: string, status: string) {
  const externalOrder = await tx.externalOrder.findUnique({
    where: { orderId },
    select: { source: true, externalId: true, payload: true, tenantId: true },
  });

  if (!externalOrder || externalOrder.source !== 'ifood') return;

  await ifoodProvider.sendStatusUpdate(externalOrder.externalId, status, {
    tenantId: externalOrder.tenantId,
    payload: externalOrder.payload,
  });
}

export async function syncProductToIfood(tx: Prisma.TransactionClient, productId: string) {
  const product = await tx.product.findUnique({ where: { id: productId } });
  if (!product || !product.code) return;

  await ifoodProvider.syncProduct(
    { code: product.code, price: product.price.toString(), active: product.active },
    { tenantId: product.tenantId, unitId: product.unitId }
  );
}

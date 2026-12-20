import { Prisma, MarketplaceProvider, marketplaceProviders } from './providers';
import { Integration } from '@prisma/client';

export class IfoodProvider implements MarketplaceProvider {
  name = 'iFood';
  slug = 'ifood';

  async notifyStatus(tx: Prisma.TransactionClient, orderId: string, status: string): Promise<void> {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { externalOrder: true, integration: true }
    });

    if (!order?.externalOrder || order.externalOrder.source !== 'ifood') return;

    const config = order.integration.config as any;
    if (!config?.token) return;

    // Mapeamento de status RM -> iFood
    const statusMap: Record<string, string> = {
      'PREPARING': 'CONFIRMED',
      'READY': 'READY_FOR_PICKUP',
      'DISPATCHED': 'DISPATCHED',
      'COMPLETED': 'CONCLUDED',
      'CANCELLED': 'CANCELLED'
    };

    const ifoodStatus = statusMap[status];
    if (!ifoodStatus) return;

    console.log(`[iFood] Notificando status ${ifoodStatus} para pedido ${order.externalOrder.externalId}`);
    
    // Aqui viria a chamada real para a API do iFood
    // try {
    //   await fetch(`${process.env.IFOOD_API_URL}/order/v1.0/orders/${order.externalOrder.externalId}/statuses/${ifoodStatus}`, {
    //     method: 'POST',
    //     headers: { 'Authorization': `Bearer ${config.token}` }
    //   });
    // } catch (error) {
    //   console.error('[iFood] Erro ao notificar status:', error);
    // }
  }

  async syncProduct(tx: Prisma.TransactionClient, productId: string): Promise<void> {
    const product = await tx.product.findUnique({ where: { id: productId } });
    if (!product) return;

    const integrations = await tx.integration.findMany({
      where: { provider: 'ifood', active: true }
    });

    for (const integration of integrations) {
      console.log(`[iFood] Sincronizando produto ${product.name} na integração ${integration.name}`);
      // Lógica de sincronização de preço/disponibilidade iFood
    }
  }
}

export const ifoodProvider = new IfoodProvider();

export async function notifyIfoodStatus(tx: Prisma.TransactionClient, orderId: string, status: string) {
  await ifoodProvider.notifyStatus(tx, orderId, status);
}

export async function syncProductToIfood(tx: Prisma.TransactionClient, productId: string) {
  await ifoodProvider.syncProduct(tx, productId);
}

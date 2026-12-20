import { Prisma, PrismaClient } from '@prisma/client';
import { MarketplaceProvider, marketplaceProviders } from './providers';
import { loadMarketplaceConfig } from './marketplace-config';

type DbClient = Prisma.TransactionClient | PrismaClient;

export class RmConnectProvider implements MarketplaceProvider {
  readonly name = 'rm-connect';

  async sendStatusUpdate(externalId: string, status: string, context: { tenantId: string; unitId?: string | null; payload?: any }): Promise<void> {
    const config = await loadMarketplaceConfig();

    if (!config.enabled || !config.url || !config.token) {
      console.log(`[RM Connect] Mock: Status ${status} para pedido ${externalId} (Tenant: ${context.tenantId})`);
      return;
    }

    try {
      const response = await fetch(`${config.url}/v1/orders/${externalId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.token}`,
          'X-Tenant-ID': context.tenantId,
        },
        body: JSON.stringify({
          status,
          remoteOrderId: externalId,
          timestamp: new Date().toISOString(),
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[RM Connect] Falha na resposta (${response.status}): ${errorText}`);
      }
    } catch (error) {
      console.error(`[RM Connect] Erro na requisição para RM Connect:`, error);
    }
  }

  async syncProduct(product: { code: string; price: string; active: boolean }, context: { tenantId: string; unitId?: string | null }): Promise<void> {
    const config = await loadMarketplaceConfig();

    if (!config.enabled || !config.url || !config.token) {
      console.log(`[RM Connect] Mock Sync: Produto ${product.code} (Preço: ${product.price}, Ativo: ${product.active})`);
      return;
    }

    try {
      await fetch(`${config.url}/v1/products/${product.code}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.token}`,
          'X-Tenant-ID': context.tenantId,
        },
        body: JSON.stringify({
          price: product.price,
          active: product.active,
          unitId: context.unitId,
          timestamp: new Date().toISOString(),
        }),
      });
    } catch (error) {
      console.error(`[RM Connect] Erro ao sincronizar produto ${product.code}:`, error);
    }
  }
}

export async function syncProductToMarketplaces(db: DbClient, tenantId: string, product: { code: string | null; price: Prisma.Decimal | string; active: boolean }, unitId?: string | null): Promise<void> {
  if (!product.code) return;
  const integrations = await db.integration.findMany({
    where: { tenantId, active: true },
    select: { provider: true },
  });

  const providers = [...new Set(integrations.map((i: { provider: string }) => i.provider))];

  for (const providerName of providers) {
    const provider = marketplaceProviders.get(providerName);
    if (provider) {
      provider.syncProduct({
        code: product.code,
        price: product.price.toString(),
        active: product.active,
      }, { tenantId, unitId }).catch(err => {
        console.error(`[Marketplace] Erro ao sincronizar produto ${product.code} no provedor ${providerName}:`, err);
      });
    }
  }
}

export async function notifyMarketplaceStatus(db: DbClient, orderId: string, status: string): Promise<void> {
  const externalOrder = await db.externalOrder.findUnique({
    where: { orderId },
    select: { source: true, externalId: true, payload: true, tenantId: true },
  });

  if (!externalOrder) return;

  const provider = marketplaceProviders.get(externalOrder.source);
  if (!provider) return;

  provider.sendStatusUpdate(externalOrder.externalId, status, {
    tenantId: externalOrder.tenantId,
    payload: externalOrder.payload,
  }).catch(err => {
    console.error(`[Marketplace] Erro ao notificar ${externalOrder.source} sobre status ${status} do pedido ${orderId}:`, err);
  });
}

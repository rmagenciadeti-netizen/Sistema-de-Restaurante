import { OrderChannel, Prisma, PrismaClient } from '@prisma/client';
import { loadSettings, type TenantSettingsData } from './settings';
import { brl, enqueueAutoMessage, orderLabel, scheduledSuffix } from './whatsapp-auto';
import { tenantAllowsModule } from './licensing';

type Db = PrismaClient | Prisma.TransactionClient;
type Vars = Record<string, string | number | null | undefined>;

export type OrderNoticeKey = 'order_received' | 'order_confirmed' | 'order_preparing' | 'order_ready' | 'order_out_for_delivery' | 'order_delivered' | 'order_completed' | 'order_cancelled';

const MAX_ITEM_LINES = 15;

export type NoticeItem = { quantity: Prisma.Decimal | number; weightKg?: Prisma.Decimal | number | null; notes?: string | null; product: { name: string }; modifiers?: { name: string; quantity: number }[] };

const comma = (value: number, places: number) => value.toFixed(places).replace('.', ',');

function amountText(item: NoticeItem): string {
  if (item.weightKg != null && Number(item.weightKg) > 0) return `${comma(Number(item.weightKg), 3)} kg`;
  const quantity = Number(item.quantity);
  return `${Number.isInteger(quantity) ? quantity : comma(quantity, 3).replace(/,?0+$/, '')}x`;
}

// The items of an order as a short list a customer can check against what they asked for (extras and remarks included, never more than a screenful).
export function itemsText(items: NoticeItem[]): string {
  const lines = items.slice(0, MAX_ITEM_LINES).map(item => {
    const extras = (item.modifiers ?? []).slice(0, 4).map(modifier => `+ ${modifier.quantity > 1 ? `${modifier.quantity}x ` : ''}${modifier.name}`);
    const remark = item.notes?.trim();
    return `• ${amountText(item)} ${item.product.name}${extras.length ? ` (${extras.join(', ')})` : ''}${remark ? ` — ${remark.slice(0, 80)}` : ''}`;
  });
  if (items.length > MAX_ITEM_LINES) lines.push(`… e mais ${items.length - MAX_ITEM_LINES} item(ns)`);
  return lines.join('\n');
}

export type NoticeOrder = {
  code: string; number: number | null; channel: OrderChannel; total: Prisma.Decimal; deliveryFee: Prisma.Decimal; scheduledFor: Date | null;
  customer: { name: string; phone: string };
  deliveryJob: { address: string | null; courierName: string | null } | null;
  items: NoticeItem[];
};

// Everything an automatic order message can say about the order. Variables that do not apply to this order (no address on a pickup, no courier yet) are empty, and the ones
// that start a new line carry their own line break, so a text never has holes in it.
export function orderNoticeVars(order: NoticeOrder, settings: Pick<TenantSettingsData, 'fulfillment' | 'hours'>): Vars {
  const delivery = order.channel === OrderChannel.DELIVERY;
  const pickup = order.channel === OrderChannel.TAKEAWAY;
  const address = delivery ? order.deliveryJob?.address?.trim() || null : null;
  const { estimatedTime, deliveryMinutes, pickupMinutes } = settings.fulfillment;
  const minutes = estimatedTime && !order.scheduledFor ? (delivery ? deliveryMinutes : pickup ? pickupMinutes : 0) : 0;
  return {
    // Cloud API templates read orderCode / customerName; the editable texts read the Portuguese names.
    orderCode: order.code, customerName: order.customer.name, nome: order.customer.name.split(' ')[0] || 'cliente', pedido: orderLabel(order), total: brl(order.total),
    itens: itemsText(order.items),
    modalidade: delivery ? `\n\n*Entrega*${address ? ` — ${address}` : ''}` : pickup ? '\n\n*Retirada no local*' : '',
    taxa: delivery && order.deliveryFee.gt(0) ? `Taxa de entrega: ${brl(order.deliveryFee)}\n` : '',
    previsao: minutes > 0 ? `\n⏱️ Previsão: cerca de ${minutes} min` : '',
    endereco: address ? `\n📍 ${address}` : '',
    proximo: delivery ? ' Assim que o entregador sair, avisamos você por aqui.' : pickup ? ' Já pode retirar o seu pedido.' : '',
    entregador: order.deliveryJob?.courierName ? ` com ${order.deliveryJob.courierName}` : '',
    agendado: scheduledSuffix(order.scheduledFor, settings.hours.timezone),
  };
}

// Queues the message of one step of an order (received, preparing, ready, out for delivery, completed, cancelled) for the phone registered on the order. The customer does not
// have to have written first or ever: the order is the relationship. Read from the database so every step says the same, current things (final total, address, courier).
// Never sent: for orders that came from a marketplace (it notifies its own customers), nor for orders typed in by staff when the PDV switch "Avisar cliente por WhatsApp" is off.
// The restaurant's own switches (all messages, each message, customers who asked to stop) are applied by enqueueAutoMessage.
export async function enqueueOrderNotice(db: Db, key: OrderNoticeKey, ref: { id: string; tenantId: string }, options: { notifyCustomer?: boolean } = {}): Promise<boolean> {
  if (!(await tenantAllowsModule(db, ref.tenantId, 'wa-order-notices'))) return false;
  const order = await db.order.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId },
    select: {
      id: true, tenantId: true, code: true, number: true, channel: true, total: true, deliveryFee: true, scheduledFor: true, createdByUserId: true,
      customer: { select: { name: true, phone: true } },
      deliveryJob: { select: { address: true, courierName: true } },
      externalOrder: { select: { id: true } },
      items: { where: { parentItemId: null, status: { not: 'CANCELLED' } }, select: { quantity: true, weightKg: true, notes: true, product: { select: { name: true } }, modifiers: { select: { name: true, quantity: true } } } },
    },
  });
  if (!order?.customer || order.externalOrder) return false;
  const settings = await loadSettings(db, order.tenantId);
  const vars = orderNoticeVars({ ...order, customer: order.customer }, settings);
  // Aviso ao estabelecimento: pedido que chegou sozinho (WhatsApp ou loja on-line), não o digitado pela própria equipe.
  const alertPhone = settings.whatsapp.orderAlertPhone;
  if (key === 'order_received' && !order.createdByUserId && alertPhone.replace(/\D/g, '').length >= 10) {
    const text = `🔔 *Novo pedido ${orderLabel(order)}*\nCliente: ${order.customer.name} (${order.customer.phone})${vars.modalidade}\n\n${vars.itens}\n\n*Total:* ${vars.total}`;
    await db.whatsappMessage.createMany({ data: [{ tenantId: order.tenantId, orderId: order.id, toPhone: alertPhone, template: 'free_text', dedupKey: `order:${order.id}:alert`, payload: { text } }], skipDuplicates: true });
  }
  // Quem já foi respondido na própria conversa não recebe o aviso repetido; o estabelecimento continua sendo avisado acima.
  if (options.notifyCustomer === false) return false;
  if (order.createdByUserId && !settings.pdv.whatsappNotify) return false;
  // Cada etapa de um pedido é avisada uma única vez.
  return enqueueAutoMessage(db, { tenantId: order.tenantId, key, phone: order.customer.phone, orderId: order.id, dedupKey: `order:${order.id}:${key}`, vars });
}

// Whether the restaurant's WhatsApp number is connected right now and something is really looking after it (the same freshness rule the connection screen uses).
export async function whatsappIsConnected(db: Db, tenantId: string): Promise<boolean> {
  const session = await db.whatsappSession.findUnique({ where: { tenantId }, select: { desired: true, status: true, heartbeatAt: true } });
  return session?.desired === 'CONNECTED' && session.status === 'CONNECTED' && Boolean(session.heartbeatAt && Date.now() - session.heartbeatAt.getTime() < 120_000);
}

// Whether a customer who orders right now will really be told about each step: the restaurant keeps its automatic messages on and its WhatsApp number is connected at this
// moment. The digital menu says so on the confirmation only when it is true.
export async function ordersAreAnnouncedByWhatsapp(db: Db, tenantId: string): Promise<boolean> {
  const [settings, connected] = await Promise.all([loadSettings(db, tenantId), whatsappIsConnected(db, tenantId)]);
  return settings.whatsapp.autoMessagesEnabled && connected;
}

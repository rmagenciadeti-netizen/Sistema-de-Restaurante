import { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './prisma';
import { brl } from './whatsapp-auto';
import { localParts } from './scheduling';
import { loadSettings } from './settings';
import { effectiveModules, tenantAllowsModule } from './licensing';

// RM Comunicação 360° — engine for marketing campaigns, birthday sends and WhatsApp report deliveries.
// Everything goes out through the same WhatsAppMessage outbox as every other automatic message: the QR session
// manager (free_text path) or the Cloud worker does the real sending, so retries, the conversation history and the
// outbox panel are the same for all of them. Nothing here talks to WhatsApp directly.
type Db = PrismaClient | Prisma.TransactionClient;

export const digitsOf = (phone: string) => phone.replace(/\D/g, '');

// Queues one marketing message with a dedup key: a second attempt for the same key (worker restart, double
// schedule, retry) is swallowed by the unique index instead of sending twice. Opt-out is honoured here; the event
// row keeps the reason visible in the campaign report.
export async function enqueueCampaignMessage(db: Db, args: { tenantId: string; campaignId: string; phone: string; body: string; customerName?: string | null }): Promise<'QUEUED' | 'SKIPPED'> {
  const digits = digitsOf(args.phone);
  if (digits.length < 10) return 'SKIPPED';
  const optedOut = await db.whatsappConversation.findFirst({ where: { tenantId: args.tenantId, optOut: true, phone: { endsWith: digits.slice(-8) } }, select: { id: true } });
  if (optedOut) {
    await db.marketingCampaignEvent.upsert({
      where: { campaignId_phone: { campaignId: args.campaignId, phone: args.phone } },
      create: { tenantId: args.tenantId, campaignId: args.campaignId, phone: args.phone, status: 'SKIPPED', detail: 'Cliente pediu para não receber (opt-out).' },
      update: {},
    });
    return 'SKIPPED';
  }
  let message: { id: string };
  try {
    message = await db.whatsappMessage.create({
      data: {
        tenantId: args.tenantId,
        toPhone: args.phone,
        template: 'free_text',
        dedupKey: `campaign:${args.campaignId}:${digits}`,
        payload: { text: renderCampaignBody(args.body, args.customerName ?? null) },
      },
      select: { id: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'QUEUED'; // already queued earlier
    throw error;
  }
  await db.marketingCampaignEvent.upsert({
    where: { campaignId_phone: { campaignId: args.campaignId, phone: args.phone } },
    create: { tenantId: args.tenantId, campaignId: args.campaignId, phone: args.phone, status: 'QUEUED', whatsappMessageId: message.id },
    update: {},
  });
  return 'QUEUED';
}

// Mirrors the fate of a campaign message from the outbox onto its campaign event (SENT / FAILED), so the campaign
// screen counts delivered and failed from the real send. Messages without a campaign dedup key are ignored.
export async function syncCampaignEventStatus(db: Db, message: { tenantId: string; dedupKey?: string | null }, status: 'SENT' | 'FAILED', detail?: string | null) {
  const match = message.dedupKey?.match(/^campaign:([^:]+):(\d+)$/);
  if (!match) return;
  const digits = match[2];
  await db.marketingCampaignEvent.updateMany({
    where: { tenantId: message.tenantId, campaignId: match[1], status: 'QUEUED', phone: { endsWith: digits.slice(-8) } },
    data: status === 'SENT' ? { status: 'SENT', detail: null } : { status: 'FAILED', detail: detail ? detail.slice(0, 300) : null },
  }).catch((error: unknown) => console.error('campaign event sync failed', message.tenantId, error instanceof Error ? error.message : error));
}

export const renderCampaignBody = (body: string, customerName: string | null) => customerName?.trim() ? body.replaceAll('{{nome}}', customerName.trim()) : body.replace(/{{nome}},?\s*/g, '');

// Audience of one campaign: opted-in customers of the tenant (unit when the campaign is scoped to one), with the
// optional filters (minimum completed orders / days since the last order).
export async function campaignAudience(db: Db, campaign: { tenantId: string; unitId: string | null; onlyOptedIn: boolean; audienceMinOrders: number | null; audienceDaysSince: number | null }) {
  const customers = await db.customer.findMany({
    where: {
      tenantId: campaign.tenantId,
      ...(campaign.unitId ? { unitId: campaign.unitId } : {}),
      ...(campaign.onlyOptedIn ? { marketingConsent: true } : {}),
      phone: { not: '' },
    },
    select: { id: true, name: true, phone: true, _count: { select: { orders: { where: { status: 'COMPLETED' } } } } },
    take: 5000,
  });
  const cutoff = campaign.audienceDaysSince === null ? null : new Date(Date.now() - campaign.audienceDaysSince * 86_400_000);
  const recent = new Set<string>();
  if (cutoff !== null) {
    const lastOrders = await db.order.findMany({ where: { tenantId: campaign.tenantId, status: 'COMPLETED', createdAt: { gte: cutoff } }, select: { customerId: true }, distinct: ['customerId'] });
    for (const row of lastOrders) if (row.customerId) recent.add(row.customerId);
  }
  return customers.filter(customer => {
    if (campaign.audienceMinOrders !== null && customer._count.orders < campaign.audienceMinOrders) return false;
    if (cutoff !== null && !recent.has(customer.id)) return false;
    return true;
  });
}

// Queues the send for one campaign and returns the counters. Used by the scheduler (scheduledFor reached) and by
// the manual "send now" of the campaigns screen.
export async function dispatchCampaign(db: Db, tenantId: string, campaignId: string) {
  const campaign = await db.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!campaign) return null;
  const audience = await campaignAudience(db, campaign);
  let queued = 0; let skipped = 0;
  for (const customer of audience) {
    const result = await enqueueCampaignMessage(db, { tenantId, campaignId, phone: customer.phone, body: campaign.body, customerName: customer.name });
    if (result === 'QUEUED') queued += 1; else skipped += 1;
  }
  await db.marketingCampaign.update({ where: { id: campaignId }, data: { status: 'ACTIVE', startedAt: campaign.startedAt ?? new Date(), finishedAt: new Date() } });
  return { total: audience.length, queued, skipped };
}

// Runs the scheduled campaigns whose time has come (per tenant timezone), restricted to the tenants whose
// licenses allow campaigns. Idempotent: events and outbox rows are unique per (campaign, phone) and per dedup
// key, so a second pass never double-sends.
export async function runScheduledCampaigns(db: PrismaClient, now = new Date(), tenantIds?: string[]) {
  const campaigns = await db.marketingCampaign.findMany({ where: { status: 'SCHEDULED', scheduledFor: { lte: now }, ...(tenantIds ? { tenantId: { in: tenantIds } } : {}) }, select: { id: true, tenantId: true } });
  let queued = 0;
  for (const campaign of campaigns) {
    try { queued += (await dispatchCampaign(db, campaign.tenantId, campaign.id))?.queued ?? 0; }
    catch (error) { console.error('campaign dispatch error', campaign.tenantId, campaign.id, error instanceof Error ? error.message : error); }
  }
  return queued;
}

// Birthdays of the day (tenant timezone), computed from the stored date. Idempotent per year: the dedup key
// carries the day, so the worker can run every cycle without ever congratulating the same person twice.
// `dayOverride` (YYYY-MM-DD in the tenant timezone) lets ops/tests run a specific calendar day without the server
// timezone shifting the date.
export async function runBirthdaySends(db: PrismaClient, tenantId: string, timeZone: string, now = new Date(), dayOverride?: string) {
  const localDay = dayOverride ?? localParts(now, timeZone).day;
  const month = Number(localDay.slice(5, 7)); const day = Number(localDay.slice(8, 10));
  const restaurant = (await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name || '';
  const [customers, optedOutRows] = await Promise.all([
    db.customer.findMany({
      where: { tenantId, marketingConsent: true, birthDate: { not: null }, phone: { not: '' } },
      select: { name: true, phone: true, birthDate: true },
      take: 2000,
    }),
    db.whatsappConversation.findMany({ where: { tenantId, optOut: true }, select: { phone: true } }),
  ]);
  const optedOut = new Set(optedOutRows.map(row => digitsOf(row.phone ?? '').slice(-8)).filter(Boolean));
  let queued = 0;
  for (const customer of customers) {
    if (!customer.birthDate) continue;
    const date = new Date(customer.birthDate);
    if (date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) continue;
    const digits = digitsOf(customer.phone);
    if (digits.length < 10) continue;
    if (optedOut.has(digits.slice(-8))) continue; // customer asked not to receive messages
    const first = customer.name.trim().split(' ')[0] || 'amigo(a)';
    const body = `Feliz aniversário, ${first}! 🎉🎂\n\nToda a equipe do ${restaurant} deseja um dia incrível. Comemore com a gente! 💛`;
    try {
      await db.whatsappMessage.create({ data: { tenantId, toPhone: customer.phone, template: 'free_text', dedupKey: `birthday:${localDay}:${digits}`, payload: { text: body } } });
      queued += 1;
    } catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error; }
  }
  return queued;
}

// ---- WhatsApp reports (recipients with permissions + schedules) ----

export type ReportKind = 'HOURLY' | 'CASH_CLOSE' | 'DAILY' | 'FINANCIAL';

export const REPORT_KINDS: { kind: ReportKind; label: string }[] = [
  { kind: 'HOURLY', label: 'Vendas por hora (últimas 24h)' },
  { kind: 'CASH_CLOSE', label: 'Resumo do último fechamento de caixa' },
  { kind: 'DAILY', label: 'Resumo do dia (donos e administradores)' },
  { kind: 'FINANCIAL', label: 'Resumo financeiro do mês (donos e administradores)' },
];

// UTC instant of 00:00 of a calendar day (YYYY-MM-DD) in the tenant timezone; the server runs in UTC, so a local
// midnight cannot be built with `new Date(day + 'T00:00:00')`.
export function localDayStart(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const target = Date.UTC(year, month - 1, date);
  let guess = new Date(target + 12 * 3_600_000);
  for (let pass = 0; pass < 2; pass += 1) {
    const local = localParts(guess, timeZone);
    const [ly, lm, ld] = local.day.split('-').map(Number);
    const dayShift = Date.UTC(ly, lm - 1, ld) - target;
    guess = new Date(guess.getTime() - dayShift - local.minutes * 60_000);
  }
  return guess;
}

// Builds the report text from real data of the tenant/unit. One branch per kind so a new report only adds a line
// in REPORT_KINDS and a branch here.
export async function buildReportText(db: PrismaClient, tenantId: string, unitId: string | null, kind: ReportKind, timeZone: string, now = new Date()): Promise<string> {
  const local = localParts(now, timeZone);
  const restaurant = (await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name || 'RM Restaurant';
  const scope = unitId ? { tenantId, unitId } : { tenantId };
  if (kind === 'HOURLY') {
    const payments = await db.payment.findMany({ where: { ...scope, status: 'CONFIRMED', paidAt: { gte: new Date(now.getTime() - 24 * 3_600_000) } }, select: { amount: true, paidAt: true }, take: 10000 });
    const byHour = new Map<number, { total: number; count: number }>();
    for (const payment of payments) {
      const hour = Math.floor(localParts(payment.paidAt, timeZone).minutes / 60);
      const bucket = byHour.get(hour) ?? { total: 0, count: 0 };
      bucket.total += Number(payment.amount); bucket.count += 1;
      byHour.set(hour, bucket);
    }
    const lines = [...byHour.entries()].sort(([a], [b]) => a - b).map(([hour, bucket]) => `${String(hour).padStart(2, '0')}h — ${bucket.count} pedido(s), ${brl(bucket.total)}`);
    return `📊 *Vendas por hora* — ${restaurant}\n${local.day} (${timeZone})\n\n${lines.length ? lines.join('\n') : 'Sem vendas nas últimas 24h.'}`;
  }
  if (kind === 'CASH_CLOSE') {
    const session = await db.cashSession.findFirst({ where: { ...scope, status: 'CLOSED' }, orderBy: { closedAt: 'desc' }, include: { payments: true } });
    if (!session) return `💵 *Fechamento de caixa* — ${restaurant}\n\nNenhum caixa fechado ainda.`;
    const byMethod = new Map<string, number>();
    for (const payment of session.payments) byMethod.set(payment.method, (byMethod.get(payment.method) ?? 0) + Number(payment.amount));
    const lines = [...byMethod.entries()].map(([method, total]) => `${method}: ${brl(total)}`);
    const diff = Number(session.closingAmount ?? 0) - Number(session.expectedAmount ?? 0);
    return `💵 *Fechamento de caixa* — ${restaurant}\n${local.day} ${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}\n\nAbertura: ${brl(session.openingAmount)}\nEsperado: ${brl(session.expectedAmount ?? 0)}\nContado: ${brl(session.closingAmount ?? 0)}\nDiferença: ${brl(diff)}${diff === 0 ? ' ✅' : ' ⚠️'}\n\n${lines.join('\n')}`;
  }
  if (kind === 'DAILY') {
    const dayStart = localDayStart(local.day, timeZone);
    const orders = await db.order.findMany({ where: { ...scope, status: 'COMPLETED', createdAt: { gte: dayStart } }, select: { total: true }, take: 10000 });
    const revenue = orders.reduce((sum, order) => sum + Number(order.total), 0);
    const ticket = orders.length ? revenue / orders.length : 0;
    return `📈 *Resumo do dia* — ${restaurant}\n${local.day}\n\nPedidos concluídos: ${orders.length}\nFaturamento: ${brl(revenue)}\nTicket médio: ${brl(ticket)}`;
  }
  // FINANCIAL: month-to-date paid income, expenses and the balance (owner/administrator report).
  const monthStart = localDayStart(`${local.day.slice(0, 7)}-01`, timeZone);
  const [income, expense] = await Promise.all([
    db.financialEntry.aggregate({ where: { ...scope, type: 'INCOME', status: 'PAID', settledAt: { gte: monthStart } }, _sum: { paidAmount: true } }),
    db.financialEntry.aggregate({ where: { ...scope, type: 'EXPENSE', status: 'PAID', settledAt: { gte: monthStart } }, _sum: { paidAmount: true } }),
  ]);
  const balance = Number(income._sum?.paidAmount ?? 0) - Number(expense._sum?.paidAmount ?? 0);
  return `💼 *Resumo financeiro do mês* — ${restaurant}\n${local.day.slice(0, 7)}\n\nReceitas: ${brl(Number(income._sum?.paidAmount ?? 0))}\nDespesas: ${brl(Number(expense._sum?.paidAmount ?? 0))}\nSaldo: ${brl(balance)}`;
}

// Delivers one report kind to every active recipient allowed to receive it. Used by the schedule runner below and
// by the cash-close hook. The slot (schedule+day, or cash-close id) keeps the dedup key unique per run.
export async function deliverReport(db: PrismaClient, tenantId: string, unitId: string | null, kind: ReportKind, slot: string) {
  const [settings, recipients] = await Promise.all([
    loadSettings(db, tenantId),
    db.reportRecipient.findMany({ where: { tenantId, active: true, reports: { has: kind } } }),
  ]);
  let queued = 0;
  for (const recipient of recipients) {
    if (unitId && recipient.unitId && recipient.unitId !== unitId) continue;
    const digits = digitsOf(recipient.phone);
    if (digits.length < 10) continue;
    const text = await buildReportText(db, tenantId, recipient.unitId ?? unitId, kind, settings.hours.timezone);
    try {
      await db.whatsappMessage.create({ data: { tenantId, toPhone: recipient.phone, template: 'free_text', dedupKey: `rsched:${slot}:${kind}:${digits}`, payload: { text } } });
      queued += 1;
    } catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error; }
  }
  return queued;
}

// Runs every active schedule whose local time has come, restricted to the given tenants (when passed). Called by
// `runComunicacaoForAllTenants`; the dedup key carries the slot (day+hour for HOURLY, day for the others), so
// running it twice never double-sends.
// Whether a schedule's local time has come, given minutes since local midnight. HOURLY fires once per hour at the
// chosen minute; the others once per day at hour:minute. The dedup slot in the outbox makes repeats harmless.
export function isScheduleDue(kind: string, timeOfDay: string, minutesOfDay: number) {
  const hourNow = Math.floor(minutesOfDay / 60);
  const minuteNow = minutesOfDay % 60;
  const [scheduleHour = 0, scheduleMinute = 0] = timeOfDay.split(':').map(Number);
  return kind === 'HOURLY' ? minuteNow >= scheduleMinute : (hourNow === scheduleHour && minuteNow >= scheduleMinute);
}

// Slot of a schedule that is already due at `now` (labelled in the tenant timezone): HOURLY is due once per hour at
// the chosen minute, and a pass in the following minutes (worker ticks every 15 minutes, or restarted) still covers
// the last due hour; the others once per day at hour:minute, with a same-day catch-up after a restart. Returns null
// when nothing is due yet. The outbox dedup key `rsched:{id}:{slot}:{kind}:{digits}` makes re-runs harmless.
export function scheduleSlotFor(kind: string, timeOfDay: string, now: Date, timeZone: string): { slot: string; weekday: number } | null {
  const local = localParts(now, timeZone);
  const [scheduleHour = 0, scheduleMinute = 0] = timeOfDay.split(':').map(Number);
  if (kind === 'HOURLY') {
    const slotTime = local.minutes % 60 >= scheduleMinute ? now : new Date(now.getTime() - 3_600_000);
    const slotLocal = localParts(slotTime, timeZone);
    return { slot: `${slotLocal.day}:${Math.floor(slotLocal.minutes / 60)}`, weekday: local.weekday };
  }
  if (local.minutes < scheduleHour * 60 + scheduleMinute) return null;
  return { slot: local.day, weekday: local.weekday };
}

export async function runReportSchedules(db: PrismaClient, now = new Date(), tenantIds?: string[]) {
  const schedules = await db.reportSchedule.findMany({ where: { active: true, ...(tenantIds ? { tenantId: { in: tenantIds } } : {}) } });
  let sent = 0;
  for (const schedule of schedules) {
    try {
      const settings = await loadSettings(db, schedule.tenantId);
      const timeZone = settings.hours.timezone;
      const due = scheduleSlotFor(schedule.kind, schedule.timeOfDay, now, timeZone);
      if (!due) continue;
      if (schedule.weekdays.length > 0 && schedule.kind !== 'HOURLY' && !schedule.weekdays.includes(due.weekday)) continue;
      const alreadyRan = schedule.lastRunAt ? scheduleSlotFor(schedule.kind, schedule.timeOfDay, schedule.lastRunAt, timeZone)?.slot === due.slot : false;
      if (alreadyRan) continue;
      const slot = `${schedule.id}:${due.slot}`;
      const queued = await deliverReport(db, schedule.tenantId, schedule.unitId, schedule.kind as ReportKind, slot);
      sent += queued;
      await db.reportSchedule.update({ where: { id: schedule.id }, data: { lastRunAt: now, lastResult: `${queued} mensagem(ns) na fila` } });
    } catch (error) { console.error('report schedule error', schedule.tenantId, schedule.id, error instanceof Error ? error.message : error); }
  }
  return sent;
}

// Delivery dispatch: one automatic WhatsApp message to the courier with the order summary and the customer's
// address. A failure never blocks the dispatch itself.
export async function notifyCourierDispatch(order: {
  tenantId: string; id: string; code?: string | null; total: Prisma.Decimal | number | string | null; deliveryJob?: { address?: string | null; courierName?: string | null } | null;
  customer?: { name: string | null; phone: string | null } | null;
}, courierPhone: string | null | undefined, customerAddress: string | null | undefined) {
  const digits = courierPhone ? digitsOf(courierPhone) : '';
  if (digits.length < 10) return false;
  try {
    if (!(await tenantAllowsModule(prisma, order.tenantId, 'wa-order-notices'))) return false;
    const settings = await loadSettings(prisma, order.tenantId);
    if (!settings.whatsapp.autoMessagesEnabled) return false;
    const total = brl(order.total ?? 0);
    const label = order.code ? `#${order.code}` : `#${order.id.slice(0, 8)}`;
    const customer = order.customer?.name?.trim() || 'cliente';
    const address = (customerAddress || order.deliveryJob?.address || '').trim();
    const text = `🛵 *Nova entrega* ${label}\n\nCliente: ${customer}\nEndereço: ${address || 'verificar no painel'}\nValor: ${total}\n\nBom trabalho!`;
    await prisma.whatsappMessage.create({ data: { tenantId: order.tenantId, toPhone: courierPhone as string, template: 'free_text', dedupKey: `courier:${order.id}`, payload: { text } } });
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return true; // already notified for this order
    console.error('courier notify failed', order.tenantId, order.id, error instanceof Error ? error.message : error);
    return false;
  }
}

// Runs the full RM Comunicação 360° pass for every active tenant whose license allows it: scheduled campaigns
// (`wa-marketing`/`wa-campaigns`), birthdays (`wa-birthdays`) and report schedules (`wa-reports`). Returns the
// number of messages queued in the outbox. The license check reuses the same `effectiveModules` rule as the API.
export async function runComunicacaoForAllTenants(db: PrismaClient, now = new Date()) {
  const blocked = new Set((await db.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key));
  const tenants = await db.tenant.findMany({
    where: { status: { in: ['ACTIVE', 'TRIAL'] } },
    select: { id: true, modules: { select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } } },
  });
  let queued = 0;
  for (const tenant of tenants) {
    try {
      const modules = effectiveModules(tenant.modules, blocked, now);
      const settings = await loadSettings(db, tenant.id);
      if (modules.includes('wa-campaigns') || modules.includes('wa-marketing')) queued += await runScheduledCampaigns(db, now, [tenant.id]);
      if (modules.includes('wa-birthdays') && settings.whatsapp.autoMessagesEnabled) queued += await runBirthdaySends(db, tenant.id, settings.hours.timezone, now);
      if (modules.includes('wa-reports') && settings.whatsapp.autoMessagesEnabled) queued += await runReportSchedules(db, now, [tenant.id]);
    } catch (error) { console.error('wa-comunicacao error', tenant.id, error instanceof Error ? error.message : error); }
  }
  return queued;
}

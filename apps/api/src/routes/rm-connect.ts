import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { can } from '../lib/access/can';
import { MARKETPLACE_PROVIDER_FIELDS, RM_CONNECT_PARTNERS, SUPPORTED_MARKETPLACE_PROVIDERS, loadMarketplaceProviderCredentials, upsertMarketplaceProviderCredentials, type SupportedMarketplaceProvider } from '../lib/marketplace-provider-config';
import { establishmentComplete, derivePartnerStatus, homologationProtocol, type ExternalStatus, type PartnerStatusInput, type PartnerStatus } from '../lib/partner-setup';
import { DDA_STATUS_LABEL, boletoToInput, dedupeKeyOf, duplicateProblem, payableAlreadyExists, payableDraft, rankSuppliers, settledValue, type DdaBoletoInput } from '../lib/dda';
import { runIfoodPollCycle } from '../lib/ifood-poll';
import { safeSection, type DegradedSection } from '../lib/command-center';
import {
  BANK_CREDENTIAL_INSTITUTIONS, BANK_ENVIRONMENTS, BANK_OPERATION_KEYS, BANK_OPERATION_LABELS,
  clearBankCredentials, environmentStatus, findBankCredentialInstitution, findBankServiceDef, missingRequiredKeys, probeBankService,
  publicServiceDef, readRowCredentials, saveBankCredentials, validateBankCredentialValues,
  type BankEnvironment, type BankOperationKey,
} from '../lib/bank-credentials';
import {
  CredentialFileError, assertCredentialFilePassword, credentialsWithCredentialFiles, listInstitutionCredentialFiles,
  publicCredentialFile, refreshCredentialFileWithPassword, removeBankCredentialFile, removeCredentialFilesForService,
  saveBankCredentialFile, type PublicCredentialFile,
} from '../lib/bank-credential-files';

// RM Connect — the single management surface of every partner: catalog, per-partner credentials (in
// integrations.ts), connection tests, the establishment setup + homologation flow and the DDA of the banking
// module. Nothing here invents an integration: the catalog states for each partner how it can be used today.

export const rmConnectRoutes = Router();
rmConnectRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

const isSupported = (provider: string): provider is SupportedMarketplaceProvider =>
  (SUPPORTED_MARKETPLACE_PROVIDERS as readonly string[]).includes(provider);

// Status derived per partner, combining the stored setup row, the credential state and (for the iFood) the live
// polling history. The raw inputs stay honest: no field is assumed. Every lookup degrades independently — a
// pending migration or a connection hiccup never takes the whole catalog down.
async function deriveForProvider(tenantId: string, provider: SupportedMarketplaceProvider, degraded: DegradedSection[] = []) {
  const [setup, credentials, config] = await Promise.all([
    safeSection('RM Connect · cadastro do parceiro', () => prisma.partnerSetup.findUnique({ where: { tenantId_provider: { tenantId, provider } } }), null, degraded),
    safeSection('RM Connect · credenciais', () => loadMarketplaceProviderCredentials(tenantId, provider), null, degraded),
    // The lastTest* columns came with a late migration; when they are missing the state still loads without them
    // (test fields read as null) instead of failing the whole catalog.
    safeSection('RM Connect · último teste', async () => {
      try {
        return await prisma.marketplaceProviderConfig.findUnique({ where: { tenantId_provider: { tenantId, provider } }, select: { lastTestAt: true, lastTestOk: true, lastTestMessage: true, credentialsUpdatedAt: true } });
      } catch (error) {
        if (error instanceof Error && /lastTest(At|Ok|Message).*does not exist/i.test(error.message)) {
          return await prisma.marketplaceProviderConfig.findUnique({ where: { tenantId_provider: { tenantId, provider } }, select: { credentialsUpdatedAt: true } });
        }
        throw error;
      }
    }, null, degraded),
  ]);
  const fields = MARKETPLACE_PROVIDER_FIELDS[provider].fields;
  const missingRequired = fields.filter(field => field.required && !credentials?.[field.key]);
  const ifoodRun = provider === 'ifood'
    ? await safeSection('RM Connect · ciclo iFood', () => prisma.ifoodSyncRun.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, select: { consecutiveFailures: true, totalCreated: true, lastStatus: true } }), null, degraded)
    : null;
  const credentialsConfigured = missingRequired.length === 0 && Boolean(credentials);
  const lastTestOk = (config as { lastTestOk?: boolean | null } | null)?.lastTestOk;
  const input: PartnerStatusInput = {
    establishmentComplete: establishmentComplete(setup ?? {}),
    credentialsConfigured,
    missingRequiredCredentials: missingRequired.length,
    lastTestOk: lastTestOk ?? (credentialsConfigured ? null : false),
    protocol: setup?.protocol ?? null,
    externalStatus: (setup?.externalStatus as ExternalStatus | null) ?? null,
    suspended: false,
    lastCycleFailed: ifoodRun ? ifoodRun.consecutiveFailures > 0 : false,
    ordersFlowing: ifoodRun ? ifoodRun.totalCreated > 0 : Boolean((setup?.operations as { ordersReceived?: number } | null)?.ordersReceived),
  };
  return { setup, credentials, config, missingRequired, ifoodRun, derived: derivePartnerStatus(input), degraded };
}

// GET /rm-connect/catalog — every partner with its category, honest integration mode, capabilities and the
// derived homologation status for this company.
rmConnectRoutes.get('/catalog', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const degraded: DegradedSection[] = [];
    const items = await Promise.all(SUPPORTED_MARKETPLACE_PROVIDERS.map(async provider => {
      const entry = RM_CONNECT_PARTNERS[provider];
      const { config, derived, missingRequired } = await deriveForProvider(tenantId, provider, degraded);
      const test = config as { credentialsUpdatedAt?: Date | null; lastTestAt?: Date | null; lastTestOk?: boolean | null; lastTestMessage?: string | null } | null;
      return {
        provider, ...entry,
        status: derived.status, statusLabel: derived.status.replace(/_/g, ' '), missing: derived.missing,
        credentialsUpdatedAt: test?.credentialsUpdatedAt ?? null, lastTestAt: test?.lastTestAt ?? null,
        lastTestOk: test?.lastTestOk ?? null, lastTestMessage: test?.lastTestMessage ?? null,
        missingRequiredCount: missingRequired.length,
      };
    }));
    return res.json({ items, degraded });
  } catch (error) { return next(error); }
});
// GET /rm-connect/overview — the header indicators of the RM Connect screen. Everything is aggregated from the
// same real sources the catalog and the worker use: the derived partner statuses, the external orders actually
// received (ExternalOrder), the last poller cycle (iFood/PartnerSyncRun), the webhook log of the last 7 days and
// the active inbound channels. A source that fails degrades alone (safeSection) — never the whole header.
rmConnectRoutes.get('/overview', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const degraded: DegradedSection[] = [];
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    const from = new Date(Date.now() - days * 86_400_000);
    const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);

    const derivedList = await Promise.all(SUPPORTED_MARKETPLACE_PROVIDERS.map(provider => deriveForProvider(tenantId, provider, degraded)));
    const statuses = derivedList.map(item => item.derived.status);
    const count = (list: PartnerStatus[]) => statuses.filter(status => list.includes(status)).length;
    const OPERATIONAL_GROUP: PartnerStatus[] = ['OPERATIONAL', 'PRODUCTION_RELEASED'];
    const CONNECTED_GROUP: PartnerStatus[] = ['OPERATIONAL', 'PRODUCTION_RELEASED', 'HOMOLOGATED', 'CONNECTION_VALIDATED'];
    const AWAITING_EXTERNAL_GROUP: PartnerStatus[] = ['HOMOLOGATION_REQUESTED', 'IN_PARTNER_ANALYSIS', 'AWAITING_EXTERNAL_APPROVAL'];
    const FAILING_GROUP: PartnerStatus[] = ['ERROR', 'REJECTED', 'DEGRADED'];
    const AWAITING_CREDENTIALS_GROUP: PartnerStatus[] = ['AWAITING_CREDENTIALS', 'AWAITING_DATA'];
    const notConfigured = statuses.filter(status => status === 'NOT_CONFIGURED').length;
    // The derived statuses already carry failing integrations (ERROR comes from a failed test; DEGRADED from a
    // failed cycle), so nothing is counted twice here.
    const failing = statuses.filter(status => FAILING_GROUP.includes(status)).length;

    const [ordersBySource, ifoodLast, partnerLast, webhookTotal, webhookFailed, inboundActive] = await Promise.all([
      safeSection('RM Connect · pedidos por canal', () => prisma.externalOrder.groupBy({ by: ['source'], where: { tenantId, createdAt: { gte: from } }, _count: { _all: true }, orderBy: { _count: { source: 'desc' } } }), [] as { source: string; _count: { _all: number } }[], degraded),
      safeSection('RM Connect · último ciclo iFood', () => prisma.ifoodSyncRun.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, select: { lastFinishedAt: true, lastStatus: true, consecutiveFailures: true } }), null, degraded),
      safeSection('RM Connect · último ciclo de parceiros', () => prisma.partnerSyncRun.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, select: { provider: true, lastFinishedAt: true, lastStatus: true, consecutiveFailures: true } }), null, degraded),
      safeSection('RM Connect · webhooks 7 dias', () => prisma.webhookLog.count({ where: { tenantId, createdAt: { gte: sevenDaysAgo } } }), 0, degraded),
      safeSection('RM Connect · falhas de webhook', () => prisma.webhookLog.count({ where: { tenantId, createdAt: { gte: sevenDaysAgo }, status: { gte: 400 } } }), 0, degraded),
      safeSection('RM Connect · canais de entrada ativos', () => prisma.integration.count({ where: { tenantId, active: true, provider: { in: [...SUPPORTED_MARKETPLACE_PROVIDERS] } } }), 0, degraded),
    ]);

    const lastFinished = [ifoodLast?.lastFinishedAt ?? null, partnerLast?.lastFinishedAt ?? null].filter((value): value is Date => value instanceof Date);
    const lastSyncAt = lastFinished.length > 0 ? new Date(Math.max(...lastFinished.map(value => value.getTime()))) : null;
    const newestCycle = ifoodLast && (!partnerLast?.lastFinishedAt || (ifoodLast.lastFinishedAt ?? 0) >= (partnerLast!.lastFinishedAt ?? 0)) ? ifoodLast : partnerLast;

    return res.json({
      generatedAt: new Date().toISOString(),
      window: { days, from: from.toISOString() },
      partners: {
        total: SUPPORTED_MARKETPLACE_PROVIDERS.length,
        connected: count(CONNECTED_GROUP),
        operational: count(OPERATIONAL_GROUP),
        awaitingCredentials: count(AWAITING_CREDENTIALS_GROUP),
        awaitingExternal: count(AWAITING_EXTERNAL_GROUP),
        failing: Math.max(failing, 0),
        notConfigured,
      },
      ordersBySource: (ordersBySource as { source: string; _count: { _all: number } }[]).map(row => ({ source: row.source, orders: row._count._all })),
      ordersTotal: (ordersBySource as { source: string; _count: { _all: number } }[]).reduce((sum, row) => sum + row._count._all, 0),
      lastSync: newestCycle ? { at: lastSyncAt?.toISOString() ?? null, status: newestCycle.lastStatus ?? null, provider: newestCycle === ifoodLast ? 'ifood' : (newestCycle as { provider?: string } | null)?.provider ?? null, consecutiveFailures: newestCycle.consecutiveFailures } : null,
      webhook: { total7d: webhookTotal, failed7d: webhookFailed },
      inbound: { active: inboundActive },
      degraded,
    });
  } catch (error) { return next(error); }
});



// GET /rm-connect/:provider/history — everything the platform recorded about this partner: the audit trail of the
// homologation flow (who did what, when), the poller cycles (iFood/PartnerSyncRun) and the webhook log entries of
// that source. Real events only — an empty list means the flow simply has not recorded anything yet.
rmConnectRoutes.get('/:provider/history', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const tenantId = req.auth!.tenantId!;
    const degraded: DegradedSection[] = [];
    const [audit, pollRuns, webhooks] = await Promise.all([
      safeSection('Histórico · auditoria do parceiro', () => prisma.auditLog.findMany({
        where: { tenantId, entityType: 'PartnerSetup', entityId: provider },
        orderBy: { createdAt: 'desc' }, take: 50,
        select: { id: true, action: true, createdAt: true, metadata: true, actor: { select: { name: true } } },
      }), [] as { id: string; action: string; createdAt: Date; metadata: unknown; actor: { name: string | null } | null }[], degraded),
      safeSection('Histórico · ciclos de integração', () => provider === 'ifood'
        ? prisma.ifoodSyncRun.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, take: 12, select: { unitId: true, lastStartedAt: true, lastFinishedAt: true, lastStatus: true, lastError: true, eventsReceived: true, ordersCreated: true, duplicates: true, failed: true, consecutiveFailures: true, totalCreated: true } })
        : prisma.partnerSyncRun.findMany({ where: { tenantId, provider }, orderBy: { updatedAt: 'desc' }, take: 12, select: { unitId: true, lastStartedAt: true, lastFinishedAt: true, lastStatus: true, lastError: true, eventsReceived: true, ordersCreated: true, duplicates: true, failed: true, consecutiveFailures: true, totalCreated: true } }), [] as Record<string, unknown>[], degraded),
      safeSection('Histórico · webhooks do parceiro', () => prisma.webhookLog.findMany({
        where: { tenantId, source: provider },
        orderBy: { createdAt: 'desc' }, take: 20,
        select: { id: true, event: true, status: true, duration: true, createdAt: true },
      }), [] as { id: string; event: string; status: number; duration: number; createdAt: Date }[], degraded),
    ]);
    return res.json({ provider, audit, pollRuns, webhooks, degraded });
  } catch (error) { return next(error); }
});

// The connection test itself, shared by POST /:provider/test and the structured test suite. DIRECT partners run a
// real cycle; BRIDGE/PENDING_PARTNER partners get a format/completeness validation that says exactly what still
// depends on the partner — never a claimed authentication.
async function executeConnectionTest(tenantId: string, provider: SupportedMarketplaceProvider, credentials: Record<string, string>, actorUserId: string | null): Promise<{ ok: boolean; message: string; missing: string[] }> {
  const fields = MARKETPLACE_PROVIDER_FIELDS[provider];
  const missing = fields.fields.filter(field => field.required && !credentials[field.key]).map(field => field.label);
  if (provider === 'ifood') {
    const integration = await prisma.integration.findFirst({ where: { tenantId, provider: 'ifood', active: true }, select: { id: true, unitId: true }, orderBy: { createdAt: 'desc' } });
    if (!integration?.unitId) return { ok: false, message: 'Crie a integração de entrada do iFood (Integrações › APIs e ponte) para definir a unidade que recebe os pedidos.', missing };
    const result = await runIfoodPollCycle(prisma, { tenantId, unitId: integration.unitId, integrationId: integration.id, storedCredentials: credentials, source: 'manual', actorUserId });
    if (result.kind === 'skipped-lease') return { ok: false, message: result.message, missing };
    const ok = result.kind === 'ran' && result.status === 'SUCCESS';
    return { ok, message: ok ? 'Ciclo real executado: autenticação e leitura de eventos validadas junto ao iFood.' : `Ciclo real executado com status ${result.kind === 'ran' ? result.status : result.kind} — confira o diagnóstico do iFood.`, missing };
  }
  const invalidUrl = typeof credentials.apiUrl === 'string' && !/^https?:\/\//i.test(credentials.apiUrl);
  if (missing.length > 0 || invalidUrl) {
    return { ok: false, message: `Validação falhou: ${[...missing, ...(invalidUrl ? ['URL base inválida'] : [])].join('; ')}.`, missing };
  }
  return {
    ok: true,
    message: RM_CONNECT_PARTNERS[provider].mode === 'PENDING_PARTNER'
      ? 'Credenciais válidas em formato e completude. A autenticação real depende do fornecedor liberar o ambiente de homologação (dependência externa registrada no fluxo).'
      : 'Credenciais válidas em formato e completude. A autenticação real acontece no primeiro ciclo do RM Connect Bridge — o status do parceiro acompanha o fluxo de homologação.',
    missing,
  };
}

async function storeConnectionTestResult(tenantId: string, provider: SupportedMarketplaceProvider, ok: boolean, message: string): Promise<boolean> {
  try {
    await prisma.marketplaceProviderConfig.upsert({
      where: { tenantId_provider: { tenantId, provider } },
      create: { tenantId, provider, lastTestAt: new Date(), lastTestOk: ok, lastTestMessage: message },
      update: { lastTestAt: new Date(), lastTestOk: ok, lastTestMessage: message },
    });
    return true;
  } catch (error) {
    if (error instanceof Error && /lastTest(At|Ok|Message).*does not exist/i.test(error.message)) return false;
    throw error;
  }
}

// POST /rm-connect/:provider/test — the connection test. The result is stored (lastTest*) so the screen shows when
// it ran and what it proved — never a claimed authentication.
rmConnectRoutes.post('/:provider/test', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const tenantId = req.auth!.tenantId!;
    const credentials = await loadMarketplaceProviderCredentials(tenantId, provider);
    if (!credentials) return res.status(409).json({ message: 'Cadastre as credenciais antes de testar a conexão.' });
    const result = await executeConnectionTest(tenantId, provider, credentials, req.auth!.userId);
    const stored = await storeConnectionTestResult(tenantId, provider, result.ok, result.message);
    if (!stored) return res.status(503).json({ message: 'O teste foi executado, mas a gravação do resultado falhou: a migration que cria as colunas lastTest* (rm_connect_dda) ainda não foi aplicada no banco. Rode `npm run db:deploy` no Shell do serviço da API (Render).' });
    return res.json({ provider, ok: result.ok, message: result.message, missing: result.missing });
  } catch (error) { return next(error); }
});

type SuiteCheck = { key: string; label: string; ok: boolean | null; detail: string };

// POST /rm-connect/:provider/test-suite — the structured integration test per partner. Each applicable step runs in
// order with an honest verdict (ok / not applicable) and the evidence is stored on the setup row: what ran, when
// and what it proved. Sandbox/test orders are never faked here: only the iFood cycle really contacts the partner;
// the other steps validate local state and declare the external dependency in the details.
rmConnectRoutes.post('/:provider/test-suite', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const tenantId = req.auth!.tenantId!;
    const entry = RM_CONNECT_PARTNERS[provider];
    const setup = await prisma.partnerSetup.findUnique({ where: { tenantId_provider: { tenantId, provider } } });
    const credentials = await loadMarketplaceProviderCredentials(tenantId, provider);
    const fields = MARKETPLACE_PROVIDER_FIELDS[provider].fields;
    const checks: SuiteCheck[] = [];

    // 1. Establishment registration.
    const establishmentOk = establishmentComplete(setup ?? {});
    checks.push({ key: 'establishment', label: 'Cadastro do estabelecimento', ok: establishmentOk, detail: establishmentOk ? 'CNPJ, razão social e código da loja preenchidos.' : 'Complete CNPJ, razão social e código da loja no painel do parceiro.' });

    // 2. Required credentials.
    const missingRequired = fields.filter(field => field.required && !credentials?.[field.key]);
    checks.push({ key: 'credentials', label: 'Credenciais obrigatórias', ok: credentials !== null && missingRequired.length === 0, detail: credentials ? (missingRequired.length === 0 ? `${fields.length} campo(s) do modelo ${entry.label} cadastrado(s).` : `Faltando: ${missingRequired.map(field => field.label).join('; ')}.`) : 'Nenhuma credencial cadastrada.' });

    // 3. Value formats (complete URL, non-empty secrets).
    if (credentials) {
      const invalidUrl = typeof credentials.apiUrl === 'string' && credentials.apiUrl.length > 0 && !/^https?:\/\//i.test(credentials.apiUrl);
      const emptySecrets = fields.filter(field => field.secret === true && credentials[field.key] !== undefined && credentials[field.key].trim() === '').map(field => field.label);
      checks.push({ key: 'format', label: 'Formato dos valores', ok: !invalidUrl && emptySecrets.length === 0, detail: invalidUrl ? 'URL base inválida (use http/https completo).' : emptySecrets.length > 0 ? `Segredos vazios: ${emptySecrets.join('; ')}.` : 'Valores com o formato esperado (URL completa; segredos não vazios).' });
    } else {
      checks.push({ key: 'format', label: 'Formato dos valores', ok: null, detail: 'Não aplicável: nenhuma credencial cadastrada.' });
    }

    // 4. Inbound channel (the integration key that receives orders from the partner/bridge).
    const integration = await prisma.integration.findFirst({ where: { tenantId, provider, active: true }, select: { id: true, unitId: true } });
    checks.push({ key: 'inbound', label: 'Canal de entrada de pedidos', ok: Boolean(integration?.unitId), detail: integration?.unitId ? `Integração ativa apontando para uma unidade — pedidos entram por POST /inbound/${provider}/orders.` : `Crie a integração de entrada (${entry.label}) em Integrações › APIs e ponte para definir a unidade que recebe os pedidos.` });

    // 5. Connection/authentication (the same code path of the manual connection test).
    if (credentials) {
      const connection = await executeConnectionTest(tenantId, provider, credentials, req.auth!.userId);
      checks.push({ key: 'connection', label: 'Conexão/autenticação', ok: connection.ok, detail: connection.message });
      await storeConnectionTestResult(tenantId, provider, connection.ok, connection.message);
    } else {
      checks.push({ key: 'connection', label: 'Conexão/autenticação', ok: null, detail: 'Bloqueado até cadastrar as credenciais do parceiro.' });
    }

    // 6. Bridge webhook token (the shared secret of the RM Connect bridge inbound webhook).
    if (entry.mode === 'BRIDGE') {
      const webhookTokenConfigured = Boolean(process.env.RM_CONNECT_WEBHOOK_TOKEN);
      checks.push({ key: 'webhook', label: 'Webhook da ponte (RM Connect Bridge)', ok: webhookTokenConfigured, detail: webhookTokenConfigured ? 'Token do webhook configurado no ambiente (RM_CONNECT_WEBHOOK_TOKEN) — eventos de cancelamento e DDA podem ser validados.' : 'Defina RM_CONNECT_WEBHOOK_TOKEN no ambiente da API para validar os eventos recebidos pela ponte.' });
    }

    // 7. Logistics — only when the partner really offers it through an implemented API. No delivery hub has a
    // reachable contract today, so the step answers honestly that it depends on the provider.
    if (entry.capabilities.includes('request-delivery')) {
      checks.push({ key: 'logistics', label: 'Logística (cotação/despacho)', ok: null, detail: 'A API de logística deste parceiro ainda não foi liberada/documentada — nenhuma cotação ou despacho é simulado. A solicitação fica registrada no fluxo de homologação.' });
    }

    const ranAt = new Date();
    if (setup) {
      const previous = (setup.operations as Record<string, unknown> | null) ?? {};
      await prisma.partnerSetup.update({ where: { id: setup.id }, data: { operations: { ...previous, testSuite: { ranAt: ranAt.toISOString(), checks } } } });
    } else {
      // No setup row yet: create one so the evidence is not lost (all establishment fields stay empty — the status
      // derivation keeps saying what is missing).
      await prisma.partnerSetup.create({ data: { tenantId, provider, operations: { testSuite: { ranAt: ranAt.toISOString(), checks } } } });
    }
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'PARTNER_TEST_SUITE_RAN', entityType: 'PartnerSetup', entityId: provider, metadata: { provider, ranAt: ranAt.toISOString(), passed: checks.filter(check => check.ok === true).length, failed: checks.filter(check => check.ok === false).length } } });
    const { derived } = await deriveForProvider(tenantId, provider);
    return res.json({ provider, ranAt: ranAt.toISOString(), checks, status: derived });
  } catch (error) { return next(error); }
});

const establishmentSchema = z.object({
  cnpj: z.string().trim().max(20).nullish(), legalName: z.string().trim().max(200).nullish(), tradeName: z.string().trim().max(200).nullish(),
  stateRegistration: z.string().trim().max(40).nullish(), address: z.string().trim().max(300).nullish(), phone: z.string().trim().max(30).nullish(),
  email: z.string().trim().max(160).nullish(), contactName: z.string().trim().max(120).nullish(), unitId: z.string().uuid().nullish(),
  storeCode: z.string().trim().max(80).nullish(), operations: z.record(z.string(), z.boolean()).default({}), notes: z.string().trim().max(1000).nullish(),
});

// GET/PUT /rm-connect/:provider/setup — the establishment registration of the partner flow (identification,
// establishment data, operational toggles). Everything is validated and stored; nothing is optional-by-magic.
rmConnectRoutes.get('/:provider/setup', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const { setup, config, derived } = await deriveForProvider(req.auth!.tenantId!, provider);
    const test = config as { credentialsUpdatedAt?: Date | null; lastTestAt?: Date | null; lastTestOk?: boolean | null; lastTestMessage?: string | null } | null;
    const operations = (setup?.operations as { testSuite?: { ranAt: string; checks: SuiteCheck[] } } | null) ?? null;
    return res.json({ item: setup, catalog: RM_CONNECT_PARTNERS[provider], status: derived, credentialsUpdatedAt: test?.credentialsUpdatedAt ?? null, lastTest: { at: test?.lastTestAt ?? null, ok: test?.lastTestOk ?? null, message: test?.lastTestMessage ?? null }, testSuite: operations?.testSuite ?? null });
  } catch (error) { return next(error); }
});

rmConnectRoutes.put('/:provider/setup', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const parsed = establishmentSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    if (parsed.data.unitId && !await prisma.unit.findFirst({ where: { id: parsed.data.unitId, tenantId: req.auth!.tenantId! }, select: { id: true } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    const data = { ...parsed.data, unitId: parsed.data.unitId ?? null };
    const setup = await prisma.partnerSetup.upsert({
      where: { tenantId_provider: { tenantId: req.auth!.tenantId!, provider } },
      create: { tenantId: req.auth!.tenantId!, provider, ...data },
      update: data,
    });
    const { derived } = await deriveForProvider(req.auth!.tenantId!, provider);
    return res.json({ item: setup, status: derived });
  } catch (error) { return next(error); }
});

// POST /rm-connect/:provider/setup/request-homologation — registers the internal request with a protocol. The
// partner's own approval is a separate external fact recorded afterwards.
rmConnectRoutes.post('/:provider/setup/request-homologation', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const tenantId = req.auth!.tenantId!;
    const { derived, credentials } = await deriveForProvider(tenantId, provider);
    if (!['CONNECTION_VALIDATED', 'CONFIGURED'].includes(derived.status)) return res.status(409).json({ message: `Complete o fluxo antes de solicitar a homologação (estado atual: ${derived.status.replace(/_/g, ' ').toLowerCase()}).`, missing: derived.missing });
    if (provider !== 'ifood' && !credentials) return res.status(409).json({ message: 'Cadastre as credenciais do parceiro antes de solicitar a homologação.' });
    const protocol = homologationProtocol();
    const setup = await prisma.partnerSetup.upsert({
      where: { tenantId_provider: { tenantId, provider } },
      create: { tenantId, provider, protocol, requestedAt: new Date(), externalStatus: 'AWAITING_PARTNER' },
      update: { protocol, requestedAt: new Date(), externalStatus: 'AWAITING_PARTNER' },
    });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'PARTNER_HOMOLOGATION_REQUESTED', entityType: 'PartnerSetup', entityId: setup.id, metadata: { provider, protocol } } });
    const { derived: after } = await deriveForProvider(tenantId, provider);
    return res.json({ item: setup, protocol, status: after });
  } catch (error) { return next(error); }
});

// POST /rm-connect/:provider/setup/external — records the partner's own decision as an external FACT (protocol,
// evidence note). The RM never fills this by itself.
rmConnectRoutes.post('/:provider/setup/external', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const parsed = z.object({ externalStatus: z.enum(['AWAITING_PARTNER', 'IN_ANALYSIS', 'APPROVED', 'REJECTED']), externalProtocol: z.string().trim().max(120).optional(), externalNote: z.string().trim().max(1000).optional() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const setup = await prisma.partnerSetup.upsert({
      where: { tenantId_provider: { tenantId, provider } },
      create: { tenantId, provider, ...parsed.data, ...(parsed.data.externalStatus === 'APPROVED' ? { approvedAt: new Date() } : {}) },
      update: { ...parsed.data, ...(parsed.data.externalStatus === 'APPROVED' ? { approvedAt: new Date() } : {}) },
    });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'PARTNER_EXTERNAL_STATUS_RECORDED', entityType: 'PartnerSetup', entityId: setup.id, metadata: { provider, ...parsed.data } } });
    const { derived } = await deriveForProvider(tenantId, provider);
    return res.json({ item: setup, status: derived });
  } catch (error) { return next(error); }
});

// POST /rm-connect/:provider/setup/suspend — pauses the partner flow for this establishment (recorded with reason).
rmConnectRoutes.post('/:provider/setup/suspend', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    if (!isSupported(provider)) return res.status(404).json({ message: 'Parceiro não cadastrado no catálogo do RM Connect.' });
    const parsed = z.object({ reason: z.string().trim().min(3).max(1000) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Informe o motivo da suspensão.' });
    const setup = await prisma.partnerSetup.upsert({
      where: { tenantId_provider: { tenantId: req.auth!.tenantId!, provider } },
      create: { tenantId: req.auth!.tenantId!, provider, notes: parsed.data.reason, suspendedAt: new Date() },
      update: { notes: parsed.data.reason, suspendedAt: new Date() },
    });
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'PARTNER_SETUP_SUSPENDED', entityType: 'PartnerSetup', entityId: setup.id, metadata: { provider, reason: parsed.data.reason } } });
    return res.json({ item: setup });
  } catch (error) { return next(error); }
});

// ===================== DDA — Débito Direto Autorizado =====================
// Boletos registrados no CNPJ da empresa. Ingestion today: manual/typed entry and the RM Connect bridge webhook
// (event dda.boleto.registered); the institution API joins through the Open Finance accreditation. The dedupe key
// is the typeable line, so the same boleto never enters twice whatever the channel. Reading requires the banking
// permission; generating payables and settling require the financial one.

const boletoInput = z.object({
  typeableLine: z.string().trim().min(36).max(60), barcode: z.string().trim().max(60).nullish(),
  ourNumber: z.string().trim().max(60).nullish(), titleId: z.string().trim().max(60).nullish(),
  originalAmount: z.number().positive().max(9999999.99), currentAmount: z.number().max(9999999.99).nullish(),
  interestAmount: z.number().min(0).max(999999.99).default(0), penaltyAmount: z.number().min(0).max(999999.99).default(0),
  discountAmount: z.number().min(0).max(999999.99).default(0),
  issuedAt: z.string().datetime().nullish(), dueAt: z.string().datetime().nullish(),
  beneficiaryName: z.string().trim().max(200).nullish(), beneficiaryDocument: z.string().trim().max(20).nullish(),
  payerName: z.string().trim().max(200).nullish(), payerDocument: z.string().trim().max(20).nullish(),
  instructions: z.string().trim().max(500).nullish(), issuerBank: z.string().trim().max(80).nullish(),
  provider: z.string().trim().max(40).nullish(), unitId: z.string().uuid().nullish(), source: z.enum(['MANUAL', 'API', 'BRIDGE', 'OFX']).default('MANUAL'),
});

rmConnectRoutes.get('/dda/boletos', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const tenantId = req.auth!.tenantId!;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const supplierId = typeof req.query.supplierId === 'string' && req.query.supplierId ? req.query.supplierId : undefined;
    await prisma.ddaBoleto.updateMany({ where: { tenantId, status: { in: ['PENDING', 'IDENTIFIED', 'LINKED'] }, dueAt: { lt: new Date() } }, data: { status: 'OVERDUE' } });
    const items = await prisma.ddaBoleto.findMany({
      where: { tenantId, ...(status ? { status } : {}), ...(supplierId ? { supplierId } : {}) },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }], take: 200,
      include: { supplier: { select: { id: true, name: true, document: true } } },
    });
    return res.json({
      items: items.map(boleto => ({ ...boleto, statusLabel: DDA_STATUS_LABEL[boleto.status as keyof typeof DDA_STATUS_LABEL] ?? boleto.status, settled: settledValue(boletoToInput(boleto)) })),
      total: items.length,
    });
  } catch (error) { return next(error); }
});

// GET /dda/summary — the DDA panel indicators (§15.6), computed from real rows only.
rmConnectRoutes.get('/dda/summary', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const tenantId = req.auth!.tenantId!;
    const now = new Date();
    const inSevenDays = new Date(now.getTime() + 7 * 86_400_000);
    const rows = await prisma.ddaBoleto.findMany({ where: { tenantId, status: { not: 'CANCELLED' } }, select: { status: true, originalAmount: true, currentAmount: true, interestAmount: true, penaltyAmount: true, discountAmount: true, dueAt: true, supplierId: true, typeableLine: true } });
    const live = rows.filter(row => row.status !== 'DUPLICATE');
    const totalOf = (list: typeof rows) => list.reduce((sum, row) => sum + settledValue({ originalAmount: Number(row.originalAmount), currentAmount: row.currentAmount == null ? null : Number(row.currentAmount), interestAmount: Number(row.interestAmount), penaltyAmount: Number(row.penaltyAmount), discountAmount: Number(row.discountAmount) }), 0);
    const open = live.filter(row => row.status === 'PENDING' || row.status === 'IDENTIFIED' || row.status === 'LINKED');
    return res.json({
      received: live.length,
      pending: open.length,
      overdue: live.filter(row => row.status === 'OVERDUE').length,
      dueSoon: open.filter(row => row.dueAt && row.dueAt >= now && row.dueAt <= inSevenDays).length,
      reconciled: live.filter(row => row.status === 'PAID').length,
      unidentified: live.filter(row => row.status === 'PENDING').length,
      duplicates: rows.filter(row => row.status === 'DUPLICATE').length,
      totalPayable: totalOf([...open, ...live.filter(row => row.status === 'OVERDUE')]),
      totalOverdue: totalOf(live.filter(row => row.status === 'OVERDUE')),
      totalForecast: totalOf(open),
    });
  } catch (error) { return next(error); }
});

// POST /dda/boletos — ingestion (manual/typed today; API/bridge channels reuse this). The unique typeable line is
// the dedupe: an already-stored boleto returns the existing row instead of creating a second one.
rmConnectRoutes.post('/dda/boletos', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const parsed = boletoInput.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const input = parsed.data as z.infer<typeof boletoInput> & DdaBoletoInput;
    const key = dedupeKeyOf(input);
    if (!key) return res.status(400).json({ message: 'Linha digitável ou código de barras inválido (mínimo 36 dígitos).' });
    const stored = await prisma.ddaBoleto.findMany({ where: { tenantId }, select: { typeableLine: true } });
    if (duplicateProblem(stored.map(row => row.typeableLine), input)) {
      const existing = await prisma.ddaBoleto.findUnique({ where: { tenantId_typeableLine: { tenantId, typeableLine: key } } });
      return res.status(409).json({ message: 'Boleto já registrado no DDA (mesma linha digitável).', item: existing });
    }
    const created = await prisma.ddaBoleto.create({
      data: {
        tenantId, unitId: input.unitId ?? req.auth!.unitId ?? null, provider: input.provider ?? null, source: input.source,
        beneficiaryName: input.beneficiaryName ?? null, beneficiaryDocument: input.beneficiaryDocument ?? null,
        payerName: input.payerName ?? null, payerDocument: input.payerDocument ?? null,
        typeableLine: key, barcode: input.barcode ?? null, ourNumber: input.ourNumber ?? null, titleId: input.titleId ?? null,
        originalAmount: input.originalAmount, currentAmount: input.currentAmount ?? null,
        interestAmount: input.interestAmount, penaltyAmount: input.penaltyAmount, discountAmount: input.discountAmount,
        issuedAt: input.issuedAt ? new Date(input.issuedAt) : null, dueAt: input.dueAt ? new Date(input.dueAt) : null,
        instructions: input.instructions ?? null, issuerBank: input.issuerBank ?? null,
        status: 'PENDING', lastConsultedAt: new Date(),
      },
    });
    // Automatic supplier identification: document match only, never a name guess.
    if (input.beneficiaryDocument) {
      const suppliers = await prisma.supplier.findMany({ where: { tenantId, active: true }, select: { id: true, name: true, document: true } });
      const { exact } = rankSuppliers(suppliers, input.beneficiaryDocument);
      if (exact) await prisma.ddaBoleto.update({ where: { id: created.id }, data: { supplierId: exact.id, status: 'IDENTIFIED' } });
    }
    const final = await prisma.ddaBoleto.findUnique({ where: { id: created.id }, include: { supplier: { select: { id: true, name: true } } } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'DDA_BOLETO_REGISTERED', entityType: 'DdaBoleto', entityId: created.id, metadata: { source: input.source, key } } });
    return res.status(201).json({ item: final, dedupeKey: key });
  } catch (error) { return next(error); }
});

// POST /dda/boletos/:id/identify — the supplier candidates for this boleto (exact document match + same CNPJ root
// flagged for confirmation). Ambiguous matches are never linked automatically.
rmConnectRoutes.post('/dda/boletos/:id/identify', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const boleto = await prisma.ddaBoleto.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!boleto) return res.status(404).json({ message: 'Boleto não encontrado.' });
    const suppliers = await prisma.supplier.findMany({ where: { tenantId: req.auth!.tenantId!, active: true }, select: { id: true, name: true, document: true, tradeName: true } });
    const { exact, sameRoot } = rankSuppliers(suppliers, boleto.beneficiaryDocument);
    return res.json({ exact, sameRoot, beneficiaryDocument: boleto.beneficiaryDocument });
  } catch (error) { return next(error); }
});

// POST /dda/boletos/:id/link-supplier — links an existing supplier or creates one from the boleto data (reviewed
// by the user: the payload must carry the reviewed fields).
rmConnectRoutes.post('/dda/boletos/:id/link-supplier', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const parsed = z.object({
      supplierId: z.string().uuid().optional(),
      supplier: z.object({
        name: z.string().trim().min(2).max(200), document: z.string().trim().max(20), tradeName: z.string().trim().max(200).nullish(),
        phone: z.string().trim().max(30).nullish(), email: z.string().trim().max(160).nullish(), address: z.string().trim().max(300).nullish(),
      }).optional(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const boleto = await prisma.ddaBoleto.findFirst({ where: { id: req.params.id, tenantId } });
    if (!boleto) return res.status(404).json({ message: 'Boleto não encontrado.' });

    let supplierId = parsed.data.supplierId ?? null;
    if (!supplierId && parsed.data.supplier) {
      const { name, document, ...rest } = parsed.data.supplier;
      const existing = await prisma.supplier.findFirst({ where: { tenantId, name }, select: { id: true } });
      const supplier = existing
        ? await prisma.supplier.update({ where: { id: existing.id }, data: { document: document || null, ...rest } })
        : await prisma.supplier.create({ data: { tenantId, name, document: document || null, ...rest } });
      supplierId = supplier.id;
      await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'SUPPLIER_CREATED_FROM_DDA', entityType: 'Supplier', entityId: supplier.id, metadata: { boletoId: boleto.id, name, document } } });
    }
    if (!supplierId) return res.status(400).json({ message: 'Informe o fornecedor existente ou os dados revisados para o cadastro.' });
    const updated = await prisma.ddaBoleto.update({ where: { id: boleto.id }, data: { supplierId, status: 'IDENTIFIED' } });
    return res.json({ item: updated });
  } catch (error) { return next(error); }
});

// POST /dda/boletos/:id/payable — generates (or finds) the accounts-payable entry of the boleto. Duplicates are
// refused with the existing entry in the answer, never silently skipped.
rmConnectRoutes.post('/dda/boletos/:id/payable', async (req, res, next) => {
  try {
    if (!can(req, 'financial:create')) return res.status(403).json({ message: 'Perfil sem permissão para lançar contas a pagar.' });
    const parsed = z.object({ unitId: z.string().uuid().nullish(), bankAccountId: z.string().uuid().nullish(), category: z.string().trim().max(80).nullish() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const boleto = await prisma.ddaBoleto.findFirst({ where: { id: req.params.id, tenantId }, include: { supplier: { select: { id: true, name: true } } } });
    if (!boleto) return res.status(404).json({ message: 'Boleto não encontrado.' });
    if (!boleto.supplierId) return res.status(409).json({ message: 'Identifique/vincule o fornecedor antes de gerar a conta a pagar.' });

    const reference = boleto.titleId ?? boleto.ourNumber ?? null;
    const existing = reference
      ? await prisma.financialEntry.findFirst({ where: { tenantId, type: 'EXPENSE', documentNumber: reference, status: { not: 'CANCELLED' } }, select: { id: true, documentNumber: true, supplierId: true, description: true } })
      : null;
    const matched = existing ?? await prisma.financialEntry.findFirst({ where: { tenantId, type: 'EXPENSE', supplierId: boleto.supplierId, description: { startsWith: 'DDA · ' }, status: { not: 'CANCELLED' } }, select: { id: true, documentNumber: true, supplierId: true, description: true } });
    if (payableAlreadyExists(matched, boletoToInput(boleto), boleto.supplierId)) return res.status(409).json({ message: 'Este boleto já gerou uma conta a pagar.', entryId: matched!.id });

    const draft = payableDraft(boletoToInput(boleto), boleto.supplierId);
    const entry = await prisma.financialEntry.create({
      data: {
        tenantId, unitId: parsed.data.unitId ?? boleto.unitId ?? req.auth!.unitId ?? null,
        description: draft.description, type: 'EXPENSE', category: parsed.data.category ?? 'Fornecedores',
        amount: draft.amount, dueAt: draft.dueAt ? new Date(draft.dueAt) : null, status: 'OPEN',
        supplierId: draft.supplierId, documentNumber: draft.documentNumber, notes: draft.notes,
        bankAccountId: parsed.data.bankAccountId ?? null, issuedAt: new Date(),
      },
    });
    const updated = await prisma.ddaBoleto.update({ where: { id: boleto.id }, data: { financialEntryId: entry.id, status: 'LINKED' } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'DDA_PAYABLE_CREATED', entityType: 'FinancialEntry', entityId: entry.id, metadata: { boletoId: boleto.id, amount: draft.amount } } });
    return res.status(201).json({ item: updated, entry });
  } catch (error) { return next(error); }
});

// POST /dda/boletos/:id/settle — records the payment confirmation (bank debit already matched by the bank
// reconciliation, or an explicit user confirmation). The payable entry is settled in the same transaction.
rmConnectRoutes.post('/dda/boletos/:id/settle', async (req, res, next) => {
  try {
    if (!can(req, 'financial:create')) return res.status(403).json({ message: 'Perfil sem permissão para baixar contas a pagar.' });
    const parsed = z.object({ paidAt: z.string().datetime().optional(), settledAmount: z.number().positive().max(9999999.99).optional(), bankAccountId: z.string().uuid().nullish() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const boleto = await prisma.ddaBoleto.findFirst({ where: { id: req.params.id, tenantId } });
    if (!boleto) return res.status(404).json({ message: 'Boleto não encontrado.' });
    if (boleto.status === 'CANCELLED') return res.status(409).json({ message: 'Boleto cancelado não pode ser baixado.' });
    const paidAt = parsed.data.paidAt ? new Date(parsed.data.paidAt) : new Date();
    const settledAmount = parsed.data.settledAmount ?? settledValue(boletoToInput(boleto));
    const updated = await prisma.$transaction(async tx => {
      const row = await tx.ddaBoleto.update({ where: { id: boleto.id }, data: { status: 'PAID', paidAt, settledAmount } });
      if (boleto.financialEntryId) {
        const entry = await tx.financialEntry.findUnique({ where: { id: boleto.financialEntryId }, select: { id: true, status: true } });
        if (entry && entry.status !== 'PAID') await tx.financialEntry.update({ where: { id: entry.id }, data: { status: 'PAID', paidAmount: settledAmount, settledAt: paidAt, bankAccountId: parsed.data.bankAccountId ?? null } });
      }
      return row;
    });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'DDA_BOLETO_SETTLED', entityType: 'DdaBoleto', entityId: boleto.id, metadata: { settledAmount, paidAt: paidAt.toISOString() } } });
    return res.json({ item: updated });
  } catch (error) { return next(error); }
});

// POST /dda/boletos/:id/cancel — a boleto the institution cancelled (or the user confirmed as cancelled) leaves
// the pipeline with the reason stored.
rmConnectRoutes.post('/dda/boletos/:id/cancel', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const parsed = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Informe o motivo do cancelamento.' });
    const updated = await prisma.ddaBoleto.updateMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId!, status: { not: 'PAID' } }, data: { status: 'CANCELLED', notes: parsed.data.reason } });
    return updated.count === 1 ? res.json({ cancelled: true }) : res.status(409).json({ message: 'Boleto não encontrado ou já pago.' });
  } catch (error) { return next(error); }
});

// ===================== RM Bancário · Open Finance =====================
// The connection flow per institution: select → start authorization → consent → accounts → sync → renew/revoke.
// Brazil's Open Finance requires the ESTABLISHMENT (not the software) to be accredited in the directory with a
// registered client app; until that external accreditation exists the row honestly stays AWAITING_DIRECTORY and
// the operational path remains the existing manual statement import (OFX/CSV). No bank password is ever asked.
// The institution catalog is NOT served from here any more (round 15 §4.1): a hardcoded list diverged from the
// institutions grid (it included InfinitePay and omitted Caixa/Santander/C6/BTG/Mercado Pago/PagBank). The ONE
// catalog now lives in the web app (apps/web/lib/banking.ts · BANK_INSTITUTIONS) and feeds the grid, the manual
// account form and this form alike; the API keeps accepting the institution label the screen sends.

rmConnectRoutes.get('/bank-connections', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar informações bancárias.' });
    const items = await prisma.bankConnection.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { updatedAt: 'desc' } });
    return res.json({ items, institutions: [] });
  } catch (error) { return next(error); }
});

rmConnectRoutes.post('/bank-connections', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para gerenciar conexões bancárias.' });
    const parsed = z.object({ institution: z.string().trim().min(2).max(60) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const connection = await prisma.bankConnection.upsert({
      where: { tenantId_institution: { tenantId: req.auth!.tenantId!, institution: parsed.data.institution } },
      create: { tenantId: req.auth!.tenantId!, institution: parsed.data.institution, status: 'AWAITING_DIRECTORY', notes: 'Credenciamento do estabelecimento no diretório Open Finance pendente (dependência externa). Enquanto isso, use a importação de extrato (OFX/CSV) no RM Bancário.' },
      update: {},
    });
    return res.status(201).json(connection);
  } catch (error) { return next(error); }
});

// Records the external accreditation/consent progression. When the establishment is accredited and the partner
// signs the consent, the ACTIVE state only exists with a consentId and an expiry — never by configuration alone.
rmConnectRoutes.patch('/bank-connections/:id', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para gerenciar conexões bancárias.' });
    const parsed = z.object({
      status: z.enum(['AWAITING_DIRECTORY', 'CONSENT_PENDING', 'ACTIVE', 'EXPIRED', 'REVOKED']),
      consentId: z.string().trim().max(200).nullish(), expiresAt: z.string().datetime().nullish(),
      accounts: z.array(z.object({
        id: z.string().trim().max(120), name: z.string().trim().max(120), number: z.string().trim().max(40).nullish(),
        agency: z.string().trim().max(20).nullish(), type: z.enum(['CHECKING', 'SAVINGS', 'PAYMENT']).nullish(), holderName: z.string().trim().max(120).nullish(),
      })).max(20).nullish(),
      notes: z.string().trim().max(1000).nullish(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    if (parsed.data.status === 'ACTIVE' && !parsed.data.consentId) return res.status(400).json({ message: 'Uma conexão ativa exige o consentId da autorização Open Finance.' });
    const current = await prisma.bankConnection.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!current) return res.status(404).json({ message: 'Conexão não encontrada.' });
    const updated = await prisma.bankConnection.update({
      where: { id: current.id },
      data: {
        status: parsed.data.status, consentId: parsed.data.consentId ?? null, accounts: parsed.data.accounts ? parsed.data.accounts : Prisma.DbNull,
        expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null, notes: parsed.data.notes ?? current.notes,
        lastSyncAt: parsed.data.status === 'ACTIVE' ? new Date() : current.lastSyncAt,
      },
    });
    // Consentimento encerrado (expirado/revogado) não mantém conta selecionada para nenhuma operação.
    if (parsed.data.status !== 'ACTIVE') {
      await prisma.bankOperationAccount.deleteMany({ where: { tenantId: req.auth!.tenantId!, bankConnectionId: current.id } });
    }
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'BANK_CONNECTION_UPDATED', entityType: 'BankConnection', entityId: current.id, metadata: { institution: current.institution, status: parsed.data.status } } });
    return res.json(updated);
  } catch (error) { return next(error); }
});

rmConnectRoutes.delete('/bank-connections/:id', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para gerenciar conexões bancárias.' });
    const current = await prisma.bankConnection.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!current) return res.status(404).json({ message: 'Conexão não encontrada.' });
    await prisma.bankConnection.update({ where: { id: current.id }, data: { status: 'REVOKED', consentId: null, accounts: Prisma.DbNull } });
    await prisma.bankOperationAccount.deleteMany({ where: { tenantId: req.auth!.tenantId!, bankConnectionId: current.id } });
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'BANK_CONNECTION_REVOKED', entityType: 'BankConnection', entityId: current.id, metadata: { institution: current.institution } } });
    return res.json({ revoked: true });
  } catch (error) { return next(error); }
});

// ---- Central de Credenciamento Bancário ----
// Credenciais por instituição + serviço + ambiente (homologação/produção). Valores selados, nunca devolvidos:
// a API expõe apenas chaves configuradas, campos obrigatórios pendentes, estado e resultado do último teste real.

type ConnectionAccount = { id: string; name: string; number?: string | null; agency?: string | null; type?: string | null; holderName?: string | null };

const connectionAccounts = (connection: { accounts: Prisma.JsonValue | null }): ConnectionAccount[] =>
  Array.isArray(connection.accounts) ? (connection.accounts as unknown as ConnectionAccount[]).filter(account => account && typeof account.id === 'string') : [];

async function institutionView(tenantId: string, slug: string) {
  const definition = findBankCredentialInstitution(slug);
  if (!definition) return null;
  const [rows, connection, selections, fileRows] = await Promise.all([
    prisma.bankProviderConfig.findMany({ where: { tenantId, institution: slug } }),
    prisma.bankConnection.findUnique({ where: { tenantId_institution: { tenantId, institution: slug } } }),
    prisma.bankOperationAccount.findMany({ where: { tenantId } }),
    listInstitutionCredentialFiles(tenantId, slug),
  ]);
  const selectedByOperation = new Map(selections.map(selection => [selection.operation, selection]));
  const accounts = connection ? connectionAccounts(connection) : [];
  const filesByServiceEnv = new Map<string, PublicCredentialFile[]>();
  for (const file of fileRows) {
    const mapKey = `${file.service}:${file.environment}`;
    const list = filesByServiceEnv.get(mapKey) ?? [];
    list.push(publicCredentialFile(file));
    filesByServiceEnv.set(mapKey, list);
  }
  return {
    institution: definition.slug,
    label: definition.label,
    documentation: definition.documentation,
    officialSite: definition.officialSite,
    research: definition.research,
    services: definition.services.map(service => {
      const byEnvironment = Object.fromEntries(BANK_ENVIRONMENTS.map(environment => {
        const row = rows.find(item => item.service === service.key && item.environment === environment);
        const serviceFiles = fileRows.filter(file => file.service === service.key && file.environment === environment);
        return [environment, {
          ...environmentStatus(tenantId, service, environment as BankEnvironment, row, serviceFiles),
          files: filesByServiceEnv.get(`${service.key}:${environment}`) ?? [],
        }];
      })) as Record<BankEnvironment, ReturnType<typeof environmentStatus> & { files: PublicCredentialFile[] }>;
      const selected = selectedByOperation.get(service.key);
      return {
        ...publicServiceDef(service),
        environments: byEnvironment,
        selectedAccount: selected ? { bankConnectionId: selected.bankConnectionId, externalAccountId: selected.externalAccountId, accountLabel: selected.accountLabel, agency: selected.agency, accountNumber: selected.accountNumber, accountType: selected.accountType } : null,
      };
    }),
    openFinance: connection ? {
      connectionId: connection.id, status: connection.status, consentId: connection.consentId,
      expiresAt: connection.expiresAt?.toISOString() ?? null, lastSyncAt: connection.lastSyncAt?.toISOString() ?? null,
      notes: connection.notes, accounts,
    } : null,
  };
}

rmConnectRoutes.get('/bank-credentials', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar credenciamento bancário.' });
    const tenantId = req.auth!.tenantId!;
    const items = await Promise.all(BANK_CREDENTIAL_INSTITUTIONS.map(definition => institutionView(tenantId, definition.slug)));
    return res.json({ items, environments: BANK_ENVIRONMENTS, operations: BANK_OPERATION_KEYS.map(key => ({ key, label: BANK_OPERATION_LABELS[key] })) });
  } catch (error) { return next(error); }
});

rmConnectRoutes.get('/bank-credentials/:institution', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar credenciamento bancário.' });
    const view = await institutionView(req.auth!.tenantId!, req.params.institution);
    if (!view) return res.status(404).json({ message: 'Instituição não encontrada no catálogo de credenciamento bancário.' });
    return res.json(view);
  } catch (error) { return next(error); }
});

const bankEnvironmentSchema = z.enum(['HOMOLOGATION', 'PRODUCTION']);

rmConnectRoutes.put('/bank-credentials/:institution/:service', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para gerenciar credenciamento bancário.' });
    const def = findBankServiceDef(req.params.institution, req.params.service);
    if (!def) return res.status(404).json({ message: 'Serviço não existe para esta instituição no catálogo de credenciamento.' });
    const parsed = z.object({
      environment: bankEnvironmentSchema,
      credentials: z.record(z.string(), z.string().max(20000)).default({}),
      clearCredentials: z.array(z.string().max(100)).default([]),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const validKeys = new Set(def.fields.map(field => field.key));
    const unknown = [...Object.keys(parsed.data.credentials), ...parsed.data.clearCredentials].filter(key => !validKeys.has(key));
    if (unknown.length > 0) return res.status(400).json({ message: 'Campos que não se aplicam a este serviço foram recusados.', unknown });
    const validation = validateBankCredentialValues(def, parsed.data.credentials, parsed.data.environment);
    if (!validation.ok) return res.status(400).json({ message: 'Validation failed', errors: validation.errors });
    if (Object.keys(validation.cleaned).length === 0 && parsed.data.clearCredentials.length === 0) {
      return res.status(400).json({ message: 'Informe ao menos um campo de credencial para salvar.' });
    }
    const tenantId = req.auth!.tenantId!;
    const fileFields = def.fields.filter(field => field.type === 'file');
    const serviceFiles = fileFields.length > 0
      ? await prisma.bankCredentialFile.findMany({ where: { tenantId, institution: req.params.institution, service: def.key, environment: parsed.data.environment } })
      : [];
    const hasCertificatePassword = def.fields.some(field => field.key === 'certificatePassword') && validation.cleaned.certificatePassword !== undefined;
    if (hasCertificatePassword && serviceFiles.length > 0) {
      // A senha salva precisa abrir o certificado já enviado; senha errada é recusada antes de gravar.
      await assertCredentialFilePassword(tenantId, req.params.institution, def.key, parsed.data.environment, validation.cleaned.certificatePassword);
    }
    const { stored, missingRequired } = await saveBankCredentials(tenantId, def, req.params.institution, parsed.data.environment, validation.cleaned, parsed.data.clearCredentials, serviceFiles);
    const removedFileKeys: string[] = [];
    for (const clearKey of parsed.data.clearCredentials) {
      const field = def.fields.find(item => item.key === clearKey);
      if (field?.type !== 'file') continue;
      if (await removeBankCredentialFile(tenantId, req.params.institution, def.key, parsed.data.environment, clearKey)) removedFileKeys.push(clearKey);
    }
    const refreshedFileKeys: string[] = [];
    if (hasCertificatePassword) {
      for (const file of serviceFiles) {
        if (parsed.data.clearCredentials.includes(file.fieldKey)) continue;
        const refreshed = await refreshCredentialFileWithPassword(tenantId, req.params.institution, def.key, parsed.data.environment, file.fieldKey, validation.cleaned.certificatePassword);
        if (refreshed) refreshedFileKeys.push(file.fieldKey);
      }
    }
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_CREDENTIALS_UPDATED', entityType: 'BankProviderConfig', entityId: `${req.params.institution}:${def.key}:${parsed.data.environment}`, metadata: { institution: req.params.institution, service: def.key, environment: parsed.data.environment, changed: Object.keys(validation.cleaned), cleared: parsed.data.clearCredentials, removedFileKeys, refreshedFileKeys } } });
    const configuredKeys = [...new Set([...Object.keys(stored), ...serviceFiles.map(file => file.fieldKey)])].filter(fieldKey => !parsed.data.clearCredentials.includes(fieldKey)).sort();
    return res.json({ institution: req.params.institution, service: def.key, environment: parsed.data.environment, configuredKeys, missingRequired });
  } catch (error) {
    if (error instanceof CredentialFileError) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

const bankCredentialFileUploadSchema = z.object({
  environment: bankEnvironmentSchema,
  fieldKey: z.string().min(1).max(100).optional(),
  fileName: z.string().min(1).max(300),
  contentBase64: z.string().min(1),
  password: z.string().max(500).optional(),
  replace: z.boolean().optional(),
});

rmConnectRoutes.post('/bank-credentials/:institution/:service/files/:fieldKey', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para enviar arquivos de credenciamento bancário.' });
    const def = findBankServiceDef(req.params.institution, req.params.service);
    if (!def) return res.status(404).json({ message: 'Serviço não existe para esta instituição no catálogo de credenciamento.' });
    const field = def.fields.find(item => item.key === req.params.fieldKey);
    if (!field) return res.status(404).json({ message: 'Campo não existe para este serviço no catálogo de credenciamento.' });
    if (field.type !== 'file') return res.status(400).json({ message: 'Este campo aceita texto ou senha, não arquivo. Preencha e salve o campo diretamente.' });
    const parsed = bankCredentialFileUploadSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const saved = await saveBankCredentialFile({
      tenantId, institution: req.params.institution, service: def.key, environment: parsed.data.environment, fieldKey: field.key, field,
      fileName: parsed.data.fileName, contentBase64: parsed.data.contentBase64, password: parsed.data.password ?? null,
      replace: parsed.data.replace === true, uploadedBy: req.auth!.userId,
    });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_CREDENTIAL_FILE_UPLOADED', entityType: 'BankCredentialFile', entityId: `${req.params.institution}:${def.key}:${parsed.data.environment}:${field.key}`, metadata: { institution: req.params.institution, service: def.key, environment: parsed.data.environment, fieldKey: field.key, fileName: saved.fileName, extension: saved.extension, sizeBytes: saved.sizeBytes, sha256: saved.sha256, status: saved.status, validTo: saved.validTo, replaced: parsed.data.replace === true } } });
    return res.status(201).json({ file: saved });
  } catch (error) {
    if (error instanceof CredentialFileError) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

rmConnectRoutes.delete('/bank-credentials/:institution/:service/files/:fieldKey', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para remover arquivos de credenciamento bancário.' });
    const def = findBankServiceDef(req.params.institution, req.params.service);
    if (!def) return res.status(404).json({ message: 'Serviço não existe para esta instituição no catálogo de credenciamento.' });
    const field = def.fields.find(item => item.key === req.params.fieldKey);
    if (!field) return res.status(404).json({ message: 'Campo não existe para este serviço no catálogo de credenciamento.' });
    const environment = bankEnvironmentSchema.safeParse(req.query.environment);
    if (!environment.success) return res.status(400).json({ message: 'Ambiente inválido: use HOMOLOGATION ou PRODUCTION.' });
    const tenantId = req.auth!.tenantId!;
    const removed = await removeBankCredentialFile(tenantId, req.params.institution, def.key, environment.data, field.key);
    if (!removed) return res.status(404).json({ message: 'Nenhum arquivo enviado neste campo e ambiente.' });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_CREDENTIAL_FILE_REMOVED', entityType: 'BankCredentialFile', entityId: `${req.params.institution}:${def.key}:${environment.data}:${field.key}`, metadata: { institution: req.params.institution, service: def.key, environment: environment.data, fieldKey: field.key } } });
    return res.json({ institution: req.params.institution, service: def.key, environment: environment.data, fieldKey: field.key, removed: true });
  } catch (error) { return next(error); }
});

rmConnectRoutes.delete('/bank-credentials/:institution/:service', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para gerenciar credenciamento bancário.' });
    const def = findBankServiceDef(req.params.institution, req.params.service);
    if (!def) return res.status(404).json({ message: 'Serviço não existe para esta instituição no catálogo de credenciamento.' });
    const environment = req.query.environment === undefined ? undefined : bankEnvironmentSchema.safeParse(req.query.environment);
    if (environment && !environment.success) return res.status(400).json({ message: 'Ambiente inválido: use HOMOLOGATION ou PRODUCTION.' });
    const tenantId = req.auth!.tenantId!;
    await clearBankCredentials(tenantId, req.params.institution, def.key, environment?.data);
    await removeCredentialFilesForService(tenantId, req.params.institution, def.key, environment?.data);
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_CREDENTIALS_CLEARED', entityType: 'BankProviderConfig', entityId: `${req.params.institution}:${def.key}`, metadata: { institution: req.params.institution, service: def.key, environment: environment?.data ?? 'ALL' } } });
    return res.json({ institution: req.params.institution, service: def.key, cleared: true, environment: environment?.data ?? 'ALL' });
  } catch (error) { return next(error); }
});

rmConnectRoutes.post('/bank-credentials/:institution/:service/test', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para testar credenciamento bancário.' });
    const def = findBankServiceDef(req.params.institution, req.params.service);
    if (!def) return res.status(404).json({ message: 'Serviço não existe para esta instituição no catálogo de credenciamento.' });
    const parsed = z.object({ environment: bankEnvironmentSchema }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const key = { tenantId_institution_service_environment: { tenantId, institution: req.params.institution, service: def.key, environment: parsed.data.environment } };
    const row = await prisma.bankProviderConfig.findUnique({ where: key });
    const stored = row ? readRowCredentials(tenantId, row) ?? {} : {};
    const fileRows = await prisma.bankCredentialFile.findMany({ where: { tenantId, institution: req.params.institution, service: def.key, environment: parsed.data.environment } });
    const credentials = await credentialsWithCredentialFiles(tenantId, req.params.institution, def.key, parsed.data.environment, stored, fileRows);
    if (Object.keys(credentials).length === 0) {
      return res.status(409).json({ message: 'Salve as credenciais deste serviço antes de testar a conexão.' });
    }
    const missing = missingRequiredKeys(def, credentials, parsed.data.environment);
    if (missing.length > 0) return res.status(409).json({ message: `Credenciais incompletas: ${missing.join(', ')}.`, missingRequired: missing });
    const result = await probeBankService(def, credentials, parsed.data.environment);
    const testedAt = new Date();
    await prisma.bankProviderConfig.update({ where: key, data: { lastTestAt: testedAt, lastTestOk: result.ok, lastTestMessage: result.message, lastTestLatencyMs: result.latencyMs } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_CREDENTIALS_TESTED', entityType: 'BankProviderConfig', entityId: `${req.params.institution}:${def.key}:${parsed.data.environment}`, metadata: { institution: req.params.institution, service: def.key, environment: parsed.data.environment, ok: result.ok, httpStatus: result.httpStatus, latencyMs: result.latencyMs } } });
    return res.json({ ...result, testedAt: testedAt.toISOString(), environment: parsed.data.environment, status: result.ok ? 'TEST_OK' : 'TEST_FAILED' });
  } catch (error) { return next(error); }
});

// ---- Conta selecionada por operação (Open Finance) ----
// Cada operação usa UMA conta. A seleção só aceita conta que existe no consentimento ATIVO da empresa.

rmConnectRoutes.get('/bank-connections/selection', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para consultar contas bancárias.' });
    const tenantId = req.auth!.tenantId!;
    const [connections, selections] = await Promise.all([
      prisma.bankConnection.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' } }),
      prisma.bankOperationAccount.findMany({ where: { tenantId } }),
    ]);
    const byId = new Map(connections.map(connection => [connection.id, connection]));
    const available = connections.flatMap(connection => connectionAccounts(connection).map(account => ({
      bankConnectionId: connection.id, institution: connection.institution, connectionStatus: connection.status,
      externalAccountId: account.id, accountLabel: account.name, agency: account.agency ?? null, accountNumber: account.number ?? null,
      accountType: account.type ?? null, holderName: account.holderName ?? null,
    })));
    return res.json({
      available,
      operations: BANK_OPERATION_KEYS.map(key => {
        const selection = selections.find(item => item.operation === key);
        const connection = selection ? byId.get(selection.bankConnectionId) : undefined;
        return {
          operation: key, label: BANK_OPERATION_LABELS[key],
          selected: selection && connection ? {
            bankConnectionId: selection.bankConnectionId, institution: connection.institution, connectionStatus: connection.status,
            externalAccountId: selection.externalAccountId, accountLabel: selection.accountLabel, agency: selection.agency,
            accountNumber: selection.accountNumber, accountType: selection.accountType,
          } : null,
        };
      }),
    });
  } catch (error) { return next(error); }
});

rmConnectRoutes.put('/bank-connections/selection', async (req, res, next) => {
  try {
    if (!can(req, 'banking.connections:query')) return res.status(403).json({ message: 'Perfil sem permissão para selecionar contas bancárias.' });
    const parsed = z.object({
      operation: z.enum(BANK_OPERATION_KEYS),
      bankConnectionId: z.string().uuid(),
      externalAccountId: z.string().trim().min(1).max(120),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const connection = await prisma.bankConnection.findFirst({ where: { id: parsed.data.bankConnectionId, tenantId } });
    if (!connection) return res.status(404).json({ message: 'Conexão bancária não encontrada.' });
    if (connection.status !== 'ACTIVE') return res.status(409).json({ message: 'Somente conexão Open Finance ativa permite selecionar conta para operações.' });
    const account = connectionAccounts(connection).find(item => item.id === parsed.data.externalAccountId);
    if (!account) return res.status(400).json({ message: 'Conta não pertence ao consentimento desta conexão.' });
    const selection = await prisma.bankOperationAccount.upsert({
      where: { tenantId_operation: { tenantId, operation: parsed.data.operation } },
      create: { tenantId, operation: parsed.data.operation, bankConnectionId: connection.id, externalAccountId: account.id, accountLabel: account.name, agency: account.agency ?? null, accountNumber: account.number ?? null, accountType: account.type ?? null },
      update: { bankConnectionId: connection.id, externalAccountId: account.id, accountLabel: account.name, agency: account.agency ?? null, accountNumber: account.number ?? null, accountType: account.type ?? null },
    });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'BANK_OPERATION_ACCOUNT_SELECTED', entityType: 'BankOperationAccount', entityId: selection.id, metadata: { operation: parsed.data.operation, institution: connection.institution, bankConnectionId: connection.id, externalAccountId: account.id } } });
    return res.json({ operation: selection.operation, label: BANK_OPERATION_LABELS[parsed.data.operation as BankOperationKey], bankConnectionId: selection.bankConnectionId, institution: connection.institution, externalAccountId: selection.externalAccountId, accountLabel: selection.accountLabel, agency: selection.agency, accountNumber: selection.accountNumber, accountType: selection.accountType });
  } catch (error) { return next(error); }
});
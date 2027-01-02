# Inventário Técnico — RM Restaurant Evolution 2027

Auditoria de backend, APIs, banco de dados, serviços, workers, eventos, middlewares e infraestrutura do repositório `Sistema-de-Restaurante` (branch `main`, `HEAD` `04515c66a6a7aa373a6dd1279878cabcbc9e6f99`).

Data da leitura: 02/01/2027. Documento de investigação: nenhum arquivo de código foi alterado nesta auditoria.

> **Regra de leitura:** este documento descreve o que está **no código**. Presença de código não prova homologação externa nem execução em produção; onde isso não foi verificado, está escrito explicitamente.

---

## 1. Metodologia e limites

- Inspeção direta de arquivos, schema Prisma, migrations, `package.json`, rotas Express, testes e documentação existente no repositório.
- Contagens geradas por leitura do código: 87 módulos de rota com endpoints declarados, 822 declarações de rota nesses módulos, 174 modelos Prisma, 58 enums, 92 pastas de migration na árvore (91 rastreadas + 1 não rastreada), 187 arquivos de teste na API, 37 no web, 1 no print-agent.
- Não houve acesso ao banco de produção (Supabase), nem execução de migrations, nem leitura de dados de clientes.
- Credenciais não são exibidas; apenas nomes de variáveis de ambiente.

---

## 2. Organização do monorepo

| Caminho | Papel |
|---|---|
| `apps/api` | API REST (Express + Prisma) e worker de segundo plano (`src/worker.ts`) |
| `apps/web` | App principal do restaurante e do master (Next.js, App Router) |
| `apps/admin` | App administrativo (Next.js); as 23 páginas reaproveitam telas do web (ex.: `apps/admin/app/companies/page.tsx` reexporta `../../../web/app/companies/page`) |
| `apps/site` | Site institucional/comercial (Next.js) com rotas próprias `/api/site/[...path]` |
| `apps/print-agent` | Agente local de impressão (`src/agent.js`) |
| `packages/db` | Schema Prisma e migrations (`prisma/schema.prisma`, `prisma/migrations`) |
| `packages/shared` | Tipos/utilitários compartilhados |
| `scripts` | `test-db.sh`, geradores de catálogos (`generate-access-screens.mjs`, `generate-guide-screens.mjs`), backup (`scripts/backup/`), auditorias |
| `docs` | Documentação, incluindo `docs/EVOLUTION-2027/` e esta auditoria em `docs/AUDITORIA-EVOLUTION-2027/` |
| `reports` | Relatórios HTML |

---

## 3. Arquitetura de execução da API

### 3.1 Ponto de entrada — `apps/api/src/index.ts`

- Express com `trust proxy = 1`.
- `helmet()` para cabeçalhos de segurança.
- CORS com allowlist: origem exata de `CORS_ORIGIN`, mais `RM_RESTAURANT_URL` e `RM_ADMIN_URL`. Em ambiente não-produção aceita `localhost`, `127.0.0.1`, `[::1]` e hosts pré-visualização `*.vercel.run`, `*.p3.mlaiworld.com`, `*.p6.mlaiworld.com`. Origem fora da lista gera `OriginNotAllowedError` → HTTP 403.
- Rate limiting em memória por sessão (3000 requisições/15 min) ou por IP sem sessão (300/15 min); orçamentos específicos: `print-agent` 1500/15 min e `inbound` 1000. Caminhos de máquina ficam fora do orçamento comum: `/print-agent`, `/public`, `/inbound`, `/payments/webhook`, `/open`, `/site`, `/site-admin`. Rotas de health nunca são limitadas.
- Rotas de saúde:
  - `GET /api/v1` — informação básica da API.
  - `GET /api/v1/health/live` — vivacidade (`{"status":"ok"}`).
  - `GET /api/v1/health` — prontidão (consulta o Prisma; 503 se não pronto; não expõe detalhes).
  - `GET /api/v1/health/detail` e `/health/worker` — protegidos por `requireAuth` master ou cabeçalho `X-Health-Token`.
- Middleware `redactCosts`: remove custos/margens para perfis sem permissão financeira em `products`, `inventory`, `orders`, `production`, `tables`, `delivery`, `catalog`, `dashboard`.
- Montagem das rotas (prefixo `/api/v1`): `auth`, `tenants`, `company-registry`, `contracts`, `migrations`, `plans`, `intelligence`, `profit`, `pricing`, `tef`, `ai`, `support`, `commercial` (inclui `support/commercial` e `billing/reports`), `homologations`, `units`, `dashboard`, `command-center`, `employees`, `products`, `production`, `orders`, `pos-terminal`, `inventory`, `cash`, `delivery`, `whatsapp`, `whatsapp/comunicacao`, `financial`, `reports`, `reports-extra`, `printing`, `print-agent`, `tables`, `table-requests`, `alerts`, `notifications`, `commissions`, `network`, `guide`, `assistant`, `platform/ai`, `platform/ai-core`, `bank-reconciliation`, `public/leads`, `public/contracts`, `public/courier`, `public/store`, `public`, `customers`, `purchasing`, `coupons`, `reservations`, `catalog`, `users`, `shifts`, `quality`, `payments`, `fiscal`, `fiscal-registry`, `integrations`, `rm-connect`, `audit`, `webhooks`, `api-credentials`, `open`, `mobile`, `access`, `scale`, `promotions`, `category-schedules`, `product-tools`, `settings`, `appearance`, `releases`, `couriers`, `carriers`, `payment-methods`, `financial-categories`, `cover-events`, `tax-rules`, `inbound`, `site`, `site-admin`.
- Tratamento de erros: 404 JSON, 400 para JSON inválido, 413 para corpo grande, 500 genérico sem vazamento de detalhe.
- Bootstrap: validação de ambiente (`assertEnv`), trava de processo único, `startAiConfigRefresh`, `ensurePermissionRegistry`, `ensureModuleCatalogOnce`, `ensureCommandCenterGrants`, gerenciamento de sessões WhatsApp no modo API, worker embutido opcional (`embeddedWorkerEnabled`/`startEmbeddedWorker`), desligamento gracioso em SIGINT/SIGTERM com timeout forçado de 25 s.

### 3.2 Autenticação, sessão e CSRF — `apps/api/src/middleware/auth.ts` e correlatos

- Sessão por cookieHttpOnly; login emite também o cookie `rm_csrf`. Escritas exigem dupla verificação CSRF: cookie `rm_csrf` + cabeçalho `x-csrf-token` + `Origin` igual ao host da API; caso contrário `CSRF_INVALID`.
- Cookies com `sameSite: 'lax'`, `path: '/'`, `secure` em produção ou requisição HTTPS.
- Suporte a token JWT (inclui EventSource com `?unitId=` e autenticação de agente por `agent-auth.ts`).
- MFA (TOTP) com criptografia via `MFA_ENCRYPTION_KEY`.
- Controle de acesso declarativo em `apps/api/src/lib/access/catalog/*.ts`; teste `access.test.ts` e `access-enforcement.integration.test.ts` falham se uma rota nova não estiver no catálogo.
- Separação multiempresa (`tenantId`) e por unidade (`unitId`) aplicada nas consultas; rotas públicas usam tokens próprios (entregador, acompanhamento, loja, contrato).

### 3.3 Worker e processamento em segundo plano — `apps/api/src/worker.ts`

- Executa como processo separado (`npm run start:worker` ou `npm run worker`) ou embutido na API.
- Ciclo de trabalho:
  - libera pedidos agendados vencidos;
  - automações por loja a cada `AUTOMATIONS_INTERVAL_MS` (padrão 15 min);
  - outbox de WhatsApp Cloud API quando configurado;
  - sessões WhatsApp Web por QR (biblioteca Baileys) com eleição de líder no banco (`WhatsappManager`);
  - polling de marketplaces (`IFOOD_POLL_INTERVAL_MS`, `KEETA_POLL_INTERVAL_MS`, `RAPPI_POLL_INTERVAL_MS`, padrão 60 s);
  - envio de e-mails por SMTP (`smtpEmailProviderFromEnv`);
  - monitor `WorkerMonitor` e batimento `WorkerHeartbeat`, consultável em `GET /api/v1/health/worker`;
  - retentativas de conexão com o banco; `unhandledRejection` registrado sem derrubar o processo; `uncaughtException` encerra o processo.

### 3.4 Eventos em tempo real (SSE)

- `apps/api/src/lib/live-events.ts`: hub de Server-Sent Events em memória com `LIVE_RETRY_MS = 3000`, `LIVE_HEARTBEAT_MS = 15000`, `MAX_LIVE_STREAMS = 500`, `MAX_LIVE_CHANNELS = 8`, proteção de listeners e limpeza em `res.on('error')`/`close`. O hub é local ao processo: em múltiplas instâncias, eventos não se propagam entre processos (limitação arquitetural registrada em pendências).
- `apps/api/src/lib/courier-live.ts`: monta snapshots e canais por cliente, entregador, restaurante e central de delivery.
- Rotas SSE: `GET /api/v1/public/courier/track/:trackingToken/stream`, rotas do portal do entregador (`/api/v1/public/courier/...`), `GET /api/v1/delivery/stream` (restaurante) e `GET /api/v1/couriers/:id/live`.

### 3.5 Cache, uploads, auditoria e logs

- Logs estruturados com identificação de requisição; auditoria em `AuditLog`; chamadas externas em `WebhookLog`, `ApiRequestLog`, `PaymentProviderLog`.
- Uploads tratados na API (multer e serviços específicos); certificados bancários (`BankCredentialFile`) e certificados fiscais são armazenados selados (`apps/api/src/lib/bank-credential-files.ts`, `fiscal-certificate.ts`), nunca em texto de configuração ou resposta.
- Cache leve em memória para catálogos/permissões; `apps/web` mantém proxy próprio (`apps/web/proxy.ts` / `middleware`) para repassar requisições à `API_INTERNAL_URL`.

---

## 4. Rotas da API (87 arquivos montados com endpoints)

Total de declarações `Routes.*` nesses arquivos: **822**. Abaixo, a contagem por arquivo de rota (rotas inline de health/info em `index.ts` não entram na contagem).

| Arquivo de rota (`apps/api/src/routes/`) | Endpoints | Arquivo de rota | Endpoints |
|---|---:|---|---:|
| `site-admin.ts` | 59 | `users.ts` | 5 |
| `wa-comunicacao.ts` | 43 | `public-contracts.ts` | 5 |
| `ai-core.ts` | 37 | `public.ts` | 5 |
| `rm-connect.ts` | 31 | `pos-terminal.ts` | 5 |
| `fiscal.ts` | 31 | `notifications.ts` | 5 |
| `whatsapp.ts` | 28 | `cover-events.ts` | 5 |
| `migrations.ts` | 27 | `units.ts` | 4 |
| `integrations.ts` | 20 | `tables.ts` | 4 |
| `fiscal-registry.ts` | 19 | `table-requests.ts` | 4 |
| `contracts.ts` | 19 | `shifts.ts` | 4 |
| `inventory.ts` | 18 | `scale.ts` | 4 |
| `commercial.ts` | 16 | `reports.ts` | 4 |
| `access.ts` | 16 | `promotions.ts` | 4 |
| `tenants.ts` | 15 | `platform-ai.ts` | 4 |
| `site.ts` | 15 | `intelligence.ts` | 4 |
| `open-api.ts` | 15 | `guide.ts` | 4 |
| `products.ts` | 14 | `financial-categories.ts` | 4 |
| `ai.ts` | 14 | `command-center.ts` | 4 |
| `tef.ts` | 13 | `carriers.ts` | 4 |
| `printing.ts` | 13 | `reservations.ts` | 3 |
| `financial.ts` | 12 | `product-models.ts` | 3 |
| `customers.ts` | 12 | `print-agent.ts` | 3 |
| `support.ts` | 11 | `employees.ts` | 3 |
| `homologations.ts` | 11 | `coupons.ts` | 3 |
| `delivery.ts` | 11 | `appearance.ts` | 3 |
| `auth.ts` | 11 | `reports-extra.ts` | 2 |
| `purchasing.ts` | 10 | `releases.ts` | 2 |
| `webhooks.ts` | 9 | `product-tools.ts` | 2 |
| `production.ts` | 9 | `network.ts` | 2 |
| `pricing.ts` | 9 | `keeta-webhook.ts` | 2 |
| `orders.ts` | 9 | `dashboard.ts` | 2 |
| `couriers.ts` | 9 | `commercial-reports.ts` | 2 |
| `commercial-billing.ts` | 9 | `category-schedules.ts` | 2 |
| `quality.ts` | 8 | `bank-reconciliation.ts` | 2 |
| `courier-portal.ts` | 8 | `audit.ts` | 2 |
| `company-registry.ts` | 8 | `rappi-webhook.ts` | 1 |
| `catalog.ts` | 8 | `mobile.ts` | 1 |
| `tax-rules.ts` | 7 | `assistant.ts` | 1 |
| `settings.ts` | 7 | `alerts.ts` | 1 |
| `profit.ts` | 7 | | |
| `commissions.ts` | 7 | | |
| `api-credentials.ts` | 7 | | |
| `store-account.ts` | 6 | | |
| `store.ts` | 6 | | |
| `plans.ts` | 6 | | |
| `payments.ts` | 6 | | |
| `payment-methods.ts` | 6 | | |
| `cash.ts` | 6 | | |

Observação: `quality.ts` existe na árvore local, porém está **não rastreado** no Git (`git status`), assim como `apps/api/src/lib/evolution.ts`, `apps/api/src/lib/live-events.ts`, `apps/api/src/lib/courier-live.ts` e a migration `20270102000000_evolution_quality`.

---

## 5. Banco de dados — PostgreSQL + Prisma

### 5.1 Números gerais do schema (`packages/db/prisma/schema.prisma`)

- **174 modelos**, **58 enums**, **267 chaves estrangeiras**, **196 índices**, **69 restrições únicas**, 4.496 linhas de schema.
- **125 modelos com `tenantId`** (isolamento direto por empresa/restaurante) e **49 sem `tenantId`** (globais da plataforma, catálogos, tabelas-filhas acessadas pelo pai ou tabelas ligadas ao site comercial).
- Modelos sem `tenantId` incluem: `Tenant`, tabelas filhas de pedido (`OrderItem`, `OrderItemModifier`, `PurchaseItem`, `InventoryCountLine`, `RecipeIngredient`, `ModifierOption`, `ProductModifierGroup`, `ComboComponent`, `ProductImage`, `ProductUnitPrice` não — esta tem), tabelas globais de plataforma/SaaS (`SaaSPlan`, `PlanModule`, `PlanPrice`, `SaaSModule`, `ModuleHomologation`, `ModuleHomologationEvent`, `SaaSCampaign`, `SaaSCoupon`, `SaaSLead`, `ContractTemplate`, `ContractVersion`, `ContractSignature`, `ContractEvent`, `PermissionDefinition`, `PermissionGroupGrant`, `PermissionGroupUnit`, `PlatformAiConfig`, `PaymentProviderConfig`, `PaymentProviderLog`, `GatewayCharge`, `GatewayWebhookEvent`, `CommercialProposal`, `SaaSLeadInteraction`, `SitePage`, `SiteSetting`, `SiteMedia`, `PlanPublication`, `SiteMarketingCampaign`, `SiteMarketingContent`, `MarketingIntegration`, `AiCoreConnection`, `AiCoreConnectionEvent`, `AiCoreServer`, `AiCoreAgentVersion`, `MigrationMappingTemplate`, `WhatsappManager`, `WorkerHeartbeat`).
- Risco de integridade a observar: tabelas-filhas sem `tenantId` dependem de o código sempre filtrar pelo pai; qualquer consulta direta por id precisa carregar o pai para validar o tenant.

### 5.2 Enums (58)

`InventoryScope`, `InventoryCountStatus`, `WasteReason`, `LoyaltyEntryType`, `TableRequestType`, `CommissionKind`, `TableRequestStatus`, `ModifierPricingMode`, `FiscalEnvironment`, `TenantStatus`, `PlanType`, `UserRole`, `UserStatus`, `OrderChannel`, `OrderStatus`, `OrderItemStatus`, `StockMovementType`, `ProductStockMovementType`, `ProductStockOrigin`, `CashSessionStatus`, `PaymentMethod`, `PaymentStatus`, `DeliveryStatus`, `MessageStatus`, `FinancialEntryType`, `FinancialEntryStatus`, `PrinterKind`, `PrintJobKind`, `PrintJobStatus`, `PurchaseStatus`, `DiscountType`, `ReservationStatus`, `ChargeStatus`, `FiscalKind`, `FiscalStatus`, `LicenseStatus`, `BillingPeriod`, `ProvisioningStatus`, `MarketingCampaignStatus`, `CampaignEventStatus`, `ReportScheduleKind`, `CatalogStatus`, `ModuleBilling`, `CampaignAudience`, `CampaignStatus`, `SaaSInvoiceStatus`, `ModuleHomologationStatus`, `TicketStatus`, `TicketPriority`, `LeadStatus`, `TefStatus`, `TefIntegrationStatus`, `ContractTemplateStatus`, `ContractKind`, `ContractStatus`, `ContractSignatureStatus`, `PermissionUnitScope`, `PermissionEffect`.

### 5.3 Modelos (174)

Colunas: número de campos, FKs (relações), quantidade de índices e restrições únicas declarados, e presença de `tenantId`.

| Modelo | Campos | FKs | Índices/Uniques | tenantId |
|---|---:|---:|---:|---|
| `Tenant` | 126 | 0 | 1 | não |
| `Unit` | 42 | 1 | 2 | sim |
| `User` | 33 | 4 | 2 | sim |
| `Employee` | 16 | 2 | 2 | sim |
| `ProductCategory` | 10 | 2 | 1 | sim |
| `ProductionSector` | 20 | 2 | 2 | sim |
| `Printer` | 23 | 4 | 1 | sim |
| `Product` | 67 | 6 | 4 | sim |
| `Order` | 51 | 7 | 3 | sim |
| `OrderItem` | 26 | 4 | 2 | não |
| `Ingredient` | 21 | 2 | 2 | sim |
| `Supplier` | 22 | 1 | 1 | sim |
| `PurchaseOrder` | 19 | 3 | 2 | sim |
| `PurchaseItem` | 9 | 2 | 1 | não |
| `InventoryCount` | 14 | 1 | 1 | sim |
| `InventoryCountLine` | 12 | 2 | 2 | não |
| `Recipe` | 9 | 2 | 1 | sim |
| `RecipeIngredient` | 6 | 2 | 1 | não |
| `StockMovement` | 15 | 3 | 2 | sim |
| `ProductStockMovement` | 19 | 3 | 6 | sim |
| `CashSession` | 14 | 2 | 1 | sim |
| `Payment` | 24 | 4 | 2 | sim |
| `DeliveryJob` | 29 | 4 | 1 | sim |
| `WhatsappMessage` | 22 | 2 | 4 | sim |
| `FinancialEntry` | 36 | 7 | 4 | sim |
| `Customer` | 29 | 1 | 2 | sim |
| `LoyaltyEntry` | 13 | 2 | 2 | sim |
| `RestaurantTable` | 13 | 2 | 1 | sim |
| `TableRequest` | 12 | 2 | 2 | sim |
| `ProductUnitPrice` | 9 | 3 | 2 | sim |
| `CommissionClosing` | 9 | 1 | 1 | sim |
| `CommissionRule` | 14 | 1 | 1 | sim |
| `Notification` | 12 | 1 | 2 | sim |
| `PrintAgent` | 13 | 2 | 1 | sim |
| `PrintJob` | 22 | 5 | 2 | sim |
| `Coupon` | 14 | 1 | 1 | sim |
| `DeliveryZone` | 13 | 2 | 1 | sim |
| `Reservation` | 14 | 3 | 1 | sim |
| `ModifierGroup` | 11 | 1 | 1 | sim |
| `ModifierOption` | 11 | 3 | 1 | não |
| `ProductModifierGroup` | 4 | 2 | 0 | não |
| `OrderItemModifier` | 10 | 1 | 1 | não |
| `ComboComponent` | 5 | 2 | 0 | não |
| `Shift` | 12 | 3 | 2 | sim |
| `PaymentCharge` | 17 | 3 | 2 | sim |
| `FiscalDocument` | 30 | 3 | 3 | sim |
| `FiscalNumbering` | 9 | 1 | 1 | sim |
| `FiscalSettings` | 26 | 2 | 0 | sim |
| `FiscalUnitConfig` | 17 | 2 | 1 | sim |
| `FiscalEvent` | 20 | 2 | 2 | sim |
| `Integration` | 11 | 1 | 1 | sim |
| `ExternalOrder` | 9 | 2 | 1 | sim |
| `MarketplaceProviderConfig` | 12 | 1 | 2 | sim |
| `IfoodSyncRun` | 22 | 1 | 2 | sim |
| `AuditLog` | 10 | 2 | 2 | sim |
| `SaaSPlan` | 28 | 0 | 3 | não |
| `PlanModule` | 6 | 1 | 1 | não |
| `PlanPrice` | 5 | 1 | 1 | não |
| `TenantLicense` | 18 | 2 | 0 | sim |
| `TenantModule` | 13 | 1 | 1 | sim |
| `TenantProvisioning` | 14 | 1 | 1 | sim |
| `TenantSettings` | 7 | 1 | 0 | sim |
| `Courier` | 19 | 1 | 1 | sim |
| `CourierLocation` | 9 | 0 | 2 | sim |
| `Carrier` | 10 | 1 | 1 | sim |
| `PaymentMethodConfig` | 17 | 1 | 1 | sim |
| `FinancialCategory` | 10 | 2 | 1 | sim |
| `Promotion` | 13 | 1 | 1 | sim |
| `PromotionProduct` | 4 | 2 | 1 | não |
| `CategorySchedule` | 8 | 2 | 1 | sim |
| `CoverEvent` | 10 | 1 | 1 | sim |
| `PasswordRelease` | 9 | 1 | 1 | sim |
| `TaxRule` | 40 | 1 | 1 | sim |
| `WhatsappSession` | 15 | 1 | 0 | sim |
| `WhatsappAuthKey` | 5 | 1 | 0 | sim |
| `PlatformAiConfig` | 9 | 0 | 0 | não |
| `WhatsappConversation` | 19 | 1 | 2 | sim |
| `WhatsappChatMessage` | 13 | 1 | 4 | sim |
| `WhatsappAutoMessage` | 5 | 1 | 0 | sim |
| `MarketingCampaign` | 32 | 2 | 3 | sim |
| `MarketingPromotion` | 28 | 2 | 2 | sim |
| `MarketingTemplate` | 8 | 1 | 2 | sim |
| `MarketingCampaignEvent` | 11 | 2 | 2 | sim |
| `ReportRecipient` | 10 | 1 | 1 | sim |
| `ReportSchedule` | 15 | 1 | 1 | sim |
| `WhatsappAgentAction` | 15 | 2 | 3 | sim |
| `WhatsappKnowledge` | 9 | 1 | 1 | sim |
| `WhatsappUnanswered` | 6 | 1 | 2 | sim |
| `WhatsappManager` | 4 | 0 | 0 | não |
| `WorkerHeartbeat` | 7 | 0 | 0 | não |
| `OperationNature` | 18 | 2 | 1 | sim |
| `CstCorrelation` | 8 | 1 | 1 | sim |
| `ReceivedInvoice` | 20 | 3 | 2 | sim |
| `FiscalContingency` | 8 | 1 | 1 | sim |
| `ProductImage` | 5 | 1 | 0 | não |
| `PosDevice` | 10 | 2 | 2 | sim |
| `StoreImage` | 6 | 1 | 0 | sim |
| `SaaSModule` | 19 | 0 | 1 | não |
| `ModuleHomologation` | 22 | 0 | 1 | não |
| `ModuleHomologationEvent` | 10 | 1 | 1 | não |
| `SaaSCampaign` | 19 | 0 | 1 | não |
| `SaaSCoupon` | 20 | 0 | 0 | não |
| `SaaSCouponRedemption` | 12 | 4 | 3 | sim |
| `SaaSInvoice` | 32 | 4 | 3 | sim |
| `SupportTicket` | 14 | 1 | 2 | sim |
| `SupportMessage` | 8 | 1 | 1 | não |
| `SaaSLead` | 25 | 0 | 3 | não |
| `MigrationSession` | 31 | 2 | 2 | sim |
| `MigrationFile` | 12 | 2 | 2 | sim |
| `MigrationBackup` | 19 | 2 | 1 | sim |
| `MigrationRecord` | 21 | 2 | 3 | sim |
| `MigrationEvent` | 10 | 2 | 1 | sim |
| `MigrationMappingTemplate` | 8 | 0 | 1 | não |
| `CostCenter` | 9 | 1 | 1 | sim |
| `WebhookLog` | 12 | 2 | 2 | sim |
| `BankAccount` | 13 | 1 | 1 | sim |
| `DdaBoleto` | 33 | 2 | 3 | sim |
| `PartnerSetup` | 27 | 1 | 2 | sim |
| `PartnerSyncRun` | 23 | 1 | 2 | sim |
| `BankConnection` | 14 | 1 | 2 | sim |
| `BankProviderConfig` | 14 | 1 | 2 | sim |
| `BankCredentialFile` | 26 | 1 | 2 | sim |
| `BankOperationAccount` | 13 | 2 | 2 | sim |
| `ProductPricing` | 16 | 2 | 1 | sim |
| `PriceHistory` | 10 | 2 | 1 | sim |
| `TefProviderConfig` | 24 | 1 | 1 | sim |
| `TefTransaction` | 34 | 2 | 3 | sim |
| `TefEvent` | 10 | 1 | 1 | sim |
| `AiUsageEvent` | 17 | 1 | 3 | sim |
| `AiConversation` | 9 | 1 | 1 | sim |
| `AiMessage` | 9 | 1 | 2 | sim |
| `TenantProfile` | 28 | 1 | 0 | sim |
| `TenantCommercialTerms` | 20 | 1 | 0 | sim |
| `ContractTemplate` | 13 | 0 | 0 | não |
| `Contract` | 27 | 2 | 4 | sim |
| `ContractVersion` | 14 | 1 | 1 | não |
| `ContractSignature` | 40 | 2 | 2 | não |
| `ContractEvent` | 12 | 1 | 2 | não |
| `PermissionDefinition` | 10 | 0 | 1 | não |
| `PermissionGroup` | 22 | 1 | 3 | sim |
| `PermissionGroupGrant` | 6 | 2 | 1 | não |
| `PermissionGroupUnit` | 4 | 2 | 1 | não |
| `UserPermissionOverride` | 12 | 3 | 3 | sim |
| `PermissionChangeLog` | 19 | 2 | 4 | sim |
| `WebhookEndpoint` | 14 | 0 | 1 | sim |
| `WebhookDelivery` | 16 | 1 | 3 | sim |
| `ApiCredential` | 17 | 0 | 1 | sim |
| `ApiRequestLog` | 11 | 1 | 2 | sim |
| `SitePage` | 18 | 0 | 1 | não |
| `SiteSetting` | 5 | 0 | 0 | não |
| `SiteMedia` | 11 | 0 | 1 | não |
| `PlanPublication` | 8 | 1 | 2 | não |
| `CommercialCheckout` | 42 | 1 | 3 | sim |
| `PaymentProviderConfig` | 16 | 0 | 1 | não |
| `PaymentProviderLog` | 12 | 1 | 1 | não |
| `GatewayCharge` | 19 | 1 | 2 | não |
| `GatewayWebhookEvent` | 9 | 0 | 2 | não |
| `CommercialProposal` | 30 | 2 | 1 | não |
| `SaaSLeadInteraction` | 9 | 1 | 1 | não |
| `SiteMarketingCampaign` | 18 | 0 | 1 | não |
| `SiteMarketingContent` | 16 | 1 | 1 | não |
| `MarketingIntegration` | 10 | 0 | 0 | não |
| `AiCoreConnection` | 23 | 0 | 2 | não |
| `AiCoreConnectionEvent` | 9 | 1 | 1 | não |
| `AiCoreServer` | 14 | 0 | 2 | não |
| `AiCoreAgent` | 25 | 2 | 3 | sim |
| `AiCoreAgentVersion` | 16 | 1 | 2 | não |
| `AiCoreAgentMemory` | 11 | 2 | 2 | sim |
| `AiCoreAgentRun` | 19 | 2 | 3 | sim |
| `AiCoreKnowledge` | 12 | 1 | 1 | sim |
| `AiCoreProvisioning` | 10 | 1 | 1 | sim |
| `QualityChecklist` | 13 | 1 | 1 | sim |
| `QualityRun` | 15 | 2 | 1 | sim |
| `QualityOccurrence` | 14 | 2 | 1 | sim |

### 5.4 Migrations (92 pastas na árvore)

91 migrations rastreadas no Git + 1 não rastreada (`20270102000000_evolution_quality`, que cria `QualityChecklist`, `QualityRun`, `QualityOccurrence`).

Lista, em ordem cronológica:

`20261117014958_init`, `20261117030633_production_printing_crm_purchasing`, `20261117031524_modifiers_and_combos`, `20261117032038_order_creator`, `20261117032716_providers_shifts_reversal`, `20261117041500_print_job_claim_owner`, `20261117042000_user_employee_link`, `20261117051000_usernames_forced_password_change`, `20261117060000_tenant_licenses_modules`, `20261117070000_saas_plans_provisioning`, `20261117071000_license_price_snapshot`, `20261117072000_master_mfa`, `20261117073000_password_recovery`, `20261117080000_operations_catalog_settings`, `20261117090000_whatsapp_bot`, `20261117090500_whatsapp_manager`, `20261117135749_fiscal_registries`, `20261117144807_product_image`, `20261117145725_product_flags`, `20261117150000_nfce_numbering`, `20261117154804_pos_devices`, `20261117155038_store_images`, `20261117155412_product_type_notes`, `20261117160000_windows_printers`, `20261117170000_product_free_price`, `20261117171000_product_description_visibility`, `20261117172000_fractional_product_quantities`, `20261117173000_product_pickup_ticket`, `20261117183500_product_stock_control`, `20261117192000_product_stock_tracking`, `20261117193000_product_packaging`, `20261117200000_order_promissory_receivable`, `20261117210000_fiscal_module`, `20261117220000_fiscal_certificates_cfop`, `20261118000000_commercial_management`, `20261118120000_support_leads_profit`, `20261118140000_delivery_central`, `20261118150000_grant_rm_modules_to_full_tenants`, `20261119000000_user_appearance`, `20261119120000_smart_migration`, `20261119180000_migration_finance_scope`, `20261119230000_pricing_costs`, `20261120120000_migration_backup`, `20261120180000_tef_core`, `20261120200000_super_ai`, `20261121100000_print_dedup`, `20261121110000_migration_unit`, `20261121120000_crm_loyalty`, `20261121130000_stock_intelligence`, `20261121140000_service_flow`, `20261121150000_automations`, `20261121160000_commission_rules`, `20261121170000_unit_prices`, `20261121180000_reconciliation_closings`, `20261121190000_kds_stages`, `20261122000000_module_network`, `20261122010000_whatsapp_db_auth_ai_config`, `20261122020000_worker_heartbeat`, `20261122030000_whatsapp_agent`, `20261122040000_whatsapp_pipeline_status`, `20261122050000_whatsapp_chat_queue_index`, `20261122060000_product_models`, `20261122070000_company_registry_contracts`, `20261122080000_payment_methods_digital_menu`, `20261122090000_access_control`, `20261220000000_marketplace_provider_config`, `20261220000001_webhook_log_backfill`, `20261220000002_ifood_sync_runs`, `20261221000000_module_homologations`, `20261222000000_rm_connect_dda`, `20261222010000_keeta_rename`, `20261222020000_partner_sync_runs`, `20261222030000_product_personalization_flags`, `20261222040000_modifier_pricing_customer_fiscal`, `20261222050000_multichannel_central_stock`, `20261222060000_bank_credentialing`, `20261229120000_bank_credential_files`, `20261229120000_fiscal_document_qr_receipt`, `20261229123000_bank_credential_files`, `20261229130000_tax_rule_is_fields`, `20261229140000_outbound_webhooks`, `20261229150000_partner_api_credentials`, `20261229160000_unit_franchise_fields`, `20261230110000_wa_comunicacao_360`, `20261230120000_marketing_intelligent`, `20261230130000_marketing_promotions`, `20261230140000_comunicacao_envio_controle`, `20261231120000_site_comercial_evolution`, `20261231132750_ai_core`, `20261231185000_site_seed_parity`, `20261231210000_courier_portal`, `20270102000000_evolution_quality`.

Pontos de atenção:
- Existem duas migrations com nome de pasta diferente para o mesmo prefixo `20261229120000` (`bank_credential_files` e `fiscal_document_qr_receipt`), o que é aceitável no Prisma (ordenação lexicográfica) mas exige cuidado operacional.
- A migration `20270102000000_evolution_quality` ainda não está rastreada no Git nem aplicada em produção por esta auditoria (nenhuma migration foi executada).
- Consistência schema × banco real (produção) não foi verificada nesta auditoria.

---

## 6. Serviços e bibliotecas de domínio (principais em `apps/api/src/lib/`)

`apps/api/src/lib/` contém 231 itens (arquivos e subpastas). Destaques por área:

| Área | Arquivos/Subpastas principais |
|---|---|
| Acesso e permissões | `access/` (catálogo por módulo), `agent-auth.ts`, `command-center.ts` |
| Autenticação/antiabuso | `attempt-limiter.ts`, `anti-fraud.ts`, `appearance.ts` |
| IA | `ai/` (`domains.ts`, `tools.ts`), `ai-core/` (provisionamento, conexões, memória), `ai-provider.ts`, `assistant/` |
| WhatsApp/Comunicação | `wa-comunicacao.ts`, `whatsapp*` (dentro de rotas/serviços), `marketing*` |
| Integrações/marketplaces | `inbound-orders.ts`, `ifood-poll.ts`, `marketplace-provider-config.ts`, `partner-sync` (em rotas), `rm-connect.ts`, `providers.ts`, `providers.config.ts` |
| Fiscal | `fiscal-config.ts`, `fiscal-service.ts`, `fiscal-focus.ts`, `fiscal-sefaz.ts`, `fiscal-certificate.ts`, `fiscal-cfop.ts`, `fiscal-numbering.ts`, `fiscal-uf.ts`, `icp-brasil-roots.ts` |
| Bancário | `bank-credentials.ts`, `bank-credential-files.ts`, `bank-statement.ts`, `dda.ts` |
| Entrega/tempo real | `courier-portal.ts`, `courier-live.ts`, `live-events.ts`, `delivery-errors.ts` |
| Qualidade/evolução | `evolution.ts`, `quality` (via rota `quality.ts`) |
| Comercial/SaaS | `commercial.ts`, `contracts/`, `homologation.ts`, `site-public.ts`, `site-defaults.ts` |
| Comandas/Financeiro | `calculations.ts`, `commissions.ts`, `crm.ts`, `bulk-adjust.ts`, `insights.ts`, `profit` (via rota) |
| Segurança de segredos | `api-credentials.ts`, `integration-secrets.test.ts`, `env.ts`, `env-check.ts` |

---

## 7. Testes existentes

| Pacote | Arquivos de teste | Observação |
|---|---:|---|
| `apps/api` | 187 (87 `*.integration.test.ts` + 100 unitários) | Suíte pensada para banco PostgreSQL local (variáveis `RUN_DB_TESTS=1`, `DATABASE_URL`, `JWT_SECRET`, `ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`) |
| `apps/web` | 37 | Testes de lógica/componentes (`*.test.mjs` / Vitest ou node test — ver scripts) |
| `apps/print-agent` | 1 | Teste do agente |
| `apps/admin` | 0 | Sem testes próprios (reaproveita telas do web) |
| `apps/site` | 0 | Sem testes próprios |

Resultados de execução e evidências ficam no anexo `MATRIZ-DE-HOMOLOGACAO.md`.

---

## 8. Infraestrutura, configuração e deploy (visão técnica)

- API/worker: `render.yaml` na raiz documenta o deploy no Render; documentação operacional em `docs/DEPLOY.md` e `docs/BACKUP.md`; scripts em `scripts/deploy-db.mjs`, `scripts/prisma-baseline.mjs`, `scripts/check-migrations.mjs`.
- Frontends: `apps/web`, `apps/admin`, `apps/site` são Next.js, publicados na Vercel; cada app tem `next.config.*`, `proxy.ts`/`middleware` e variáveis `API_INTERNAL_URL` (ou equivalente) para falar com a API.
- Banco: PostgreSQL no Supabase em produção; localmente `scripts/test-db.sh` sobe PostgreSQL em `127.0.0.1:5433` com banco temporário de teste.
- CI: `.github/workflows/` (presente no repositório; conteúdo não auditado linha a linha nesta rodada).
- Variáveis de ambiente esperadas (apenas nomes, sem valores): `DATABASE_URL`, `DIRECT_URL` (quando aplicável), `JWT_SECRET`, `ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `CORS_ORIGIN`, `RM_RESTAURANT_URL`, `RM_ADMIN_URL`, `API_INTERNAL_URL`, `HEALTH_TOKEN`/`X-Health-Token` (configurado por variável), `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATES`, `SMTP_*`, `IFOOD_*`, `KEETA_*`, `RAPPI_*`, `FOCUS_NFE_*`/credenciais fiscais, `AI_*`/provedor de IA, `VERCEL_TOKEN`/tokens de deploy apenas no ambiente de deploy.
- Nenhuma alteração de infraestrutura, migração ou produção foi feita nesta auditoria.

---

## 9. Contradições e lacunas técnicas identificadas

1. `docs/EVOLUTION-2027/MODULOS-E-INTEGRACOES.md` cita caminhos que não existem no repositório: `apps/web/app/link`, `apps/api/src/routes/sales.ts`, `apps/api/src/routes/banking.ts`.
2. Documento antigo informa 91 migrations; na árvore há 92 pastas (91 rastreadas + 1 não rastreada).
3. Criação de entrega por pedido da loja online (`apps/api/src/lib/store-order.ts`) e cancelamentos (`apps/api/src/lib/order-effects.ts`) não publicam eventos no hub SSE `live-events.ts` (verificado por busca textual no código).
4. Hub SSE em memória não é compartilhado entre múltiplos processos/instâncias da API (escala horizontal exige pub/sub externo; não existe no código).
5. Rotas e modelos de qualidade (`apps/api/src/routes/quality.ts`, `apps/api/src/lib/evolution.ts`, migration `20270102000000_evolution_quality`) estão apenas no working tree local, não rastreados.
6. A suíte completa da API em execução nesta auditoria apresentou falhas no bloco de permissões financeiras (ver `MATRIZ-DE-HOMOLOGACAO.md` para o resultado final do job).

---

## 10. Anexos relacionados

- `RELATORIO-GERAL-EVOLUTION-2027.md` — visão consolidada e respostas às perguntas da auditoria.
- `INVENTARIO-VISUAL.md` — telas, menus, permissões e componentes.
- `MAPA-DE-INTEGRACOES.md` — integrações e situação de homologação.
- `MATRIZ-DE-HOMOLOGACAO.md` — testes executados e evidências.
- `PENDENCIAS-E-PLANO-DE-CONCLUSAO.md` — priorização e plano.
- `reports/auditoria-evolution-2027.html` — versão navegável.

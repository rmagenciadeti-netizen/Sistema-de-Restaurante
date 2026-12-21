# RM Central de Integrações — Arquitetura Real

> Estado verificado no código em 20/12/2026. Este documento descreve o que EXISTE de fato, não o que é desejado.

## Princípios consolidados no código

1. **Nenhum provedor real vem ativado por padrão.** Adaptadores são registrados em `apps/api/src/providers.config.ts`; sem adaptador, as rotas respondem 501 (ex.: `POST /payments/charges`) e nada é simulado como real.
2. **Adaptadores independentes por fornecedor** atrás de interfaces centrais (`apps/api/src/lib/providers.ts` e `apps/api/src/lib/tef/adapter.ts`): `PaymentProvider`, `FiscalProvider`, `EmailProvider`, `MarketplaceProvider`, `TefAdapter`.
3. **Simulador TEF** (`apps/api/src/lib/tef/mock-adapter.ts`) só registra fora de produção (`TEF_ENABLE_SIMULATOR=true` + `NODE_ENV!==production`) e nunca pode ser homologado (`tef-adapter.ts:38`).
4. **Credenciais nunca em texto puro**: seladas com AES-256-GCM autenticado, com chave derivada por finalidade (purpose-bound) a partir de segredos de servidor.

## Fluxos existentes

### Marketplaces (entrada de pedidos)
- `POST /api/v1/inbound/:provider/orders` (`apps/api/src/routes/integrations.ts`): Bearer `rmint_...` (chave da tabela `Integration`, guardada como SHA-256), idempotente por `ExternalOrder.tenantId_source_externalId`, itens mapeados por `Product.code`, preço do nosso catálogo, taxa de entrega informada pelo parceiro, cria `DeliveryJob`. Log audível em `WebhookLog`.
- `POST /api/v1/inbound/:provider/webhook` (cancelamento externo via `x-rm-connect-token`, escopo RM Connect).
- Devolução de status: `applyStatusSideEffects` → `notifyMarketplaceStatus` (`order-effects.ts`) → adaptador registrado (`MarketplaceProvider.sendStatusUpdate`).

### Marketplaces (saída — credenciais por empresa, novo)
- Tabela `MarketplaceProviderConfig` (migração `20261220000000_marketplace_provider_config`, aditiva): credenciais por empresa/provedor seladas em `credentialsEnc`.
- Selagem: `apps/api/src/lib/secret-box.ts` — `sealProviderCredentials`/`openProviderCredentials`, AES-256-GCM, chave derivada de `INTEGRATION_ENCRYPTION_KEY` (fallback `MFA_ENCRYPTION_KEY`) + purpose `integration-credentials:<provider>` (uma credencial selada para um provedor não abre como outro).
- Rotas (papel MANAGEMENT, `apps/api/src/routes/integrations.ts`): `GET /integrations/marketplace/providers` (lista campos, chaves configuradas e obrigatórios faltantes — nunca valores), `PUT /integrations/marketplace/:provider/credentials` (mescla + selagem + auditoria `MARKETPLACE_CREDENTIALS_UPDATED`), `DELETE /integrations/marketplace/:provider/credentials`.
- Só aceita provedor com adaptador registrado (`SUPPORTED_MARKETPLACE_PROVIDERS`).

### iFood (adaptador real — `apps/api/src/lib/marketplace-ifood.ts`)
- Base oficial: `https://merchant-api.ifood.com.br` (developer.ifood.com.br).
- OAuth2: `POST /authentication/v1.0/oauth/token` (`grantType=client_credentials`, `clientId`, `clientSecret`), token em cache por empresa com margem de 60 s; 401 → renovação única + 1 reintentativa.
- Status do pedido → ações oficiais: `PREPARING` → `/confirm` + `/startPreparation`; `READY` → `/readyToPickup`; `DISPATCHED` → `/dispatch` com `{ "deliveredBy": "MERCHANT" }`; `CANCELLED` → `/cancellationReasons` + `/requestCancellation` (motivo da lista oficial; padrão 501 configurável); `COMPLETED` → nenhum endpoint de integrador (o iFood emite `CONCLUDED`).
- Sem credenciais cadastradas: **nada é enviado** (log "aguardando credenciais") — nunca fingir envio.
- Erros são registrados e **não bloqueiam** a venda (contrato da interface); 409/400 tratados como já processado (sem tempestade de retentativas).

### TEF (presencial) — `apps/api/src/lib/tef/`
- `TefProviderConfig` por empresa com credenciais seladas (`sealSecret` de `fiscal-config.ts`, chave `FISCAL_ENCRYPTION_KEY`), status da integração (`não configurada → aguardando credenciais → configurada → em testes → homologada → produção habilitada`), aprovação validada (NSU/autorização/valor) antes de criar `Payment`, recuperação idempotente por consulta, estorno só após confirmação do provedor. Nenhum provedor TEF real vem implementado (exige SDK/API/contrato).

### Pagamentos online — `apps/api/src/lib/providers.ts`
- `PaymentProvider` (`createCharge` + `parseWebhook` com validação de assinatura sobre corpo bruto). Sem adaptador, 501. Cielo E-commerce: ver PROGRESSO.

### Fiscal — `apps/api/src/lib/fiscal-*.ts`
- Focus NFe (registrado por padrão, token por empresa selado) e adaptador direto SEFAZ (certificado A1, mTLS).

## Banco de dados (pacote `packages/db`)
- Modelos de integração: `Integration` (chave de entrada), `ExternalOrder`, `WebhookLog`, `DeliveryJob`, `PosDevice`, `TefProviderConfig`, `TefTransaction`, `TefEvent`, `PaymentCharge` e o novo `MarketplaceProviderConfig`.

## Testes
- Testes sem banco (`apps/api/src/lib/*.test.ts`) rodam com `tsx --test`; testes de integração exigem `RUN_DB_TESTS=1` + PostgreSQL (CI em `.github/workflows/api-validation.yml`).

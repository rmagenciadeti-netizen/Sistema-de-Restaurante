# RM Central de Integrações — Progresso (verdadeiro)

> Última atualização: 20/12/2026 (2ª rodada de validação). Nada aqui é declarado sem evidência no repositório. "Homologado" NÃO ocorre nesta lista porque não há evidência de homologação junto a fornecedor.

## IMPLEMENTADO (código no repositório)

| Item | Arquivos | Observações |
| --- | --- | --- |
| Armazenamento cifrado de credenciais de marketplace | `packages/db/prisma/schema.prisma` (modelo `MarketplaceProviderConfig`), migração `20261220000000_marketplace_provider_config` (aditiva), `apps/api/src/lib/secret-box.ts`, `apps/api/src/lib/marketplace-provider-config.ts`, rotas em `apps/api/src/routes/integrations.ts` | AES-256-GCM autenticado; chave por finalidade (`INTEGRATION_ENCRYPTION_KEY`, fallback `MFA_ENCRYPTION_KEY`); API nunca devolve valores; auditoria `MARKETPLACE_CREDENTIALS_UPDATED/CLEARED` |
| Migração corretiva do `WebhookLog` | `packages/db/prisma/migrations/20261220000001_webhook_log_backfill/migration.sql` | **Defeito pré-existente descoberto na validação**: o modelo existia no schema sem migração alguma (o `db push` do deploy mascarava; bancos migrados só via `migrate deploy` não tinham a tabela). Backfill aditivo, sem alterar tabelas existentes |
| Adaptador iFood real (status, cancelamento **e catálogo**) | `apps/api/src/lib/marketplace-ifood.ts`, registro em `providers.config.ts` | Substitui o adaptador anterior que só fazia `console.log`. Endpoints exclusivamente da documentação oficial: OAuth2, confirm, startPreparation, readyToPickup, dispatch, cancellationReasons, requestCancellation **e Catalog v2.0** (PATCH em `/catalog/v2.0/merchants/{merchantId}/products/price` e `/products/status` por `externalCode`) |
| Adaptador Cielo E-commerce (PIX, provedor oficial "Cielo2") | `apps/api/src/lib/providers-cielo.ts`, `providers.config.ts` (registro condicional a `CIELO_MERCHANT_ID/KEY`), `.env.example` | API 3.0 oficial: criação em `/1/sales` (sandbox/produção), `Payment.Provider: "Cielo2"`, `Amount` em centavos, `QrCode.Expiration`. Cartão recusado explicitamente (exige tokenização/homologação). **Webhooks nunca confiáveis** (sem assinatura verificável) |
| Consulta autenticada de cobrança (`PaymentProvider.query?` + rota sync) | `apps/api/src/lib/providers.ts`, `apps/api/src/routes/payments.ts` (`POST /payments/charges/:id/sync`) | Consulta na Cielo usa o **host oficial de consultas** (`apiquery…`), distinto do de vendas. Status oficial 2 = pago; 12 = pendente (mesmo após expiração do QR); valor desconhecido nunca vira dinheiro. Regras de dinheiro idênticas ao webhook (idempotente, excesso sinalizado) |
| Catálogo de permissões para as rotas novas | `apps/api/src/lib/access/catalog/admin.ts` (`integrations.api`), `apps/api/src/lib/access/catalog/operation.ts` (`payments.online`) | **Defeito próprio descoberto pelo teste de compatibilidade**: rotas novas nasciam bloqueadas (`ROUTE_NOT_AUTHORIZED` para MANAGER). Corrigido seguindo a matriz legada (MGMT para credenciais de marketplace; CASHIERS para sync de cobrança) |

## TESTADO (execuções reais nesta sessão; banco = PostgreSQL efêmero local, nenhum dado real tocado)

| Validação | Resultado real | Data |
| --- | --- | --- |
| Testes unitários (3 arquivos: secret-box, iFood adapter 12, Cielo adapter 6) | ✔ **19/19** (`TESTS_EXIT=0`; 3 ajustes no próprio teste durante o desenvolvimento: 2 asserções e 1 autorreferência de tipo) | 20/12/2026 |
| Verificação de tipos (`tsc --noEmit`, escopo: arquivos alterados + grafo completo) | ✔ **`TSC_EXIT=0`** com log limpo (`apps/api/tsconfig.check.json`) | 20/12/2026 |
| `prisma migrate deploy` (cadeia completa, **67 migrações**) em PostgreSQL real (efêmero, UTF8) | ✔ aplicadas todas, incluindo `20261220000000` e o backfill `20261220000001` | 20/12/2026 |
| Drift schema↔migrações (`prisma migrate diff --exit-code`) | ✔ **`DRIFT_EXIT=0`** após o backfill (antes do backfill: drift real do `WebhookLog`) | 20/12/2026 |
| Integração: `access-enforcement` (compatibilidade de permissões, multiempresa) | ✔ **12/12** | 20/12/2026 |
| Integração: `marketplace-credentials` (listagem sem vazamento, permissões, selagem em repouso, merge, isolamento entre empresas, auditoria sem valores, limpeza) | ✔ **6/6** | 20/12/2026 |
| Integração: `payments-sync` (PIX Cielo: pendente→pago exatamente 1 pagamento, idempotência, EXPIRED sem dinheiro, isolamento, 501 sem consulta) | ✔ **4/4** | 20/12/2026 |
| Integração: `tef` (regressão completa do TEF com credenciais seladas e multiempresa) | ✔ **8/8** | 20/12/2026 |

Notas de método: a validação de banco usou um **PostgreSQL efêmero embutido** (`embedded-postgres` com `--no-save`, cluster descartável, `initdb --encoding=UTF8` — o padrão do Windows é WIN1252 e quebraria migrações com emoji). Nenhum dado de produção/homologação foi tocado: **não havia string de conexão de homologação nesta máquina**. A suíte canônica de CI (`.github/workflows/api-validation.yml`) roda o mesmo conjunto em Linux.

## PENDENTE (próximos passos técnicos, sem dependência externa)

- Tela (frontend) para credenciais de marketplace e para cobranças PIX Cielo (as APIs existem).
- Worker/queue para retentativas controladas de notificação de marketplace.
- Polling de eventos iFood (`GET /order/v1.0/orders:polling` + acknowledgment) e webhook de entrada oficial do iFood (a entrada atual usa `POST /inbound/ifood/orders` com a chave `rmint_`).
- Cartão de crédito/débito na Cielo (exige tokenização/cartão salvos e homologação; o PIX/Cielo2 está pronto).
- Testes de integração para o caminho do webhook de pagamentos existente (não alterado nesta sessão).

## NÃO INICIADO (escopo da ORDEM MESTRE)

Open Finance/Diretório, TEF presencial por adquirente (SiTef/PayGo/Stone/Cielo LIO), logística (Primavera/Help Entregas), Central de Homologações. Motivo: credenciamento/contrato (ver BLOQUEIOS-EXTERNOS.md).

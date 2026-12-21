# RM Central de Integrações — Progresso (verdadeiro)

> Última atualização: 20/12/2026. Nada aqui é declarado sem evidência no repositório. "Homologado" NÃO ocorre nesta lista porque não há evidência de homologação junto a fornecedor.

## IMPLEMENTADO (código no repositório)

| Item | Arquivos | Observações |
| --- | --- | --- |
| Armazenamento cifrado de credenciais de marketplace | `packages/db/prisma/schema.prisma` (modelo `MarketplaceProviderConfig`), migração `20261220000000_marketplace_provider_config` (aditiva), `apps/api/src/lib/secret-box.ts`, `apps/api/src/lib/marketplace-provider-config.ts`, rotas em `apps/api/src/routes/integrations.ts` | AES-256-GCM autenticado; chave por finalidade (`INTEGRATION_ENCRYPTION_KEY`, fallback `MFA_ENCRYPTION_KEY`); API nunca devolve valores; auditoria em `AuditLog` |
| Adaptador iFood real (status de pedidos e cancelamento) | `apps/api/src/lib/marketplace-ifood.ts`, registro em `providers.config.ts` | Substitui o adaptador anterior que só fazia `console.log` (integração fictícia). Endpoints exclusivamente os da documentação oficial (developer.ifood.com.br): token OAuth2, confirm, startPreparation, readyToPickup, dispatch, cancellationReasons, requestCancellation |
| Catálogo de credenciais por provedor (só adaptadores reais) | `MARKETPLACE_PROVIDER_FIELDS`/`SUPPORTED_MARKETPLACE_PROVIDERS` | Provedor sem adaptador implementado recusa credenciais (evita credencial "de enfeite") |

## TESTADO (testes automatizados executados neste ambiente, sem banco)

| Teste | Resultado real | Data |
| --- | --- | --- |
| `apps/api/src/lib/integration-secrets.test.ts` (1 teste: selagem AES-256-GCM, violação de integridade, vínculo por provedor) | ✔ pass — execução final com `TESTS_EXIT=0` gravado no log | 20/12/2026 |
| `apps/api/src/lib/marketplace-ifood.test.ts` (9 testes: cache de token, mapeamento de status, refresh 401 único, sem credenciais = nenhuma chamada, credencial incompleta, cancelamento com lista oficial, lista vazia cancela nada, falha registrada sem bloquear venda, 409 idempotente) | ✔ 10/10 no total com o arquivo acima (`tests 10, pass 10, fail 0`, `TESTS_EXIT=0` no log) — 1 ajuste de asserção do próprio teste foi necessário durante o desenvolvimento | 20/12/2026 |
| `prisma generate` com o novo modelo `MarketplaceProviderConfig` | ✔ (Prisma 5.22.0) | 20/12/2026 |
| Verificação de tipos (`tsc --noEmit`) dos arquivos alterados + grafo completo de dependências (inclui `routes/integrations.ts`, `providers.config.ts`) | ✔ `TSC_EXIT=0` gravado no log (`tsconfig.check.json` temporário; 1 erro real de tipagem foi encontrado e corrigido durante o processo) | 20/12/2026 |

Testes de integração com banco (`RUN_DB_TESTS=1`) para o novo modelo/rotas **ainda não executados** — exigem PostgreSQL/Neon; pendentes para a próxima sessão. A suíte completa da API (`npm run test`) também não foi executada neste ambiente (o script usa `find`, indisponível no PowerShell; no CI roda em Linux).

## PENDENTE (próximos passos técnicos, sem dependência externa)

- Tela (frontend) para cadastro de credenciais de marketplace em Integrações (a API já existe; o painel TEF tem padrão equivalente a seguir).
- Worker/queue para retentativas controladas de notificação de marketplace (hoje: log de erro; sem fila persistente).
- Sincronização de catálogo para o iFood (módulo Catalog — requer estudo da doc oficial do módulo e homologação própria).
- Polling de eventos iFood (`GET /order/v1.0/orders:polling` + acknowledgment) e webhook de entrada oficial do iFood (hoje a entrada usa a API genérica `POST /inbound/ifood/orders` com a chave `rmint_`).
- Adaptador Cielo E-commerce (`PaymentProvider`): especificação oficial já verificada e registrada em HOMOLOGACOES.md (POST `/1/sales` sandbox/produção, `Payment.Type` "Pix" para QR Code, resposta com `PaymentId`/`QrCodeString`/`QrcodeBase64Image`, `Amount` em centavos, credenciais `MerchantId`/`MerchantKey`). Atenção oficial: novas integrações Pix desde 01/09/2025 usam o provedor `Cielo2` (verificar doc `docs/pix-cielo` antes de implementar). Webhooks da Cielo não trazem assinatura verificável — qualquer confirmação de pagamento precisa ser feita por consulta autenticada à API (nunca confiar no corpo da notificação).

## NÃO INICIADO (escopo da ORDEM MESTRE)

Conexão bancária/Open Finance (Diretório Open Finance, APIs de pagamento iniciado), TEF real por adquirente (SiTef/PayGo/Stone/Cielo LIO...), logística (Primavera/Help Entregas), Central de Homologações (telas e fluxos). Motivo: cada um exige credenciamento/contrato (ver BLOQUEIOS-EXTERNOS.md).

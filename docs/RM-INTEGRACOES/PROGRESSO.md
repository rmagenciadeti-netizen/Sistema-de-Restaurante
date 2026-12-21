# RM Central de Integrações — Progresso (verdadeiro)

> Última atualização: 21/12/2026 (rodada 8 — correção QITA → KEETA, requisitos de solicitação por parceiro, suíte "Testar integração" e alertas de parceiro no RM Central de Comando). Nada aqui é declarado sem evidência no repositório. "Homologado" NÃO ocorre nesta lista porque não há evidência de homologação junto a fornecedor.

## RODADA 8 — CORREÇÃO QITA → KEETA + SUÍTE DE TESTES + ALERTAS (21/12/2026)

| Item | Arquivos | Observações |
| --- | --- | --- |
| **KEETA no lugar de QITA, com fonte oficial** | `apps/api/src/lib/marketplace-provider-config.ts`, `apps/web/lib/marketplace-credentials.ts`, `partner-setup.test.ts` | KEETA entrou como **marketplace/canal de pedido** (era cadastrada errada como hub "QITA") com a documentação oficial verificada: `api-docs.mykeeta.com/apis/opendelivery` (OpenAPI v1.0.7, servidor `https://open.mykeeta.com/api/open/opendelivery`), portal `developers.mykeeta.com`, fluxo de credenciamento (signup → NDA → materiais → SIT → marca → UAT) e aderência Open Delivery concluída (10/11/2025). Campos de credencial próprios da KEETA (clientId/clientSecret/merchantId/webhook secret — modelo de autorização do merchant, nunca cópia do iFood) |
| **Migração preservando cadastros** | `packages/db/prisma/migrations/20261222010000_keeta_rename/migration.sql` | Renomeia linhas `qita` → `keeta` em `MarketplaceProviderConfig` e `PartnerSetup` (nada é excluído; em conflito real a linha `keeta` deliberada vence e a duplicata é removida sem merge cego de segredos lacrados por provedor). **Não executada contra PostgreSQL nesta sessão** (ver BLOQUEIOS-EXTERNOS §0c) — aplicar com `npm run db:deploy` |
| **Solicitar integração ao parceiro** | catálogo (`requestChannel`), `apps/web/components/integrations/rm-connect-partners.tsx` | Cada parceiro ganhou o canal oficial de solicitação verificado nesta rodada (portal do desenvolvedor quando acessível: iFood, 99Food, Rappi, Delivery Much, KEETA) + requisitos reais listados + link da documentação; quando não existe portal público, o painel diz isso e orienta o registro do protocolo |
| **"Testar integração" estruturado** | `POST /rm-connect/:provider/test-suite` (`routes/rm-connect.ts`), painel do parceiro | Suíte em etapas honestas: estabelecimento → credenciais → formato → canal de entrada → conexão (mesmo código do teste manual; iFood executa ciclo real) → webhook da ponte → logística (só quando o parceiro declara e a API existe — hoje nenhuma, então o passo responde "depende do fornecedor"). Evidência gravada em `PartnerSetup.operations.testSuite` + auditoria `PARTNER_TEST_SUITE_RAN`; o painel exibe o checklist ✓/✖/— com a data. Rota catalogada em `integrations.api:configure` (MGMT) |
| **Alertas de parceiro no RM Central de Comando** | `lib/command-center.ts`, `routes/command-center.ts`, `command-center.test.ts` | Três alertas derivados de dados reais (só para fluxos que a empresa já iniciou): teste de conexão reprovado (HIGH), credenciais faltantes (MEDIUM), homologação aguardando o parceiro (LOW) — todos com deep-link `/integrations?tab=marketplaces&partner=<slug>` que abre o painel do parceiro; testes unitários cobrindo título, severidade e href |
| **Deep-link do parceiro** | `rm-connect-partners.tsx` | O catálogo abre automaticamente o painel do parceiro indicado em `?partner=` (usado pelos alertas) |
| **Logo oficial do Aiqfome** | `apps/web/public/brands/aiqfome.svg`, `PROVIDER_BRAND_IDENTITY` | Símbolo oficial (Simple Icons) instalado e cor oficial `#7A1FA2` confirmada pelo arquivo de marca — a cor estimada da rodada 6 (#0EA5A0) foi corrigida; KEETA e os demais sem asset oficial acessível permanecem com wordmark honesto e pendência registrada |
| **Nota do 99Food corrigida** | `apps/web/app/integrations/page.tsx`, catálogo | A nota "marketplace descontinuado" foi substituída pelo fato verificado: plataforma aberta oficial (DiDi Food) e aderência ao Open Delivery concluída |

## RODADA 7 — RM CONEXÃO BANCÁRIA (21/12/2026)

| Item | Arquivos | Observações |
| --- | --- | --- |
| **Backend bancário real (rodada 7)** | `apps/api/src/routes/financial.ts` | CRUD de contas bancárias (`POST/PATCH/DELETE /financial/bank-accounts[/:id]`) com AuditLog, 409 por nome duplicado dentro do tenant e DELETE bloqueado quando há lançamentos vinculados; **saldos reais** (`GET /financial/bank-accounts/balances`) = saldo inicial + receitas PAID − despesas PAID + contagem de não conciliados, agregado no servidor via `groupBy` (nada projetado); **filtro `bankAccountId`** no `GET /financial/entries` com `bankAccount` incluído; acesso apenas aos papéis financeiros (roteador FINANCE_ROLES) e função `banking.connections` catalogada com as rotas novas (`apps/api/src/lib/access/catalog/finance.ts`) |
| **Frontend bancário próprio (rodada 7)** | `apps/web/app/banking/page.tsx`, `apps/web/lib/banking.ts` (+ `banking.test.mjs`), `apps/web/lib/menu-catalog.ts` | Identidade própria dark + dourado (referência do proprietário): header 🏛️, badge "Sistema online", grid com as **14 instituições** (Sicredi, Sicoob, Banco do Brasil, Caixa, Itaú, Bradesco, Santander, Inter, Nubank, C6, BTG Pactual, Mercado Pago, PagBank, PicPay — `BANK_INSTITUTIONS` com símbolo oficial quando acessível e wordmark tipográfico honesto quando não), extrato real por conta (consulta `bankAccountId`), totais consolidados, card de conciliação que **reaproveita** a importação OFX/CSV existente (`/bank-reconciliation`), status das conexões honesto e formulário real de cadastro. Estados possíveis apenas: **"Disponível para configurar"** / **"Cadastrada (contábil)"** — "Conectado/Sincronizando/Falha" não existem até o credenciamento Open Finance real. Item novo no menu do grupo Gerenciamento financeiro |
| **Teste de integração das rotas novas** | `apps/api/src/routes/bank-accounts.integration.test.ts` | Contrato completo: CRUD com auditoria, saldos reais por conta, filtro de movimentações, isolamento entre empresas, 409/404 e bloqueio de exclusão, caixa 403 — dados fictícios, nenhum movimento real |
| **Capturas reais da tela renderizada** | `captura-banking.png`, `captura-integracoes.png` (raiz, efêmeras) | Login real no ambiente dev (operador seed, banco efêmero) + Playwright/Edge headless em `localhost:3000` — as duas telas renderizadas com dados reais (saldo R$ 0,00 enquanto não há movimentação: **nada inventado**) |

## IMPLEMENTADO (código no repositório)

| Item | Arquivos | Observações |
| --- | --- | --- |
| **Worker de sincronização iFood (rodada 4)** | `apps/api/src/lib/ifood-poll.ts` (ciclo compartilhado), `worker-health.ts` (tarefa `ifood`), `worker-runtime.ts` + `worker.ts` (agendamento, modo dedicado e embutido), migração `20261220000002_ifood_sync_runs` (modelo `IfoodSyncRun`), `.env.example` | Execução agendada a cada `IFOOD_POLL_INTERVAL_MS` (padrão 60s); **lease por empresa+loja** (`running` + `runningUntil`, claim atômico — uma única execução ativa, mesmo com a rota manual em paralelo); **backoff exponencial** por falhas (`IFOOD_POLL_BACKOFF_BASE_MS`/`_MAX_MS`, respeitado antes de contatar o provedor); histórico e contadores por empresa+loja (`IfoodSyncRun`); isolamento multiempresa (cada empresa resolve produtos no próprio escopo); **nada é chamado sem credenciais válidas + merchantId** (elegibilidade exige os três: credenciais completas, integração de entrada ativa e merchantId) |
| Polling manual (gestão) delegando ao mesmo ciclo | `POST /integrations/marketplace/ifood/poll` + histórico `GET /integrations/marketplace/ifood/runs` | Rota e worker executam **exatamente o mesmo código** (`runIfoodPollCycle`); concorrência devolve 409 ("Já existe uma execução ativa desta empresa e loja") |
| Frontend — iFood (rodada 4) | `apps/web/components/integrations/ifood-partner.tsx` | Painel do parceiro: status da última execução por unidade (contadores do ciclo), totais (ciclos/pedidos criados), backoff ativo, erros e botão "Consultar eventos agora" (mesmo código do worker) |
| Frontend da Central (rodada 3) | `apps/web/components/integrations/marketplace-credentials.tsx`, `charges-panel.tsx`, libs + testes | Painel de credenciais (seladas, nunca exibidas) e monitor de cobranças (código PIX, consulta sem reenvio) |
| Armazenamento cifrado de credenciais | (rodada 1) `MarketplaceProviderConfig`, `secret-box.ts`, rotas | AES-256-GCM por finalidade; API nunca devolve valores; auditoria |
| Migração corretiva do `WebhookLog` | `20261220000001_webhook_log_backfill` | Defeito pré-existente (schema sem migração) descoberto e corrigido |
| Adaptador iFood real (status, cancelamento, catálogo, polling) | `marketplace-ifood.ts` | Endpoints exclusivamente oficiais; sem credenciais nada é enviado |
| Criação de pedidos inbound compartilhada | `lib/inbound-orders.ts` | Usada pela rota HTTP e pelo worker; corpo bruto preservado; idempotente |
| Adaptador Cielo E-commerce (PIX "Cielo2") + consulta autenticada | `providers-cielo.ts`, `payments.ts` (`/charges/:id/sync`) | Webhooks nunca confiáveis; cartão recusado até spec oficial |
| Catálogo de permissões das rotas novas | `catalog/admin.ts`, `catalog/operation.ts` | MGMT para credenciais/polling/histórico; CASHIERS para sync de cobrança |

## TESTADO (execuções reais nesta sessão; banco = PostgreSQL efêmero local, nenhum dado real tocado)

| Validação | Resultado real | Data |
| --- | --- | --- |
| **Rodada 6 — bateria completa de integrações em UM único processo (mesma composição do CI: `node --import tsx --test` com `RUN_DB_TESTS=1`)** | ✔ **74/74** — `tests 74, pass 74, fail 0, cancelled 0, skipped 0` (`EXIT=0`), duração 24s | **21/12/2026** |
| Worker iFood — **os 7 cenários completos, todos executados** | ✔ **7/7**: (1) sem credenciais nada é chamado e nada é registrado; (2) ciclo real cria o pedido exatamente uma vez e confirma (ack) só os processados; (3) segunda passada no mesmo evento é idempotente (duplicado, sem segundo pedido); (4) o lease admite exatamente 1 execução ativa por empresa+loja; (5) falha total registra histórico, incrementa a sequência e agenda o backoff exponencial (o skip por backoff não reagenda; a recuperação no teste simula a passagem do tempo, como no cenário de lease); (6) isolamento: o poll da empresa B nunca toca dados da A, mesmo com mesmo código externo; (7) alvo do agendamento = exatamente quem tem credenciais completas + merchantId + integração de entrada ativa | **21/12/2026** |
| Integração HTTP: `access-enforcement` (compatibilidade legada 1500+ requisições, deny-by-default, exceções, sessões vivas, unidades, restaurantes, hierarquia) | ✔ **11/11** — **bug real encontrado e corrigido**: a rota nova `GET /integrations/marketplace/ifood/runs` estava fora do catálogo de acessos (deny-by-default barrava o Gerente); catalogada em `integrations.api:query` (MGMT) | 21/12/2026 |
| Integração HTTP: `inbound` (rota de entrada completa, idempotência, produtos desconhecidos, chave inválida/provedor errado) | ✔ **2/2** — **bug real encontrado e corrigido**: a rota chamava `mapIfoodOrderPayload`/`createInboundMarketplaceOrder` sem importá-los (`ReferenceError` em runtime → 500 no `POST /inbound/:source/orders`); imports corrigidos + estrutura do teste reparada (subtestes irmãos) | 21/12/2026 |
| Integração HTTP: `marketplace-credentials` | ✔ **6/6** | 21/12/2026 |
| Integração HTTP: `payments-sync` (PIX Cielo: confirmação de dinheiro só por consulta autenticada, exatamente uma vez) | ✔ **4/4** | 21/12/2026 |
| Integração HTTP: `tef` + `tef-operations` (aprovação validada, timeout com recuperação única, estorno, conciliação, isolamento) | ✔ **13/13** | 21/12/2026 |
| Unitários das integrações (iFood 12, Cielo 6, secret-box 1) | ✔ **19/19** | 21/12/2026 |
| **Build completo da API (`tsc`, mesmo comando do CI)** | ✔ **0 erros** — **6 erros de tipo latentes corrigidos**: fixtures de `MonitorConfig` sem `ifoodEveryMs/ifoodEnabled` (rodada 4), opções `WorkerRuntimeOptions` incompletas no teste do runtime, `storedCredentials` tipado como `Record<string, string>` no poller, resquícios órfãos no teste HTTP do inbound. O `tsconfig.check.json` (escopo parcial) não cobria esses arquivos — o build completo agora é a verificação padrão | 21/12/2026 |
| Web: testes dos helpers (marketplace-credentials 7, charges-display 4) | ✔ **11/11** | 21/12/2026 |
| Web: `eslint .` | ✔ sem erros/warnings | 21/12/2026 |
| Web: `tsc --noEmit` | ✔ **0 erros** | 21/12/2026 |
| `prisma migrate deploy` (cadeia completa, **68 migrações**) em PostgreSQL real (efêmero, UTF8) | ✔ todas aplicadas | 21/12/2026 |

Notas de método (rodada 6): a bateria rodou contra um **PostgreSQL efêmero embutido** (`embedded-postgres`, `initdb --encoding=UTF8`, cluster descartável destruído ao final — nenhum dado real tocado; não havia string de conexão de homologação nesta máquina). O terminal do Windows desta sessão ceifava processos longos; as execuções foram feitas desanexadas com polling de exit-code — **nenhum teste cancelado foi contado como aprovado** (o resumo mostra `cancelled 0` e `skipped 0`). A suíte canônica continua sendo a do CI (`.github/workflows/api-validation.yml`), que roda a mesma bateria em Linux a cada push.

## LOGOS OFICIAIS (rodada 6)

`apps/web/public/brands/` + componente `BrandMark` + mapa `PROVIDER_BRAND_IDENTITY` — detalhes e fontes em `INVENTARIO.md § Identidade visual`. Em resumo: **iFood, Mercado Pago, SumUp, PagSeguro, Nubank, PicPay** com SVG oficial (Simple Icons, cor oficial do brand file); **Rappi, Delivery Much, 99Food, Getnet, Stone** com wordmark tipográfico + cor de marca como acento (asset oficial inacessível: 403/429/SPA); **Cielo, Rede, PagBank, InfinitePay** wordmark neutro (cor não confirmada — nada inventado). Parceiros sem API confirmada aparecem como **"A validar"** — nunca "Conectado"; o status real vem sempre da API. Botões todos funcionais (âncoras para seções reais da própria tela; cards PIX/POS/TEF trocam as abas).

## PENDENTE (próximos passos técnicos, sem dependência externa)

- **Suíte do poller 7/7 concluída (rodada 6)** — os 7 cenários executam íntegros com o timeout do pai em 300s; a revalidação canônica continua no CI a cada push.
- Logos oficiais pendentes de substituição por press kit (quando acessível): Rappi, Delivery Much, 99, Stone, Cielo, Rede, Getnet, PagBank, InfinitePay (hoje: wordmark tipográfico honesto — ver INVENTARIO § Identidade visual).
- **Webhook oficial do iFood: bloqueado por falta de documentação oficial acessível** (portal retornou 403 nas páginas de webhook durante a sessão — regra: sem spec oficial, nada é implementado). O polling agendado é o mecanismo ativo.
- Cartão de crédito/débito na Cielo: **bloqueado na verificação da documentação oficial** (página de tokenização inacessível/404 no portal). O adaptador recusa cartão explicitamente.
- Testes de integração para o caminho do webhook de pagamentos existente (não alterado nesta sessão).

## BANCOS DE DADOS — apuração Neon × Supabase (somente leitura, item 1 da ordem)

| Evidência | Fonte no repositório | Conclusão |
| --- | --- | --- |
| "Publicação: GitHub → Vercel + Render + **Neon (PostgreSQL)**" e "Neon (banco de produção, separado do desenvolvimento)" | `docs/DEPLOY.md` (título e seção 1) | A documentação oficial de deploy define **Neon** como banco de produção |
| Configuração REAL aplicada em produção (02/12/2026): build com `prisma db push --schema=packages/db/prisma/schema.prisma` (Neon) | `docs/DEPLOY.md` seção "Serviço rm-restaurant-api em produção" | A API de produção roda na Render com banco Neon (o `DATABASE_URL` em si vive nas variáveis da Render — confirmação definitiva requer olhar o painel da Render, leitura-only, ação do proprietário) |
| Backup: "Use a conexão DIRETA do Neon (sem -pooler)" | `.github/workflows/db-backup.yml` | O fluxo de backup opera sobre Neon |
| CI: migrações e testes com `DATABASE_URL` (Neon) | `.github/workflows/api-validation.yml` | CI usa Neon |
| Supabase | **Única ocorrência: código órfão removido** (`src/IntegrationsService.js` usava `supabaseClient`; nunca foi usado pelo projeto real) | **Não há Supabase configurado em lugar nenhum do projeto real.** A divergência era artefato do código morto |

**Conclusão:** produção = **Neon** (Render + Vercel), homologação = **a definir**: recomenda-se um **branch/projeto separado no Neon** + serviço de staging na Render (o Vercel Preview já aponta para uma "API de staging" via `API_INTERNAL_URL`). Nenhuma configuração foi alterada. Ação externa (proprietário, somente leitura no painel): confirmar o `DATABASE_URL` da Render e criar o banco de homologação.

## NÃO INICIADO (escopo da ORDEM MESTRE)

Open Finance/Diretório, TEF presencial por adquirente (SiTef/PayGo/Stone/Cielo LIO), logística (Primavera/Help Entregas), Central de Homologações. Motivo: credenciamento/contrato (ver BLOQUEIOS-EXTERNOS.md).

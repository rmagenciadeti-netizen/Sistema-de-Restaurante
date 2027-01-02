# RM Restaurant Evolution 2027 — Relatório geral da auditoria

Data: 02/01/2027. Idioma: português do Brasil. Natureza: inventário e documentação; não é uma declaração de conclusão do produto.

## Como usar este relatório

Abra `reports/auditoria-evolution-2027.html` para navegar pelo conjunto completo, pesquisar conteúdo e imprimir. Os documentos associados ficam nesta pasta:

- [Inventário visual](INVENTARIO-VISUAL.md): telas, menus, ações, componentes, chamadas de API e condições de acesso.
- [Inventário técnico](INVENTARIO-TECNICO.md): todas as rotas, serviços, modelos, campos, relações, índices, enums, migrations e infraestrutura.
- [Mapa de integrações](MAPA-DE-INTEGRACOES.md): adaptadores, configuração, dependências e homologação.
- [Matriz de homologação](MATRIZ-DE-HOMOLOGACAO.md): execuções desta auditoria, evidências históricas e limites de verificação.
- [Pendências e plano de conclusão](PENDENCIAS-E-PLANO-DE-CONCLUSAO.md): prioridades, impactos e critérios de aceite.

## Critérios e limites

**Código encontrado** significa que um arquivo ou fluxo existe; não significa que esteja operando em produção. **Conectado estaticamente** significa que foram identificadas chamadas de API, acesso ao Prisma ou delegação a componentes/serviços. **Testado localmente** exige resultado de execução. **Homologado externamente** exige evidência do parceiro e do ambiente publicado. Esta auditoria não leu dados de clientes nem credenciais, não alterou funcionalidades, não executou commit, push, reset ou migração remota.

As tabelas geradas a partir do código apresentam referências estáticas. Elas não provam que toda ação funciona, que a permissão é concedida ao usuário atual ou que todo caminho dinâmico foi executado. Expressões calculadas, componentes importados e decisões em tempo de execução são indicados como limites de análise. Não foi realizada navegação autenticada por todas as telas nem homologação com dispositivos reais.

O banco local de testes não é o Supabase de produção. Aplicar migrations em um banco temporário comprova a cadeia local de migrations, não a igualdade entre o schema local e o banco remoto. Não foi consultado conteúdo real de clientes para obter essa igualdade.

## Estrutura real do produto

| Aplicação | Finalidade | Entrada | Como é usada |
|---|---|---|---|
| Restaurante | Operação, PDV, pedidos, estoque, financeiro, comunicação, IA e entrega | `apps/web/app` | Login e seleção de unidade; menus filtrados por acesso |
| Administração SaaS | Empresas, planos, licenças, contratos, suporte e serviços da plataforma | `apps/admin/app` | Aplicação independente; várias páginas reaproveitam o código do web |
| Site comercial | Páginas públicas, planos, proposta e contratação | `apps/site/src/app` | Visitante acessa sem entrar no restaurante |
| API | Regras de negócio, banco, integrações, autenticação e eventos | `apps/api/src/index.ts` | Prefixo `/api/v1`; consumidor web, admin, site, agente e parceiros |
| Worker | Filas, mensagens, automações e monitoramento | `apps/api/src/worker.ts` | Processo separado, não uma tela |
| Agente de impressão | Comunicação com impressoras e processamento de trabalhos | `apps/print-agent/src/agent.js` | Instalação local e token de agente |
| Banco | Prisma e migrations PostgreSQL | `packages/db/prisma/schema.prisma` | Usado pela API/worker; Supabase é o ambiente documentado para produção |
| Compartilhado | Tipos e utilidades entre aplicações | `packages/shared/src/index.ts` | Biblioteca; não possui interface própria |

## O que existe e onde usar

### Operação diária

- **PDV**: `/pdv`, em `apps/web/app/pdv/page.tsx`. Integra catálogo, caixa, pagamentos, balança, impressão e fiscal. Não confundir o PDV com um adaptador TEF homologado: o adaptador comercial TEF depende de fornecedor externo.
- **Pedidos**: `/orders`, em `apps/web/app/orders/page.tsx`, com API `apps/api/src/routes/orders.ts`. Ações e estados dependem de usuário, unidade e situação do pedido.
- **Mesas, comandas e reservas**: `/tables`, `/comandas`, `/reservations`. Arquivos correspondentes em `apps/web/app`; rotas `tables.ts` e `reservations.ts`. Algumas telas são fachadas de componentes compartilhados: consultar o inventário visual para os arquivos efetivos.
- **Cozinha/KDS**: `/kds`, em `apps/web/app/kds/page.tsx`, utiliza `apps/api/src/routes/production.ts`. Produção e impressão têm também `/production`, `apps/api/src/routes/printing.ts` e agente local.
- **Produtos e suprimentos**: `/products`, `/catalog`, `/inventory`, `/purchasing`, `/pricing`, `/bulk-adjust`, `/scale-file`. Catálogo, ficha técnica, compras, custo e balança são recursos distintos; o inventário técnico relaciona serviços e modelos efetivamente citados.

### Delivery, entregador e cliente

O restaurante abre **RM Delivery → Central de Delivery** (`/delivery`) e **Entregadores** (`/couriers`). No cadastro do entregador, gera o link pessoal e pode revogá-lo. O entregador abre `/entregador/<token>`; o cliente abre `/acompanhar/<token>`. Tokens reais não são publicados neste relatório e não é correto inventar um link pessoal sem gerar a credencial na aplicação.

Arquivos das telas: `apps/web/app/delivery/page.tsx`, `apps/web/app/couriers/page.tsx`, `apps/web/app/entregador/[token]/page.tsx`, `apps/web/app/acompanhar/[token]/page.tsx`.

Backend: `apps/api/src/routes/delivery.ts`, `couriers.ts`, `courier-portal.ts`, `apps/api/src/lib/courier-portal.ts`, `courier-live.ts`, `live-events.ts`. Modelos: `Courier`, `CourierLocation`, `DeliveryJob`, `DeliveryZone`.

O código exige localização válida para aceite e transições protegidas, publica snapshots e eventos SSE e oferece acompanhamento com acesso ao mapa. GPS real depende da permissão do navegador, HTTPS, dispositivo e recepção. Teste automatizado de coordenadas não comprova funcionamento físico do GPS. O link do Google Maps não equivale a um motor próprio de navegação ou otimização rodoviária.

**Limitações identificadas:** o hub SSE usa assinantes em memória do processo, portanto não é um barramento distribuído entre réplicas; alterações originadas em `apps/api/src/lib/store-order.ts` e `order-effects.ts` não foram identificadas como publicadores diretos do hub. É preciso validar atualização imediata de criação/cancelamento por esses fluxos, reconexão e múltiplas instâncias. Não foi realizado rastreio físico com celular nesta auditoria.

### Relacionamento e comunicação

- Clientes e CRM: `/customers`, `/crm`; cadastro, histórico e previsões são funções diferentes. `apps/web/components/crm/prediction-panel.tsx` é parte da evolução local.
- WhatsApp: `/whatsapp`; existem sessão QR, integração Business, mensagens, automações, campanhas e ferramentas do vendedor. Código em `apps/api/src/routes/whatsapp.ts`, `wa-comunicacao.ts` e bibliotecas `whatsapp*`/`whatsapp-agent`.
- Marketing, aniversários e relatórios de comunicação: `/marketing`, `/birthdays`, `/wa-reports`; configuração e fila não garantem entrega externa de mensagem.
- Loja e cardápio: `/store` configura a experiência; `/loja/[slug]` é a loja pública e `/m/[token]` é um acesso por token. Essas rotas públicas fora do menu não são automaticamente funcionalidades abandonadas.

### Financeiro, bancos e fiscal

- Caixa: `/cash`; pagamentos operacionais em `apps/api/src/routes/cash.ts`.
- Financeiro: `/financial`, `/financial-categories`, `/bank-reconciliation`, `/commissions`, `/profit`.
- Bancário: `/banking`; concentra componentes bancários, `/rm-connect`, pagamentos e financeiro. Não existe `apps/api/src/routes/banking.ts` no estado inspecionado.
- Fiscal: `/fiscal`, `/fiscal-xmls`, `/contingency`, `/received-invoices`, `/natures`, `/tax-rules`, `/cst-map`, `/reconciliation`; serviços `fiscal-*`. Há conectores Focus NFe e SEFAZ registrados, mas emissão em produção exige credenciamento, certificado e parâmetros por empresa/unidade.

### Inteligência e automação

- RM Central: `/command-center`, concentra alertas, operação e ações; não substitui as regras dos módulos originais.
- RM Inteligência clássica: `/intelligence`; central de IA: `/ai` e `/ai/[domain]`; gestão AI Core: `/ai-core`.
- Arquivos centrais: `apps/api/src/lib/ai/tools.ts`, `ai/domains.ts`, `ai-provider.ts`, `ai-core/catalog.ts`, `ai-core/provisioning.ts`, `ai-core/memory.ts`, `ai-core/connections.ts`, `apps/api/src/routes/ai.ts`, `ai-core.ts`.
- Evoluções analíticas em `apps/api/src/lib/evolution.ts`: simulação de negócio, previsão de movimento, cliente 360, avaliação de fornecedores e agrupamento de entregas. São estimativas/cálculos apoiados em dados; não são prova de treinamento de um modelo proprietário nem garantia de resultado comercial.
- Qualidade: `/quality`, `apps/api/src/routes/quality.ts`, modelos `QualityChecklist`, `QualityRun`, `QualityOccurrence`. Há persistência Prisma e ações de checklist, execução e ocorrência. A migration e a tela estão entre as alterações locais ainda não enviadas.
- Simulador, previsões e painéis adicionais: `apps/web/components/profit/business-simulator.tsx`, `crm/prediction-panel.tsx`, `stock/supplier-scores.tsx`, `delivery/route-plan.tsx`.
- JIMI, visão e hardware: `docs/EVOLUTION-2027/AUDITORIA-JIMI-VISAO.md` registra dependências; não há evidência nesta auditoria de instalação/homologação com câmera, hardware ou modelo real.

### Administração SaaS

Empresas, planos, módulos, licenças, provisionamento, contratos, assinaturas, migrações, suporte, homologações e site comercial têm interfaces no admin. Uma página que reexporta a tela web representa reutilização deliberada de código, não duas implementações independentes. O inventário visual identifica a origem de cada uma. A organização atual dos menus foi preservada.

## Histórico e evolução

O histórico local e os documentos originais foram preservados. As evoluções não são inferidas apenas de títulos de commit: o inventário técnico inclui arquivos alterados, diff de tamanho, histórico disponível e arquivos não rastreados. Sem um ponto inicial universal e validado, não é possível atribuir toda funcionalidade antiga exclusivamente ao Evolution 2027.

O histórico documenta resgate de Git, AI Core, site comercial, portal de entregador, qualidade, análise de negócio e entrega ao vivo. As alterações locais atuais incluem recursos novos e mudanças em módulos antigos; elas não foram commitadas nem enviadas por esta auditoria. Arquivos removidos no histórico são listados como histórico, não como prova de que uma funcionalidade foi abandonada: renomes e substituições precisam ser considerados.

## Segurança e dados

Foram encontrados autenticação JWT/sessões, cookies, CSRF, catálogo de acesso, MFA, rate limiting, validação de entradas e tratamento de erros. O isolamento depende de tenant, unidade e permissões aplicados nas consultas e nos serviços. Modelos globais ou filhos sem `tenantId` não são automaticamente vulnerabilidades; o acesso precisa seguir a relação com o proprietário.

O catálogo fica em `apps/api/src/lib/access/catalog`; autorização efetiva é responsabilidade do backend, não apenas do menu. Logs, certificados bancários e parâmetros sensíveis devem permanecer selados/omitidos. A auditoria não acessou segredos nem executou exploração destrutiva. Não há base para afirmar ausência de vulnerabilidades em todo o sistema a partir de testes específicos.

## Ambientes e publicação

Ambientes documentados: aplicações Next.js na Vercel, API e worker na Render, PostgreSQL Supabase. `render.yaml`, os arquivos `next.config.*`, os proxies e `.github/workflows` definem parte da infraestrutura. Nomes de variáveis são inventariados sem seus valores.

URLs conhecidas: https://rm-restaurant-api.onrender.com, https://sistema-de-restaurante-smoky.vercel.app, https://sistema-de-restaurante-admin.vercel.app, https://rm-restaurant-site.vercel.app, https://www.rmrestaurant.com.br.

Disponibilidade HTTP não comprova igualdade de versão nem execução de todas as funcionalidades. O commit publicado e as migrations aplicadas em produção não foram reconciliados com o working tree. Nenhuma produção foi modificada.

## Conclusão da auditoria

O produto possui módulos antigos e evoluções novas conectados por APIs, Prisma, componentes compartilhados e serviços em segundo plano. Não é correto declarar o produto inteiro concluído a partir de páginas, commits, documentação ou uma suíte parcial. O conjunto de documentos informa onde cada recurso está, o que a análise estática demonstra, o que as execuções cobrem e o que exige homologação externa.

As pendências são registradas separadamente de defeitos comprovados. A auditoria não inicia implementação nem reorganiza menus. O relatório HTML contém todo o conjunto para leitura única, e os anexos técnicos detalham o código real em vez de depender apenas da pasta Evolution.


## Indicadores verificados do estado atual

| Indicador | Valor | Fonte/observação |
|---|---:|---|
| Aplicações / pacotes | 5 / 2 | `apps/*`, `packages/*` |
| Páginas no app do restaurante | 99 | `apps/web/app/**/page.tsx` (83 em menu, 16 fora do menu) |
| Páginas no admin | 23 | `apps/admin/app/**/page.tsx`; todas as 23 têm página de mesmo caminho no web e várias reexportam |
| Páginas no site comercial | 7 | `apps/site/src/app/**/page.*` |
| Grupos de menu / itens | 19 / 161 | `apps/web/lib/menu-catalog.ts` (13 grupos operacionais + 6 grupos de plataforma) |
| Telas no catálogo de acesso | 132 | `apps/web/lib/access-screens.generated.json` |
| Telas no guia | 89 | `apps/api/src/lib/guide/screens.generated.json` |
| Arquivos de rota com endpoints | 87 | arquivos de `apps/api/src/routes` que declaram `Routes.*` |
| Declarações de endpoints nas rotas | 822 | contagem estática de chamadas `Routes.get/post/put/patch/delete/all` |
| Arquivos de teste da API | 187 | 87 `*.integration.test.ts` + 100 demais `*.test.ts` |
| Arquivos de teste do web | 37 | inclui testes de tela/regra; suíte executou 202/202 na execução registrada e 0 falhas na reexecução de 02/01/2027 |
| Modelos Prisma / enums | 174 / 58 | `packages/db/prisma/schema.prisma` (4.496 linhas) |
| Modelos com `tenantId` | 125 (49 sem) | leitura do schema; ausência não implica falta de isolamento quando o pai é do tenant |
| Índices `@@index` / únicos `@@unique` | 196 / 69 | schema Prisma |
| Chaves estrangeiras (`references:`) | 267 | schema Prisma |
| Pastas de migration | 92 | 91 rastreadas no Git + `20270102000000_evolution_quality` não rastreada |
| Working tree | 55 modificados + 14 não rastreados antes desta auditoria (21 não rastreados ao final, incluindo os 7 arquivos gerados) | `git status --porcelain -uall` em 02/01/2027; inclui docs e caches |
| Sincronização | 4 commits à frente, 1 atrás | `HEAD=04515c6…`; `origin/main=31f8d67…` |

## Git e entrega

- Branch local `main`; HEAD `04515c66a6a7aa373a6dd1279878cabcbc9e6f99` ("fix(ai-core): reactivate only marks connection connected after a passed probe; docs audit 01/01 night").
- `origin/main` `31f8d673539ece2a146870dcbb5636755c22d5f2` ("EVOLUTION").
- Razão `git rev-list --left-right --count HEAD...origin/main` = `4 1`: há história divergente, não apenas falta de push. Entre os 4 commits locais estão `04515c6` e `46fa679`; o merge/rebase com `origin/main` não foi executado.
- Alterações não commitadas: 55 arquivos modificados e 14 não rastreados (além dos 7 relatórios gerados por esta auditoria). Entre os não rastreados: `apps/api/src/lib/courier-live.ts`, `evolution.ts`, `evolution.test.ts`, `live-events.ts`, `apps/api/src/routes/quality.ts`, `apps/web/app/quality/page.tsx`, componentes `prediction-panel.tsx`, `route-plan.tsx`, `business-simulator.tsx`, `supplier-scores.tsx`, migration `20270102000000_evolution_quality/migration.sql`, docs `AUDITORIA-JIMI-VISAO.md`, `ENTREGA-TEMPO-REAL.md` e `reports/entrega-tempo-real.html`.
- Modificações relevantes sem commit: rotas `ai.ts`, `courier-portal.ts`, `couriers.ts`, `customers.ts`, `delivery.ts`, `profit.ts`, `purchasing.ts`, `scale.ts`, `index.ts`; middlewares `auth.ts`; schema Prisma; telas de entrega/CRM/preço/compras/IA; catálogos de acesso e menus; `apps/print-agent/src/agent.js`.
- Nenhum reset, checkout destrutivo, limpeza, rebase, stash, commit ou push foi executado nesta auditoria.

## Ambientes identificados

| Ambiente | Componentes e evidência | Verificação nesta auditoria |
|---|---|---|
| Desenvolvimento | API Express/Prisma (`apps/api`), web/admin/site Next.js, print-agent | Scripts em `package.json`; PostgreSQL local de testes em scripts |
| Testes | `scripts/test-db.sh` (PostgreSQL 127.0.0.1:5433) | Suítes e banco isolado `rm_audit_20270102` |
| Publicado | Render API/worker (`render.yaml`), Vercel apps, Supabase PostgreSQL | Apenas HTTP de disponibilidade em 02/01/2027 |
| Produção | Mesmos serviços; Supabase; backups e workflows documentados | Sem escrita, sem leitura de dados de clientes; versão publicada não confirmada |

Somente leitura em 02/01/2027: `GET https://rm-restaurant-api.onrender.com/api/v1/health/live` → 200 `{"status":"ok"}`; `GET /api/v1/health` → 200 `{"status":"ok"}`; `https://rm-restaurant-site.vercel.app/` → 200; `https://sistema-de-restaurante-smoky.vercel.app/` → 307; `https://sistema-de-restaurante-admin.vercel.app/` → 307. Redirecionamento 307 não foi seguido; não comprova login nem funcionalidades autenticadas.

Variáveis necessárias estão nos exemplos/configs sem valores: banco (`DATABASE_URL`), JWT/sessão (`JWT_SECRET`), criptografia/MFA/ECFP, provedores de pagamento e mensageria, integrações e IA. Provedores e papéis estão em `MAPA-DE-INTEGRACOES.md`.

## Arquitetura de execução e responsabilidades

1. O navegador usa `apps/web/lib/api.ts`, monta chamadas a `/api/v1`, envia cookie/CSRF nas mutações e utiliza o proxy Next configurado em `apps/web/next.config.ts`/`apps/web/proxy.ts`.
2. A API valida sessão e autorização, aplica os módulos/tenant/unidade e chama serviços/Prisma. O catálogo de acesso controla ações de tela; a API continua autoritativa.
3. Operações lentas e periódicas (mensagens, impressão, campanhas, integrações, relatórios) ficam em rotas/fila/worker; a fronteira exata por tarefa está em `INVENTARIO-TECNICO.md`.
4. Eventos ao vivo usam SSE em `apps/api/src/lib/live-events.ts` e `courier-live.ts`, com limite de conexões, canais, heartbeat e backpressure em memória.
5. O agente de impressão consulta a API e executa trabalhos com token de agente. Webhooks de parceiros e pagamentos usam rotas específicas; autenticação/assinatura deve ser verificada em `MAPA-DE-INTEGRACOES.md`.

## Matriz resumida dos módulos (dossiês)

Cada linha resume os 15 itens pedidos. Os caminhos são verificados; detalhes adicionais estão nos anexos.

### 1. Acesso, usuários e permissões
- Finalidade: autenticação, sessão, MFA, usuários, funcionários, grupos e exceções. Função: login, troca/redefinição de senha, catálogo de telas/ações, escopo por unidade/tenant. Tela: `/users`, `/login`, `/change-password`, `/reset-password`, `/acesso-negado`. Componentes: `apps/web/components/access/*`, `apps/web/components/app-shell.tsx`. API: `apps/api/src/routes/auth.ts`, `access.ts`, `access-groups.ts`, `users.ts` (conforme catálogo). Serviços: `apps/api/src/middleware/auth.ts`, `lib/session-cookie.ts`, `lib/access/*`. Modelos: `User`, `Employee`, `PermissionDefinition`, `PermissionGroup`, `PermissionGroupGrant`, `PermissionGroupUnit`, `UserPermissionOverride`, `PermissionChangeLog`. Permissões: `admin.*` no catálogo. Integrações: SMTP para recuperação. Dependências: Tenant/Unit. Situação: implementado e coberto por testes de acesso. Testes: `access.test.ts`, `access-enforcement.integration.test.ts`, `access-groups.integration.test.ts`. Falta: verificação visual de todos os perfis e confirmação em produção.

### 2. Empresa, unidades, multiunidades e rede
- Finalidade: cadastro empresarial, unidades, escopo e franchising. Função: unidade ativa, dados por unidade, rede/matriz, preços e configurações. Tela: `/companies`, `/units`, `/network`, `/settings`. Componentes: telas e `app-shell`. API: `tenants.ts`, `units.ts`, `network.ts` (nomes de arquivo verificados conforme rotas). Serviços: escopo de unidade nos middlewares/serviços. Modelos: `Tenant`, `Unit`, `Unit...` (`ProductUnitPrice`, `FiscalUnitConfig`). Permissões: grupo Administração e rede. Integrações: fiscal/banco por unidade. Dependências: acesso. Situação: implementado; isolamento testado por suítes de tenant/unidade. Falta: homologação multirrede com dados reais.

### 3. Administração SaaS, planos, licenças, contratos e cobrança
- Finalidade: plataforma master, oferta comercial, assinatura, limites e contratos. Função: planos, módulos, preços, licenças, provisionamento, faturas, propostas, assinatura eletrônica, contratos/aditivos. Tela: `/plans`, `/modules`, `/licenses`, `/provisioning`, `/companies`, `/contracts`, `/contracts/[id]`, `/signatures`, `/assinar/[token]`, `/platform-services`, `/support`, `/commercial-site`, `/commercial`, no admin e em reexportações web. Componentes: `apps/web/components/commercial/*`, tela correspondente. API: `commercial.ts`, `plans.ts`, `contracts.ts`, `site-admin.ts`, `support.ts`, `tenants.ts`. Serviços: `licensing`, contratos/assinatura e site comercial. Modelos: `SaaSPlan`, `PlanModule`, `PlanPrice`, `TenantLicense`, `TenantModule`, `TenantProvisioning`, `Contract*`, `CommercialProposal`, `CommercialCheckout`, `SaaSInvoice`, `PlanPublication`. Permissões: módulos administrativos/comerciais. Integrações: pagamento Asaas (site), SMTP (convites). Dependências: Tenant, acesso master. Situação: código e testes presentes; assinatura/checkout dependem de credenciais e homologação. Testes: contratos/assinatura e rotas integradas. Falta: evidência de contratos reais e provedor em produção.

### 4. Central operacional, alertas e autopilot
- Finalidade: visão agregada e atuação assistida. Função: central de comando, playground, alertas, “zero falhas”, ações e recomendações. Tela: `/command-center`, `/command-center/playground`, `/zero-falhas`. Componentes: `apps/web/components/command-center/*`. API: `command-center.ts`, `z...` (conforme inventário técnico), `intelligence.ts`. Serviços: serviços de central/IA/ferramentas. Modelos: `AuditLog`, `Notification`, `Alert...`/consultas agregadas (verificar modelo exato no anexo). Permissões: central/alertas. Integrações: IA, pedidos, entrega, fiscal. Dependências: vários módulos. Situação: parcialmente operacional conforme dados disponíveis; não é um robô autônomo ilimitado. Falta: comprovar ações de escrita e limites de autopilot por teste de ponta a ponta.

### 5. Operação: PDV, pedidos, mesas, comandas, reservas e agenda
- Finalidade: vender e registrar o atendimento. Função: PDV, itens/modificadores/combos, caixa, pagamentos, mesas, pedidos, reservas, agendamento, estados, cupom/fidelidade. Tela: `/pdv`, `/orders`, `/tables`, `/comandas`, `/reservations`, `/scheduled`, `/cover-events`, `/categories`, `/catalog`, `/discounts` quando existente. Componentes: PDV e componentes de catálogo/impressão. API: `pdv.ts`, `orders.ts`, `tables.ts`, `reservations.ts`, `cash.ts`, `catalog.ts`, `payment-methods.ts`, `coupons.ts`. Serviços: regras de pedido, caixa, impressão e fiscal. Modelos: `Order`, `OrderItem`, `RestaurantTable`, `TableRequest`, `Reservation`, `CashSession`, `Payment`, `Coupon`, `CoverEvent`. Permissões: operação/vendas. Integrações: TEF (pendente real), fiscal, impressão, balança. Dependências: produtos/estoque/caixa. Situação: implementado e amplamente testado localmente; homologação de impressoras/TEF/fiscal é externa. Falta: fluxo real em dispositivo, conciliação de cenários de exceção e troca de operador.

### 6. RM Delivery, entregadores e rastreamento
- Finalidade: despachar e acompanhar entregas. Função: zonas, jobs, aceite, carga, rotas, posição, links de entregador/cliente, revogação, SSE. Tela: `/delivery`, `/couriers`, `/entregador/[token]`, `/acompanhar/[token]`. Componentes: `apps/web/components/delivery/route-plan.tsx`, páginas. API: `delivery.ts`, `couriers.ts`, `courier-portal.ts`. Serviços: `courier-portal.ts`, `courier-live.ts`, `live-events.ts`, ferramentas de rota em `evolution.ts`. Modelos: `DeliveryJob`, `Courier`, `CourierLocation`, `DeliveryZone`. Permissões: delivery/entregadores; rotas públicas por token. Integrações: GPS do navegador, maps por link, SSE. Dependências: pedidos, clientes, unidades. Situação: implementado; SSE em memória com limitação multiprocesso identificada. Testes: unitários e integração de portal + SSE. Falta: publicar eventos em `store-order.ts`/`order-effects.ts`, teste físico de GPS, prova em produção.

### 7. Cozinha/KDS, produção e impressão
- Finalidade: preparar e imprimir. Função: etapas de cozinha, fila, setores, impressoras e trabalhos. Tela: `/kds`, `/production`; agente em `apps/print-agent`. API: `production.ts`, `printing.ts`, rotas do agente em `index.ts` + `print-agent`. Serviços: agente `apps/print-agent/src/agent.js`, serviços de impressão. Modelos: `ProductionSector`, `Printer`, `PrintAgent`, `PrintJob`. Permissões: produção/impressão. Integrações: agente local, rede/impressoras. Dependências: pedidos/PDV. Situação: implementado; sem homologação física de impressora nesta auditoria. Testes: teste do agente em `apps/print-agent`. Falta: matriz de modelos de impressora e teste de queda/reimpressão.

### 8. Produtos, cardápio, preços e promoções
- Finalidade: montar oferta. Função: categorias, produtos, imagens, modificadores, combos, preços/custos, promoções, quebra? Tela: `/products`, `/catalog`, `/categories`, `/promotions`, `/pricing`, `/profit`, `/store`. API: `products.ts`, `catalog.ts`, `promotions.ts`, `pricing.ts`, `profit.ts`. Modelos: `Product`, `ProductCategory`, `ProductUnitPrice`, `ProductPricing`, `PriceHistory`, `ModifierGroup`, `ModifierOption`, `ComboComponent`, `Promotion`, `ProductImage`. Permissões: produtos/catálogo. Integrações: loja pública e marketplaces. Dependências: estoque/ficha. Situação: implementado; exposição pública depende de `CatalogStatus`/configuração. Testes: catálogo, ferramentas e preço. Falta: validação de catálogo publicado em produção.

### 9. Estoque, fichas, compras e fornecedores
- Finalidade: controlar insumos e custo. Função: movimentos, contagens, ficha técnica, compras, fornecedores, previsão e score. Tela: `/inventory`, `/purchasing`, `/bulk-adjust`, `/scale-file` (balança). Componentes: `apps/web/components/stock/supplier-scores.tsx`. API: `inventory.ts`, `purchasing.ts`, `scale.ts`. Serviços: `evolution.ts` (score/consumo), estoque e balança. Modelos: `Ingredient`, `Supplier`, `PurchaseOrder`, `PurchaseItem`, `InventoryCount`, `InventoryCountLine`, `Recipe`, `RecipeIngredient`, `StockMovement`, `ProductStockMovement`. Permissões: estoque. Integrações: balança/serial, compras. Dependências: produtos/ficha. Situação: implementado; balança depende de dispositivo. Testes: rotas/estoque e `scale`. Falta: homologação de balança e conciliação de inventário físico.

### 10. Financeiro, caixa, lucro, comissões e BI
- Finalidade: saber quanto entra, sai e sobra. Função: contas, categorias, centros de custo, fluxo, DRE, caixa, comissões, fechamentos, relatórios e previsões. Tela: `/cash`, `/financial`, `/financial-categories`, `/commissions`, `/profit`, `/bi`, `/reports`. API: `financial.ts`, `cash.ts`, `commissions.ts`, `profit.ts`, `reports.ts`, `bi.ts`. Serviços: cálculo de lucro/custo, simulação `evolution.ts`. Modelos: `FinancialEntry`, `FinancialCategory`, `CostCenter`, `CommissionClosing`, `CommissionRule`, `CashSession`, `Payment`, `ReportSchedule`, `ReportRecipient`. Permissões: financeiro/relatórios. Integrações: banco, fiscal, IA. Dependências: pedidos, produtos, fiscal. Situação: implementado; números dependem de custos registrados. Testes: fechamento de comissão/conciliação e relatórios. Falta: conciliar dados reais de produção.

### 11. Bancário, PIX, TEF, conciliação e DDA
- Finalidade: receber/pagar e conferir. Função: credenciais e certificados por banco, conexões, contas, boletos DDA, PIX por provedor, conciliação, TEF. Tela: `/banking`, `/bank-reconciliation`, `/payment-methods`. Componentes: `apps/web/components/banking/*`. API: `rm-connect.ts`, `bank-reconciliation.ts`, `payments.ts`, `tef.ts`. Serviços: `bank-credentials.ts`, `bank-credential-files.ts`, `bank-statement.ts`, `rm-connect.ts`, `providers-cielo.ts`, `tef/*`. Modelos: `BankConnection`, `BankProviderConfig`, `BankCredentialFile`, `BankOperationAccount`, `BankAccount`, `DdaBoleto`, `TefProviderConfig`, `TefTransaction`, `TefEvent`, `PaymentCharge`. Permissões: bancário/financeiro. Integrações: instituições bancárias, Cielo e TEF. Dependências: financeiro/fiscal. Situação: código de credenciamento e Cielo condicionado a credenciais; TEF real não vem no código. Testes: credenciais/arquivo, conciliação, providers. Falta: homologação bancária/certificados, TEF de mercado, PIX conforme provedor contratado.

### 12. Fiscal e tributos
- Finalidade: emitir documentos fiscais e apurar tributos. Função: NF-e/NFC-e, numeração, séries, regras tributárias, CST, naturezas, contingência, XML/DANFE, entrada, recibos, provedores. Tela: `/fiscal`, `/fiscal-xmls`, `/contingency`, `/received-invoices`, `/natures`, `/tax-rules`, `/cst-map`, `/tax-reconciliation`, `/fiscal/danfe`. API: `fiscal.ts`, `fiscal-registry.ts`. Serviços: `fiscal-two` (Focus NFe, SEFAZ), `fiscal-config`, `fiscal-numbering`. Modelos: `FiscalDocument`, `FiscalNumbering`, `FiscalSettings`, `FiscalUnitConfig`, `FiscalEvent`, `FiscalContingency`, `FiscalContingency`, `TaxRule`, `OperationNature`, `CstCorrelation`, `ReceivedInvoice`. Permissões: fiscal. Integrações: Focus NFe, SEFAZ, certificado A1. Dependências: pedidos/produtos/unidade. Situação: implementado com regras e conectores; emissão real requer certificado e homologação. Testes: registry/fiscal. Falta: homologação de emissão/cancelamento em ambiente oficial e contingência real.

### 13. Clientes, CRM, fidelidade e campanhas
- Finalidade: relacionamento e retenção. Função: cliente, endereço/consentimento, histórico, pontos/cashback, aniversários, cupons, previsão. Tela: `/customers`, `/crm`, `/coupons`, `/birthdays`. Componentes: `prediction-panel.tsx`. API: `customers.ts`, `coupons.ts`, `whatsapp.ts`. Serviços: `evolution.ts` (cliente 360) e IA. Modelos: `Customer`, `LoyaltyEntry`, `Coupon`, `AiConversation`, `AiMessage`. Permissões: clientes/CRM. Integrações: WhatsApp, loja. Dependências: pedidos. Situação: implementado. Testes: CRM/fidelidade e rotas de clientes. Falta: validar privacidade/consentimento em produção e base real.

### 14. WhatsApp, Comunicação 360, marketing e Vendedor IA
- Finalidade: atender, vender e comunicar por canais digitais. Função: sessão QR, mensagens/outbox, templates Business, bot/agente vendedor, catálogo de conhecimento, campanhas, relatórios, aniversários. Tela: `/whatsapp`, `/marketing`, `/wa-reports`, `/birthdays`. API: `whatsapp.ts`, `wa-comunicacao.ts`, `marketing.ts`, rotas de conversação/agente. Serviços: `whatsapp-*`, `whatsapp-agent/*`, `wa-*`, `providers` (Cloud/templates), `ai/tools.ts`, `ai-core`. Modelos: `WhatsappSession`, `WhatsappConversation`, `WhatsappChatMessage`, `WhatsappAutoMessage`, `WhatsappAgentAction`, `WhatsappKnowledge`, `WhatsappUnanswered`, `MarketingCampaign`, `MarketingTemplate`, `MarketingPromotion`, `MarketingCampaignEvent`, `WhatsappMessage`. Permissões: WhatsApp/comunicação/marketing. Integrações: WhatsApp Web/QR e Business API, SMTP, IA. Dependências: pedidos/clientes/catálogo. Situação: pipeline e automações implementados; operação real depende de telefone/sessão e credenciais Meta. Testes: WhatsApp/conversa social/agente. Falta: homologar conta Business, números, templates e conciliação de entrega; validar sessão QR durável em produção.

### 15. RM Inteligência, assistente e ferramentas analíticas
- Finalidade: responder perguntas e gerar ações com dados do restaurante. Função: RM Intelligence, domínios, ferramentas (`evolution.*`, financeiro, estoque, vendas), histórico, uso, assistente. Tela: `/ai`, `/ai/[domain]`, `/intelligence`. Componentes: `apps/web/components/ai/*`, `ai-common.tsx`. API: `ai.ts` (rotas de consulta/ação). Serviços: `ai-provider.ts`, `ai/domains.ts`, `ai/tools.ts`, `ai-core` e `assistant`. Modelos: `AiUsageEvent`, `AiConversation`, `AiMessage`, `PlatformAiConfig`, `TenantProfile`. Permissões: inteligência/IA. Integrações: endpoint de IA controlado; voz/visão externas não homologadas. Dependências: todos os dados operacionais. Situação: conectado ao banco e ferramentas; modelos dependem da configuração/endpoint. Testes: `ai.integration.test.ts`, `ai-core`. Falta: homologação com endpoint real de inferência, limites diários, respostas sobre dados sensíveis e custos.

### 16. RM AI Core
- Finalidade: administrar agentes, conexões, conhecimentos e memória da IA. Função: conexões/providers, servidores, templates de agentes (atendente, vendedor, marketing, financeiro, vendas), versões, memória, conhecimento, execuções, provisionamento, eventos. Tela: `/ai-core` (web/admin). API: `ai-core.ts`; serviços em `apps/api/src/lib/ai-core/*` (`catalog.ts`, `provisioning.ts`, `memory.ts`, `connections.ts` e demais). Modelos: `AiCoreConnection`, `AiCoreConnectionEvent`, `AiCoreServer`, `AiCoreAgent`, `AiCoreAgentVersion`, `AiCoreAgentMemory`, `AiCoreAgentRun`, `AiCoreKnowledge`, `AiCoreProvisioning`. Permissões: plataforma/AI Core. Integrações: endpoints controlados de IA. Dependências: licenças/módulos e IA. Situação: implementado com teste recente de revalidação de módulo suspenso (`reactivate` corrigido em `connections.ts`); não comprova inferência real. Testes: `ai-core.integration.test.ts`, `ai-core.test.ts`. Falta: servidor/modelo de produção, quotas e telemetria de custos.

### 17. Simulador, previsões e qualidade
- Finalidade: apoiar decisão e rotina de qualidade. Função: `simulateScenario`/`simulateScenarios`, previsão por dia/hora, cliente 360, fornecedores, roteiro de entregas, indicadores e checklist/ocorrências. Tela: `/quality`, painéis `business-simulator.tsx`, `prediction-panel.tsx`, `supplier-scores.tsx`, `route-plan.tsx`, `ai/[domain]`. API: `quality.ts`, ferramentas expostas em IA. Serviços: `evolution.ts`. Modelos: `QualityChecklist`, `QualityRun`, `QualityOccurrence`. Permissões: qualidade e módulos que hospedam os painéis. Integrações: IA para exposição. Dependências: pedidos/compras/entregas. Situação: biblioteca e módulo de qualidade implementados; schema/migration/tela não rastreados. Testes: `evolution.test.ts`; testes de qualidade/rotas quando a suíte atual terminar. Falta: commit/push, entrega em produção e validação de uso real.

### 18. Migração de dados (Smart Migration)
- Finalidade: importar dados de outro sistema. Função: sessões, arquivos, mapeamentos, backups, registros, eventos, escopo financeiro/unidade. Tela: `/migrations`. API: `migrations.ts`. Serviços: biblioteca de migração. Modelos: `MigrationSession`, `MigrationFile`, `MigrationBackup`, `MigrationRecord`, `MigrationEvent`, `MigrationMappingTemplate`. Permissões: migração/administração. Integrações: arquivos importados. Dependências: tenants/unidades. Situação: implementado; requer validação com arquivos reais. Testes: rotas/schema de migração existentes. Falta: teste com amostras reais e reconciliação pós-importação.

### 19. Marketplaces e integrações
- Finalidade: integrar canais de venda e serviços. Função: iFood, Keeta, Rappi, RM Connect, parceiros, credenciais, webhooks, homologações. Tela: `/integrations`, `/homologations`. API: `integrations.ts`, `marketplace`, `rm-connect.ts`. Serviços: `marketplace-*.ts`, `providers.config.ts`, `providers` (registro), `partner-sync`. Modelos: `Integration`, `ExternalOrder`, `MarketplaceProviderConfig`, `IfoodSyncRun`, `PartnerSetup`, `PartnerSyncRun`, `ModuleHomologation`, `ModuleHomologationEvent`, `WebhookLog`. Permissões: integrações. Integrações: APIs externas listadas em `MAPA-DE-INTEGRACOES.md`. Dependências: pedidos/produtos. Situação: adaptadores registrados; credenciais e homologação são externas; 99Food aparece na lista de configuração, mas não foi verificado adaptador registrado. Testes: conectores/sincronização existentes. Falta: credenciais, homologação e validação operacional em produção.

### 20. Impressão e produção (agente local)
- Finalidade: levar pedidos ao papel. Função: cadastro de impressoras/dispositivos, trabalhos e polling do agente; agente reinstalável em estação local. Tela: `/production`, configurações de impressão. API: `printing.ts`, `print-agent` no `index.ts`. Serviços: `apps/print-agent/src/agent.js`, `client.js` (se existir na árvore). Modelos: `Printer`, `PrintAgent`, `PrintJob`. Permissões: impressão. Integrações: sistema operacional/impressoras. Dependências: pedidos/PDV. Situação: código presente; exigiu correção no histórico e não foi testado em impressora real. Testes: teste do print-agent. Falta: validação física e versão empacotada.

### 21. Site comercial, loja e proposta
- Finalidade: adquirir clientes SaaS e publicar loja. Função: páginas públicas do site, planos/checkout/proposta, páginas de loja/cardápio digital. Tela: `apps/site/src/app` (home, planos, `[slug]`, checkout, pagamento, proposta) e `/store`, `/loja/[slug]`, `/m/[token]` no web. API: `site.ts`, `site-admin.ts`, `public`/storefront, `commercial.ts`. Serviços: site público, pagamentos Asaas e provisão de contrato. Modelos: `SitePage`, `SiteSetting`, `SiteMedia`, `PlanPublication`, `CommercialCheckout`, `CommercialProposal`, `PaymentProviderConfig`, `PaymentProviderLog`, `GatewayCharge`, `GatewayWebhookEvent`. Permissões: site na plataforma; loja pública sem login. Integrações: Asaas, SMTP, SEO/proxy. Dependências: planos, tenants. Situação: código e testes de comercial/site presentes; pagamento real depende de credenciais/homologação. Testes: site/comercial existentes; o app do site não tem suíte própria localizada. Falta: validar checkout em produção e conteúdo atual publicado.

### 22. Relatórios, BI e auditoria
- Finalidade: consultar e prestar contas. Função: relatórios, agendamento/envio, dashboard, histórico de auditoria. Tela: `/reports`, `/bi`, `/dashboard`, `/audit`. API: `reports.ts`, `audit.ts`/rotas de auditoria. Modelos: `ReportSchedule`, `ReportRecipient`, `AuditLog`. Permissões: relatórios/auditoria. Integrações: SMTP. Dependências: dados financeiros/operacionais. Situação: implementado; envio depende de e-mail. Testes: rotas/reportes e auditoria. Falta: homologar agendamento/envio e retenção de logs.

### 23. API aberta de parceiros e webhooks
- Finalidade: integração máquina a máquina. Função: chaves com escopos, requisições registradas, paginação e entrega de eventos para endpoints. Tela: portal/rotas de desenvolvedor e `/integrations` quando aplicável. API: `open-api.ts`, rotas internas de webhooks. Serviços: `api-credentials.ts`, entrega de webhooks. Modelos: `ApiCredential`, `ApiRequestLog`, `WebhookEndpoint`, `WebhookDelivery`. Permissões: credenciais/escopos concedidos. Integrações: clientes externos. Dependências: cliente/tenant. Situação: implementado; retries/timeouts precisam ser conferidos no teste de homologação. Testes: pacote de rotas/API aberta. Falta: teste de entrega ponta a ponta com consumidor real.

### 24. Suporte, downloads, serviços e RH/Escalas
- Finalidade: suporte e gestão da equipe. Função: chamados, mensagens, downloads, escalas, funcionários, sessões. Tela: `/support`, `/downloads`, `/platform-services`, `/shifts`, `/employees`. API: `support.ts`, `platform-services.ts`/`platform` (conforme rotas), `employees.ts`, `shifts.ts`. Modelos: `SupportTicket`, `SupportMessage`, `Employee`, `Shift`, `PasswordRelease`. Permissões: suporte/administração. Dependências: Tenant. Situação: implementado. Testes: rotas existentes. Falta: validação de fluxos de atendimento real.

Esta matriz é um mapa de atribuição. Para listar todos os endpoints de cada módulo, consulte `INVENTARIO-TECNICO.md`; para ações e componentes de cada tela, `INVENTARIO-VISUAL.md`; para credenciais e bloqueios de parceiros, `MAPA-DE-INTEGRACOES.md`.

## Contradições e pontos de atenção

1. `docs/EVOLUTION-2027/MODULOS-E-INTEGRACOES.md` cita caminhos que não existem no estado auditado (`apps/web/app/link`, `apps/api/src/routes/sales.ts`, `apps/api/src/routes/banking.ts`). A rota efetiva da loja é `/store` e `/loja/[slug]`; o bancário está em telas `/banking` apoiadas em `rm-connect.ts`, `payments.ts` e módulos correlatos.
2. Documento anterior cita 91 migrations versionadas; a árvore atual tem 92 pastas, sendo uma não rastreada. Não presumir que o número antigo descreve o schema atual.
3. Documentos de homologação registram suítes antigas (1227/1225+2, 1222) anteriores à execução registrada `api-evolution-final3` (1237/1237, 02/01/2027 01:26). A contagem depende da árvore e do banco; este relatório marca cada execução pela data e comando.
4. O `origin/main` diverge do `main` local: antes de qualquer push é necessário reconciliar a história sem perder alterações locais.
5. Migrations locais, incluindo `20270102000000_evolution_quality`, não demonstram aplicação remota. Produção precisa de plano de migração/backup e aprovação antes de qualquer aplicação.
6. As telas `/quality` e os novos componentes/telemetria de entrega ainda estão localmente não rastreados; o restante do sistema pode estar em estado diferente em produção.

## Pendências prioritárias

O plano detalhado está em `PENDENCIAS-E-PLANO-DE-CONCLUSAO.md`. Em resumo:

- **P0**: reconciliar Git antes de publicar; versionar/commitar alterações locais e revisar migration de qualidade; garantir backup e homologação de migrations em produção.
- **P1**: eventuais lacunas de SSE em pedidos/cancelamentos; TEF/credenciais bancárias e fiscal reais; IA com endpoint/modelo controlado; segurança de credenciais e testes de produção; conciliação de documentos e código.
- **P2**: testes específicos para admin/site, ausência de suíte local nos próprios, testes visuais móveis, validação de GPS/EventSource em dispositivos, integração multiprocesso.
- **P3**: atualização documental, refinamentos de UI/performance, empacotamento do agente de impressão, hardware JIMI/visão.

## Respostas diretas às perguntas finais

- **O que existe?** Cinco aplicações e dois pacotes, API Express/Prisma, banco PostgreSQL/Supabase, telas operacionais, comerciais e administrativas, worker, agente de impressão e integrações.
- **O que foi desenvolvido no Evolution?** Central operacional, IA/AI Core, comunicações e marketing, site comercial, entregador/SSE, fiscal/bancário, qualidade, evolução analítica e telas/painéis relacionados; o código e os documentos existentes delimitam o alcance.
- **O que está concluído?** Módulos com código, persistência e testes locais aprovados, sujeitos a homologação externa; não há conclusão global do produto.
- **O que funciona?** O que foi exercitado nos testes e nos fluxos locais; disponibilidade dos serviços publicados foi confirmada apenas por HTTP básico.
- **O que está parcial?** Integrações que dependem de credenciais/homologação (TEF, bancos, fiscal, marketplaces, IA remota), eventos em todos os fluxos e funções de produção não verificadas.
- **Onde está cada funcionalidade?** Nesta matriz e nos anexos, com caminhos reais.
- **Qual arquivo controla cada tela/API?** Inventário visual (telas/componentes) e técnico (rotas/serviços).
- **Onde estão regras de negócio e modelos?** `apps/api/src/lib` e `apps/api/src/routes`; schema em `packages/db/prisma/schema.prisma`; migrations em `packages/db/prisma/migrations`.
- **Quais integrações precisam de homologação?** Ver `MAPA-DE-INTEGRACOES.md`; não há evidência para declarar credenciais e homologação de produção.
- **O que está escondido/inacessível?** 16 páginas fora do menu e páginas com token; não são necessariamente inacessíveis, mas exigem URL/permissão/fluxo próprio.
- **O que está duplicado?** Admin reexporta telas web (código compartilhado) e existem telas de plataforma em ambos; ver inventário visual. Não foi alterada a organização.
- **O que foi removido?** O histórico registra resgates e renames; sem uma linha de base confiável, não se atribui remoção definitiva a todas as mudanças antigas.
- **O que falta?** Ver pendências P0–P3.
- **O que foi testado?** Ver `MATRIZ-DE-HOMOLOGACAO.md`, incluindo testes focados, suíte web e suíte completa da API em banco isolado.
- **O que está em produção?** Serviços responderam; versão exata, migrations e integridade dos dados remotos não foram verificados.
- **O que ainda não foi enviado ao GitHub?** Alterações locais listadas no estado do Git; 4 commits locais também não estão em `origin/main` na forma atual e a história está divergente.

## Encerramento

Documento gerado sem alterar código funcional, dados, produção ou histórico Git. Os anexos são parte obrigatória deste relatório e transformam o inventário em consulta operacional para equipe técnica, produto e homologação. Não considerado concluído como homologação externa: integrações, dispositivos, GPS físico, credenciais e igualdade com produção permanecem explicitamente pendentes.

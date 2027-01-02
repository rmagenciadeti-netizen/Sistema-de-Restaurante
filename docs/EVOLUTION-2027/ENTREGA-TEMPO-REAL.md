# RM Restaurant Evolution 2027 — Entrega em tempo real

Relatório detalhado das melhorias de acompanhamento de entrega em tempo real para restaurante/estabelecimento, entregador e cliente, com o mapa de onde está cada arquivo, rota, regra e como usar.

## 1. Visão geral do que foi entregue nesta rodada

- **SSE (Server-Sent Events)** para atualização instantânea, sem recarregar a página:
  - Cliente acompanha o pedido em `/acompanhar/[token]` e recebe mudanças de status e localização assim que o entregador envia o GPS.
  - Entregador em `/entregador/[token]` recebe novas entregas, aceites e alterações de status em tempo real.
  - Restaurante vê a localização e as entregas do entregador no modal de `/couriers` em tempo real.
  - Central de delivery em `/delivery` atualiza a lista automaticamente quando uma entrega é criada, atribuída, despachada, aceita, tem GPS atualizado ou muda de status.
- **Correção do envio de GPS do entregador**: o intervalo de envio era reiniciado a cada recarga do painel (20 s) antes de completar 30 s, podendo nunca enviar localização durante a rota. Agora envia imediatamente ao existir entrega ativa e depois a cada 10 s, com chave estável de entregas ativas, pausa quando a aba está oculta e reenvio ao voltar online/visível.
- **Correção de segurança/navegador**: o header `Permissions-Policy` do app web estava com `geolocation=()`, bloqueando o GPS do entregador. Foi alterado para `geolocation=(self)`.
- **Rate limit**: rotas públicas `GET /public/courier/...` passaram a usar o orçamento de acompanhamento do cliente, em vez do limite rígido de chamadas públicas, evitando bloquear o polling/SSE de acompanhamento.
- **Reconexão e fallback**: SSE usa `retry: 3000`, heartbeat a cada 15 s, e as telas mantêm polling de segurança (30 s no entregador e no cliente) e recarregamento ao voltar a conexão.

## 2. Onde está cada coisa

### 2.1 Backend (API)

| Arquivo | O que contém |
| --- | --- |
| `apps/api/src/lib/live-events.ts` | Hub SSE em memória: assinatura por canal (`subscribeLive`), publicação (`publishLive`) com deduplicação de assinantes por canal, frames SSE (`sseFrame`), abertura da conexão (`openLiveStream`) com `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, `retry: 3000`, heartbeat `: ping` a cada 15 s, limite de 500 streams simultâneos, 8 canais por stream, corte por backpressure (~512 KiB) e limpeza em `close`/`error`. |
| `apps/api/src/lib/courier-live.ts` | Montagem dos snapshots usados tanto no REST quanto no SSE (`buildPublicTrack`, `buildCourierPanel`, `buildCourierLive`), nomes dos canais (`courier:<id>`, `track:<token>`, `tenant:<tenantId>:couriers`, `tenant:<tenantId>:delivery`) e publicação (`publishDeliveryChange`, `publishCourierChange`). |
| `apps/api/src/lib/courier-portal.ts` | Regras puras do RM Entregador: tokens, validade de GPS, situações permitidas, links públicos. Constantes: `GPS_MAX_ACCURACY_METERS = 100`, `GPS_MAX_AGE_MS = 2 min`, `GPS_MAX_FUTURE_MS = 30 s`, `COURIER_LINK_DAYS = 7`. `courierLink(token)` gera `/entregador/<token>`; `trackingLink(token)` gera `/acompanhar/<token>`. |
| `apps/api/src/routes/courier-portal.ts` | Portal público do entregador e acompanhamento do cliente. Rotas REST e SSE, além da publicação de eventos após aceite, localização, status e disponibilidade. |
| `apps/api/src/routes/couriers.ts` | CRUD de entregadores, link seguro individual, revogação, relatório, localização REST/SSE (`GET /:id/live`) e publicação de eventos ao criar/revogar link, alterar, desativar ou excluir entregador. |
| `apps/api/src/routes/delivery.ts` | Central de delivery: lista, zonas, resumo, criação de entrega, atribuição de entregador, status, despacho de pedido, rotas sugeridas e SSE `GET /stream`. Publica eventos nas mutações de entrega. |
| `apps/api/src/routes/store-order.ts` | Criação de pedidos do cardápio online; quando o pedido é DELIVERY, cria o `DeliveryJob` correspondente. |
| `apps/api/src/middleware/auth.ts` | Autenticação de sessão e escopo de unidade; aceita `?unitId=` em `GET` de endpoints `/stream` e `/live` (EventSource não permite header customizado) mantendo a validação de acesso por unidade. |
| `apps/api/src/index.ts` | Montagem das rotas (`/api/v1/public/courier`, `/api/v1/couriers`, `/api/v1/delivery`) e função `customerBudget` que classifica `GET /public/courier/...` como acompanhamento (`track`). |
| `apps/api/src/lib/access/catalog/operation.ts` | Permissões das novas rotas: `GET /delivery/stream` na feature de delivery e `GET /couriers/:id/live` na feature de entregadores. |
| `apps/api/src/lib/access/catalog/*.ts` + `apps/web/lib/access-screens.generated.json` | Catálogo de acesso e telas geradas; executar `node --import tsx scripts/generate-access-screens.mjs` após alterar rotas/permissões. |
| `packages/db/prisma/schema.prisma` | Modelos `DeliveryJob`, `Courier`, `CourierLocation`, `DeliveryZone` e campos de token/localização. |

### 2.2 Frontend (app web do restaurante, entregador e cliente)

| Arquivo | O que contém |
| --- | --- |
| `apps/web/app/delivery/page.tsx` | Central de Delivery. Abre `EventSource('/api-proxy/delivery/stream')`, exibe selo **Ao vivo / Reconectando** e recarrega a lista com debounce de 250 ms ao receber `ready`/`delivery`. Mantém carga inicial via REST. |
| `apps/web/app/couriers/page.tsx` | Tela **Entregadores** (menu em `apps/web/lib/menu-catalog.ts`, href `/couriers`). Botões: gerar **Link do entregador** (`POST /couriers/:id/access-link`), **Copiar link**, **Revogar link**, **Localização** (`GET /couriers/:id/location` + `EventSource('/api-proxy/couriers/:id/live')` no modal). Exibe última posição, precisão/idade/atualidade, link “Ver no mapa” (Google Maps) e entregas em andamento com o link de acompanhamento do cliente. |
| `apps/web/app/entregador/[token]/page.tsx` | Painel público do entregador (sem login, token 64 hex é a credencial). Abre `EventSource('/api-proxy/public/courier/:token/stream')`, atualiza painel ao vivo, mostra selo **Ao vivo / Reconectando**, exige GPS no navegador para disponibilidade/aceite/status, envia localização imediatamente e a cada 10 s enquanto houver entrega `ASSIGNED`/`PICKED_UP`, e trata `revoked` quando o link é revogado. |
| `apps/web/app/acompanhar/[token]/page.tsx` | Página pública do cliente (token 48 hex). Abre `EventSource('/api-proxy/public/courier/track/:token/stream')`, recebe snapshots `track` a cada atualização, exibe status, entregador, localização recente e botão **Ver no mapa** (abre `https://www.google.com/maps?q=<lat>,<lng>`). Polling de fallback a cada 30 s. |
| `apps/web/lib/api.ts` | `API_BASE = '/api-proxy'` usado pelas telas; o proxy do Next encaminha para a API. |
| `apps/web/lib/route-kinds.ts` | `/entregador` e `/acompanhar` estão em `PUBLIC_PREFIXES` (páginas públicas por token). |
| `apps/web/lib/menu-catalog.ts` | Menu `RM Delivery` (`/delivery`) no grupo de fluxo de vendas e `Entregadores` (`/couriers`) no módulo de delivery. |
| `apps/web/next.config.ts` | Header `Permissions-Policy: camera=(), microphone=(), geolocation=(self), payment=(), usb=(), bluetooth=()`. |

### 2.3 Banco de dados

- `Courier`: entregador da conta/unidade, disponibilidade (`available`), últimos dados de GPS (`lastLatitude`, `lastLongitude`, `lastLocationAccuracy`, `lastLocationAt`), link seguro (`accessToken`, `accessTokenExpiresAt`, `accessActive`) e remuneração (`paymentPerDelivery`, `commissionPercent`).
- `DeliveryJob`: entrega vinculada a pedido/unidade, status (`PENDING`, `ASSIGNED`, `PICKED_UP`, `ARRIVED` não altera enum — grava `arrivedAt`, `DELIVERED`, `CANCELLED`/falha), entregador, endereço, taxas, `trackingToken` do cliente, horários e última localização (`courierLatitude`, `courierLongitude`, `courierLocationAt`).
- `CourierLocation`: histórico de posições enviadas (latitude, longitude, precisão, horário capturado, job/entregador).
- `DeliveryZone`: zonas, taxas, pedido mínimo, tempo estimado e bairros atendidos.
- Migração do portal: `packages/db/prisma/migrations/20261231210000_courier_portal/migration.sql`.

## 3. Fluxo completo (restaurante → entregador → cliente)

1. **Restaurante cadastra o entregador** em `/couriers` e clica em **Link do entregador**. A API gera token de 64 hex com validade padrão de 7 dias (`POST /api/v1/couriers/:id/access-link`) e retorna o link `/entregador/<token>`. O restaurante envia esse link ao entregador (WhatsApp/cópia).
2. **Pedido vira entrega**: em `/delivery` (ou criação automática de pedido DELIVERY), existe um `DeliveryJob`. O restaurante pode atribuir um entregador ou deixar `PENDING` para o entregador aceitar.
3. **Entregador abre o link** `/entregador/<token>` no celular. Não há login; o token é a credencial. A página abre SSE `GET /api/v1/public/courier/:token/stream`, mostra pedidos disponíveis/ativos e selo **Ao vivo**.
4. **Entregador aceita** a entrega. O navegador chama `navigator.geolocation.getCurrentPosition` com `enableHighAccuracy: true`, `timeout: 15000`, `maximumAge: 0`. Se a permissão for negada, não há GPS ou o sinal é inválido, o aceite não é enviado. A API valida o GPS (`validateGpsFix`) e rejeita com `422 GPS_REQUIRED` se ausente/inválido. No aceite o job passa a `ASSIGNED`, recebe `acceptedAt`, `trackingToken` (48 hex) e coordenadas iniciais; o entregador fica disponível.
5. **Durante a rota**, o painel do entregador envia localização automaticamente a cada 10 s (e imediatamente ao iniciar/voltar online) para cada job ativo via `POST /api/v1/public/courier/:token/jobs/:jobId/location`. Cada envio grava `CourierLocation` e atualiza `DeliveryJob`/`Courier`.
6. **Restaurante acompanha** em `/couriers`: no modal **Localização**, o SSE `GET /api/v1/couriers/:id/live` atualiza a última posição, idade/atualidade, entregas ativas e links do cliente. Em `/delivery`, o SSE `/api/v1/delivery/stream` atualiza a central quando os eventos chegam.
7. **Cliente acompanha** pelo link `/acompanhar/<trackingToken>` (retornado em `trackingLink` na localização do entregador): SSE `GET /api/v1/public/courier/track/:trackingToken/stream` entrega snapshots com status, nome do entregador e localização (somente se tiver até 2 min de idade). O botão **Ver no mapa** abre o Google Maps com as coordenadas.
8. **Entregador avança o status**: `PICKED_UP` (coletado), `ARRIVED` (chegou ao cliente; registra `arrivedAt` sem alterar o status `PICKED_UP`), `DELIVERED` (entregue; grava `deliveredAt`/repasse) ou `FAILED` (não entrega; exige motivo com 3+ caracteres e vira `CANCELLED`). Todos exigem GPS válido e publicam evento para restaurante/cliente.

## 4. Endpoints

### 4.1 Públicos do entregador/cliente (`/api/v1/public/courier`)

| Método e rota | Uso | Autenticação |
| --- | --- | --- |
| `GET /track/:trackingToken` | Snapshot REST do acompanhamento do cliente (status, entregador, localização recente). | Token de acompanhamento 48 hex. |
| `GET /track/:trackingToken/stream` | SSE do cliente. Envia evento `track` inicial e a cada atualização. | Token 48 hex. |
| `GET /:token` | Snapshot REST do painel do entregador (dados do entregador, restaurante, jobs, parâmetros de GPS, hora do servidor). | Token do entregador 64 hex. |
| `GET /:token/stream` | SSE do painel do entregador. Eventos `panel` e `revoked`. | Token 64 hex. |
| `POST /:token/availability` | Marca entregador disponível/indisponível. | Token 64 hex. |
| `POST /:token/jobs/:jobId/accept` | Aceita entrega; exige GPS válido. | Token 64 hex. |
| `POST /:token/jobs/:jobId/location` | Envia GPS do job ativo; atualiza job/entregador/histórico. | Token 64 hex. |
| `POST /:token/jobs/:jobId/status` | Avança status (`PICKED_UP`, `ARRIVED`, `DELIVERED`, `FAILED`); exige GPS válido. | Token 64 hex. |

### 4.2 Autenticados do restaurante/estabelecimento

| Método e rota | Uso | Permissão/catálogo |
| --- | --- | --- |
| `GET /api/v1/couriers` | Lista entregadores. | `couriers` (leitura). |
| `POST/PATCH/DELETE /api/v1/couriers/:id` | Cadastra/altera/desativa ou exclui entregador. | `couriers` (escrita). |
| `POST /api/v1/couriers/:id/access-link` | Gera novo link individual e validade (1–30 dias, padrão 7). | `couriers` (escrita). |
| `POST /api/v1/couriers/:id/access-revoke` | Revoga o link atual e derruba o acesso. | `couriers` (escrita). |
| `GET /api/v1/couriers/:id/location` | Snapshot REST de localização/jobs do entregador. | `GET /couriers/:id/location`. |
| `GET /api/v1/couriers/:id/live` | SSE de localização/jobs do entregador; eventos `live`/`revoked`. | `GET /couriers/:id/live`. |
| `GET /api/v1/delivery` | Lista entregas da conta/unidade. | `delivery`. |
| `GET /api/v1/delivery/stream` | SSE da central de delivery; eventos `ready` e `delivery`. | `GET /delivery/stream`. |
| `POST /api/v1/delivery` | Cria entrega para pedido. | `delivery`. |
| `PATCH /api/v1/delivery/:id/courier` | Define/troca entregador. | `delivery`. |
| `PATCH /api/v1/delivery/:id/status` | Altera status da entrega. | `delivery`. |
| `POST /api/v1/delivery/orders/:orderId/dispatch` | Despacha pedido para entrega. | `delivery`. |
| `GET /api/v1/delivery/zones`, `POST/PATCH .../zones` | Zonas e taxas de entrega. | `delivery`. |
| `GET /api/v1/delivery/summary` | Indicadores da central. | `delivery`. |
| `GET /api/v1/delivery/routes` | Rotas sugeridas. | `delivery`. |

### 4.3 Query string de unidade em SSE

- Para usuários que operam múltiplas unidades, o app envia `x-unit-id` nas chamadas REST. Como `EventSource` não aceita headers customizados, os endpoints `GET .../stream` e `GET /couriers/:id/live` aceitam `?unitId=<uuid>` (validado pelo mesmo controle de unidade). Exemplo: `/api-proxy/delivery/stream?unitId=<uuid>`.

## 5. Regras de GPS e localização

| Regra | Valor / comportamento | Onde está |
| --- | --- | --- |
| Precisão máxima | 100 m | `apps/api/src/lib/courier-portal.ts` (`GPS_MAX_ACCURACY_METERS`). |
| Idade máxima do fix | 2 minutos | `GPS_MAX_AGE_MS`. |
| Tolerância de futuro | 30 s | `GPS_MAX_FUTURE_MS`. |
| Exigência no aceite | Navegador exige permissão+GPS; API responde `422 GPS_REQUIRED` sem GPS válido. | `apps/web/app/entregador/[token]/page.tsx`, `apps/api/src/routes/courier-portal.ts`. |
| Exigência nos status | `PICKED_UP`, `ARRIVED`, `DELIVERED` e `FAILED` exigem GPS válido. | Idem. |
| Envio periódico | Imediato ao iniciar entrega ativa + a cada 10 s; pausa com aba oculta; reenvia ao ficar online/visível. | `apps/web/app/entregador/[token]/page.tsx`. |
| Atualidade exibida ao cliente | Localização só aparece se `courierLocationAt` tiver até 2 min. | `buildPublicTrack` em `courier-live.ts`. |
| Permissão do navegador | `Permissions-Policy: geolocation=(self)`; sem isso o navegador bloqueia `navigator.geolocation`. | `apps/web/next.config.ts`. |
| Disponibilidade | Botão do painel exige GPS no navegador; endpoint de disponibilidade aceita `{ available }` (sem validação de coordenadas no servidor; o GPS é validado nos fluxos de aceite/status/localização). | `apps/api/src/routes/courier-portal.ts`. |

## 6. Tempo real: eventos, reconexão e limites

- **Formato SSE**: `id`, `event`, `data` JSON com `at`; `retry: 3000`; heartbeat `: ping` a cada 15 s; `Cache-Control: no-cache, no-transform`; `X-Accel-Buffering: no`.
- **Canais**: `track:<trackingToken>`, `courier:<courierId>`, `tenant:<tenantId>:couriers`, `tenant:<tenantId>:delivery`.
- **Eventos publicados**:
  - `courier-accepted`, `courier-location`, `courier-<status>` (ex.: `courier-picked_up`) nas ações do entregador.
  - `delivery-created`, `delivery-assigned`, `delivery-dispatched`, `delivery-status` nas mutações da central.
  - `courier-availability`, `courier-updated`, `courier-access-link`, `courier-access-revoked`, `courier-deactivated`, `courier-deleted` no cadastro/link.
  - As telas recebem nomes estáveis: `track` (cliente), `panel` (entregador), `live` (restaurante/localização), `delivery` (central) e `ready` (conexão inicial), com snapshots autoritativos montados no servidor.
- **Filtro por unidade**: a central filtra eventos pelo `unitId` do usuário; o painel do entregador filtra pelo `unitId` do entregador (ou eventos do próprio entregador).
- **Reconexão**: `EventSource` reconecta sozinho; o app mostra “Reconectando” e mantém polling de 30 s no cliente/entregador. A central recarrega ao reconectar (`ready`) e ao voltar online.
- **Limite**: hub em memória, adequado ao servidor Express de longa duração em uma instância. Com múltiplas réplicas, eventos não cruzam instâncias; para escala horizontal usar Redis pub/sub (ou equivalente) e manter o fallback de polling/reconexão. Não há replay por `Last-Event-ID`; cada conexão recebe snapshot inicial e as telas recarregam pelo REST em caso de dúvida.
- **Segurança**: cada SSE valida token/escopo antes de assinar o canal; `/entregador` e `/acompanhar` são públicos por token individual e as respostas usam `X-Robots-Tag: noindex, nofollow`; `track` só expõe dados necessários do pedido.

## 7. Como usar (passo a passo)

### Restaurante / estabelecimento
1. Entre no app web e abra **Entregadores** (`/couriers`, menu do módulo de delivery).
2. Cadastre o entregador (nome, telefone, valor por entrega e/ou comissão).
3. Clique em **Link do entregador**, copie o link exibido e envie ao entregador. O link expira em 7 dias por padrão; criá-lo de novo invalida o anterior. Use **Revogar link** para bloquear o acesso imediatamente.
4. Abra **RM Delivery** (`/delivery`) para acompanhar a central. O selo **Ao vivo** indica que a atualização automática está conectada.
5. Para acompanhar um entregador, clique em **Localização** na lista de entregadores; o modal abre ao vivo, mostra última posição/atualidade, link “Ver no mapa” e as entregas em andamento com o link de acompanhamento do cliente.
6. Para atribuir/despachar entregas, use a Central de Delivery ou o despacho de pedidos; ao mudar status/entregador, as telas conectadas atualizam automaticamente.

### Entregador
1. Abra o link `/entregador/<token>` no celular (Chrome/Safari atualizado) e permita o acesso à localização quando o navegador pedir.
2. Mantenha o GPS/locação do aparelho ligado. Sem GPS válido (permissão negada, precisão pior que 100 m ou leitura com mais de 2 min) o aceite e as mudanças de status são bloqueados com mensagem de orientação.
3. Toque em **Aceitar** na entrega desejada. O painel mostra o selo **Ao vivo** e envia a posição automaticamente durante a rota.
4. Avance o pedido: **Coletado**, **Chegou ao cliente**, **Entregue** ou registre a não entrega com motivo.
5. Se a conexão cair, o painel mostra **Reconectando** e volta sozinho; o polling de segurança mantém o painel atualizado.

### Cliente
1. Receba o link `/acompanhar/<trackingToken>` enviado pelo restaurante/entregador (também aparece na localização do entregador no painel do restaurante).
2. Acompanhe status, nome do entregador e localização atualizada em tempo real; toque em **Ver no mapa** para abrir o Google Maps nas coordenadas atuais.
3. O acompanhamento não exige login e não mostra dados desnecessários; posições com mais de 2 min deixam de ser exibidas como atuais.

## 8. Configuração e deploy

- Variáveis relevantes: `RM_RESTAURANT_URL` (URL pública do app web; usada para montar links públicos) e, opcionalmente, `COURIER_PORTAL_BASE_URL` para sobrescrever a base dos links `/entregador` e `/acompanhar`. Na ausência, usa `RM_RESTAURANT_URL`, depois `RM_ADMIN_URL`, depois `http://localhost:3000` (`courierPortalBase` em `apps/api/src/lib/courier-portal.ts`).
- Proxy do app web: `/api-proxy` encaminha para a API (`API_INTERNAL_URL`, padrão `http://127.0.0.1:4000/api/v1`); o SSE usa o mesmo proxy, portanto o navegador fala same-origin e envia os cookies de sessão nas rotas autenticadas.
- CORS: não há chamada cross-origin no navegador para SSE; o proxy evita CORS.
- Após alterar rotas/permissões, rode `node --import tsx scripts/generate-access-screens.mjs`; após alterar menu/tela do guia, rode `node --import tsx scripts/generate-guide-screens.mjs`.

## 9. Verificação desta rodada

- `npm test --workspace apps/web`: 202 testes, 202 passaram, 0 falharam (inclui o teste de regressão que exige `geolocation=(self)` em `next.config.ts`).
- Testes focados da API em banco isolado `rm_live_check` (PostgreSQL local 5433, migrations aplicadas): `src/lib/courier-portal.test.ts` + `src/routes/courier-portal.integration.test.ts` — 12 testes, 12 passaram, 0 falharam. Cobre o hub SSE (frame, deduplicação de canais, cancelamento), aceite/status com GPS, e o fluxo SSE real: cliente (`track`), entregador (`panel`), restaurante (`live`) e central (`delivery`) recebem a localização atualizada; isolamento de outro restaurante (404) e token inválido (404).
- Testes de loja/acesso/guia em banco isolado `rm_live_check`: `src/routes/storefront.integration.test.ts` + `src/lib/access/access.test.ts` + `src/routes/access-enforcement.integration.test.ts` + `src/lib/guide/guide.test.ts` — 49 testes, 49 passaram, 0 falharam. O helper `call` de `apps/api/src/lib/access/test-fixtures.ts` deixou de esperar corpo de respostas `text/event-stream` (as rotas SSE não encerram resposta), permitindo que a varredura de todas as rotas valide o status das rotas de stream sem travar.
- Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json`, `apps/web/tsconfig.json`, `apps/admin/tsconfig.json` e `apps/site/tsconfig.json` — todos com saída 0.
- Builds: `npm run build --workspace apps/api` e `npm run build --workspace apps/web` — ambos concluíram sem erro.

## 10. Limitações e próximos passos

- O botão **Ver no mapa** abre o Google Maps em nova aba; não há mapa embutido (Google Maps JavaScript API exigiria chave e custos).
- O hub SSE é em memória por instância; em deploy com múltiplas réplicas é necessário pub/sub externo ou polling mais agressivo.
- O envio de GPS depende do navegador/aparelho permitir geolocalização em HTTPS (ou localhost em desenvolvimento). Em produção, use HTTPS.
- A localização só é considerada atual por 2 min; se o entregador ficar sem internet/GPS por mais tempo, o cliente deixa de ver o ponto até novo envio.
- Entregas criadas automaticamente por pedidos do cardápio online (`store-order.ts`) e cancelamentos de pedidos (`order-effects.ts`) dependem de recarga/evento; verificar se o evento de criação/atualização deve ser publicado também nesses fluxos caso o estabelecimento use apenas a Central de Delivery aberta sem recarregar.
- Testes de navegador/E2E com GPS real e EventSource no celular não foram executados nesta rodada (não verificado visualmente no navegador).

## 11. Inventário do escopo de entrega já existente

- **RM Delivery**: Central de Delivery (`/delivery`) com lista de entregas, criação/atribuição de entregador, mudança de status, despacho de pedidos, zonas/taxas, resumo e rotas sugeridas; tabelas `DeliveryJob`, `DeliveryZone`.
- **Entregadores**: cadastro/edição/desativação/exclusão em `/couriers`, relatório por entregador, valor por entrega e comissão; tabela `Courier`.
- **RM Entregador**: link seguro individual de 64 hex com expiração e revogação, painel público `/entregador/<token>` sem login, disponibilidade, aceite com GPS obrigatório, localização e status com GPS, histórico `CourierLocation`.
- **Acompanhamento do cliente**: link público `/acompanhar/<trackingToken>` (48 hex), status, entregador, localização recente e link para o Google Maps.
- **Integrações relacionadas**: pedidos do cardápio online criam `DeliveryJob` em `store-order.ts`; notificações de pedido/entregador em `whatsapp-order-notice.ts`/`order-effects.ts`; acesso protegido pelo catálogo de permissões (`operation.ts`); páginas públicas declaradas em `route-kinds.ts`.

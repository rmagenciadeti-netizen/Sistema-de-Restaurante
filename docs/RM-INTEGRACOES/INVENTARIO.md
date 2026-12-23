# RM Central de Integrações — Inventário de fornecedores e canais

> Levantamento real em 20/12/2026. "Adaptador" significa código no repositório que chama a API oficial. Nada aqui implica homologação.

## Rodada 9 — adaptadores reais implementados (21/12/2026)

Especificações oficiais arquivadas em `docs/RM-INTEGRACOES/vendor/`:

| Parceiro | Especificação obtida | Adaptador implementado | Arquivos |
| --- | --- | --- | --- |
| KEETA | `vendor/keeta-opendelivery-1.0.7.json` (OpenAPI oficial v1.0.7, 351 KB, baixada de api-docs.mykeeta.com em 21/12/2026) | **DIRECT completo**: OAuth `POST /oauth/token` (app_level_token; retry único em 401) assinado com `X-App-Signature` (HMAC-SHA256 do corpo, Base64); polling `GET /v1/events:polling` (204 = vazio) + acknowledgment `POST /v1/events/acknowledgment`; detalhes do pedido `GET /v1/orders/{id}` com descriptografia oficial dos campos `ENC_#` via `POST /v1/batchDecrypt`; ações `confirm`/`readyForPickup`/`requestCancellation`; merchant fulfill (dispatch/delivered) só quando `delivery.deliveredBy='MERCHANT'` e `sendDelivered`; webhooks oficiais implementados por nós: `POST /inbound/keeta/newEvent` (204) e `POST /inbound/keeta/authorization` (1301/1302) | `lib/marketplace-keeta.ts`, `lib/keeta-poll.ts`, `routes/keeta-webhook.ts` |
| Rappi | `vendor/rappi-orders-reference.md` (portal oficial dev-portal.rappi.com/pt, capturado em 21/12/2026) | **DIRECT completo**: token `POST {domain}/restaurants/auth/v1/token/login/integrations/` ({client_id, client_secret}; válido 1 semana) com header oficial `x-authorization: Bearer`; polling `GET /api/v2/restaurants-integrations-public-api/orders`; aceite oficial `PUT /orders/{id}/take/{cookingTime}`; pronto `POST /orders/{id}/ready-for-pickup` (máx. 3); webhooks `POST /inbound/rappi/events` com validação HMAC oficial `t=…,sign=…` (NEW_ORDER, ORDER_EVENT_CANCEL, PING); itens casados por `sku` | `lib/marketplace-rappi.ts`, `lib/rappi-poll.ts`, `routes/rappi-webhook.ts` |
| iFood | `developer.ifood.com.br` (Merchant API + Catalog v2.0) | Adaptador completo pré-existente (polling agendado, ack, confirmação, cancelamento, catálogo) | `lib/marketplace-ifood.ts`, `lib/ifood-poll.ts` |
| 99Food | developer-food.99app.com (DiDi Food Open Platform, SPA); aderente Open Delivery | Entrada pelo RM Connect Bridge; a API segue o MESMO padrão Open Delivery da KEETA — o adaptador genérico Open Delivery pode ser apontado para o 99Food assim que o credenciamento fornecer clientId/secret e o domínio base | Bridge + base pronta em `marketplace-keeta.ts` (baseUrl configurável por credencial) |
| Aiqfome, Delivery Direto, Anota AI, Delivery Manager, Helpness, Primavera, MT, Nova, Happy | Portais não acessíveis/API não publicada (verificação 21/12/2026) | Entrada pelo RM Connect Bridge + fluxo de credenciamento com canal oficial e requisitos reais | catálogo `requestChannel` |

## Rodada 8 — verificação oficial de documentação e correção QITA → KEETA (21/12/2026)

Fontes oficiais consultadas nesta rodada (data da verificação: 21/12/2026). Só entra aqui o que foi verificado de verdade; o que não respondeu fica como pendência declarada.

| Parceiro | Documentação oficial verificada | O que a fonte confirma | Pendência externa |
| --- | --- | --- | --- |
| KEETA | `https://api-docs.mykeeta.com/apis/opendelivery` (Keeta Open Delivery API, spec OpenAPI **v1.0.7**, download `opendelivery.json/.yaml`), `https://developers.mykeeta.com/` | Servidor de produção `https://open.mykeeta.com/api/open/opendelivery`; seções: Autenticação Merchant, Pedidos (Polling, Webhook, Order API, Merchant Fulfill), Autorização do Merchant (self-serve), Cálculo de Assinatura, Loja de Teste; fluxo oficial de credenciamento em 7 etapas: Developer Signup (retorno em até 5 dias úteis) → NDA → materiais (conta de desenvolvedor + loja de teste) → desenvolvimento (Basic/Order/Product/Store APIs) → SIT → registro de marca → UAT; aderência ao Open Delivery concluída (blog oficial do Open Delivery, 10/11/2025) | Developer Signup + NDA + SIT/UAT conduzidos pela Keeta (formulário no portal oficial) |
| 99Food | `https://developer-food.99app.com/pt-BR/home` (portal "DiDi Food · Open platform"), diretório `https://aderentes.opendelivery.com.br/`, blog Open Delivery | Portal aberto oficial existe (SPA — conteúdo técnico exige JS); aderência ao Open Delivery concluída junto com a Keeta (10/11/2025) | Credenciamento do estabelecimento/ERP junto ao 99Food/DiDi |
| Rappi | `https://dev-portal.rappi.com/pt/` | Portal oficial acessível com: Processo de Autenticação, Self-Onboarding, Administrar Cardápios, Administrar Pedidos, Administrar Disponibilidade, Eventos de Webhook, Referência da API (REST) | Programa de partners Rappi (contato/sponsor comercial + sandbox) |
| Delivery Much | `https://developer.deliverymuch.com.br/` | Portal de desenvolvedores oficial acessível (SPA) | Credenciamento + token de integração |
| iFood | `https://developer.ifood.com.br` (já implementado; polling real ativo) | Portal do Desenvolvedor; Merchant API e Catalog v2.0 em uso no adaptador | Webhooks oficiais do iFood (portal retornou 403 nas páginas de webhook nas rodadas 4–7; polling continua o mecanismo ativo) |
| Aiqfome | `https://developer.aiqfome.com/` → **403** na verificação de 21/12/2026 | Portal existe mas bloqueou o acesso automatizado | Credenciamento + acesso à documentação (canal comercial) |
| Anota AI | `https://anota.ai/` | Site institucional; sistema de pedidos por WhatsApp/cardápio digital; API pública de integração **não localizada** | Contato comercial + documentação de API |
| Delivery Direto | `https://deliverydireto.com.br/` | Plataforma própria (LWSA) com módulo pago "Conexão com seu sistema de caixa (Saipos, Colibri, Totvs Chef)"; API pública **não localizada** | Contratação do módulo + credenciais |
| Delivery Manager / Helpness / Primavera / MT Entregas / Nova / Happy | — | Nenhum portal público de API localizado nas verificações das rodadas 6–8 | Contato comercial + documentação oficial |

**Correção QITA → KEETA:** o catálogo carregava o parceiro `qita` ("QITA") como hub de entregas — nome incorreto. A verificação oficial confirma que a marca é **KEETA** (marketplace internacional do grupo Meituan) e que ela é um **canal de pedido com API própria** (Open Delivery), não um hub logístico. A migração `20261222010000_keeta_rename` renomeia as linhas existentes de `qita` para `keeta` preservando cadastro, credenciais e histórico (quando já existe uma linha `keeta` deliberada, a linha antiga é descartada sem merge cego dos segredos, que são lacrados por provedor).

## Identidade visual dos parceiros (rodadas 6, 8 e 9)

Arquivos de marca em `apps/web/public/brands/`, usados pelo `BrandMark` (`apps/web/components/integrations/brand-mark.tsx`) e mapeados em `PROVIDER_BRAND_IDENTITY` (`apps/web/lib/marketplace-credentials.ts`) e `BANK_INSTITUTIONS` (`apps/web/lib/banking.ts`). Data das verificações: 21/12/2026.

| Marca | Asset usado | Origem (verificada nesta data) |
| --- | --- | --- |
| iFood | `ifood.svg` (símbolo oficial, vermelho #EA1D2C) | Simple Icons (forma e cor oficiais extraídas do brand guide) |
| Aiqfome | `aiqfome.svg` (símbolo oficial, roxo #7A1FA2) | Simple Icons |
| Mercado Pago | `mercadopago.svg` (azul #00B1EA) | Simple Icons |
| SumUp | `sumup.svg` (preto #1E1C1C) | Simple Icons |
| PagSeguro | `pagseguro.svg` (amarelo #FFC801) | Simple Icons |
| Nubank | `nubank.svg` (roxo #820AD1) | Simple Icons |
| PicPay | `picpay.svg` (verde #21C25E) | Simple Icons |
| Rappi | `rappi.svg` (logo oficial colorido) | Wikimedia Commons — `File:Rappi logo.svg` (https://commons.wikimedia.org/wiki/File:Rappi_logo.svg) |
| Santander | `santander.svg` (logo oficial do Grupo Santander) | Wikimedia Commons — `File:Grupo Santander Logo.svg` (https://commons.wikimedia.org/wiki/File:Grupo_Santander_Logo.svg) |
| Bradesco | `bradesco.svg` (logo oficial) | Wikimedia Commons — `File:Banco Bradesco logo.svg` (https://commons.wikimedia.org/wiki/File:Banco_Bradesco_logo.svg) |
| Banco do Brasil | `bancodobrasil.svg` (logo oficial) | Wikimedia Commons — `File:Banco do Brasil Logo.svg` (https://commons.wikimedia.org/wiki/File:Banco_do_Brasil_Logo.svg) |
| Delivery Much, 99Food, Getnet | wordmark tipográfico sobre tile neutro (cor de marca confirmada usada apenas como faixa/acento) | assets oficiais INACESSÍVEIS na sessão (Simple Icons sem entrada — catálogo oficial baixado e conferido; Commons sob rate-limit 429 na busca) — substituir pelo arquivo oficial quando o press kit for acessível |
| Stone | `stone.svg` (logo oficial) | Wikimedia Commons — `File:Stone logo.svg` (título verificado no log da busca, data 21/12/2026) |
| Cielo, Rede, PagBank, InfinitePay | wordmark tipográfico neutro (sem cor/shape) | idem — nenhuma cor ou símbolo inventado |
| KEETA | wordmark tipográfico neutro | sites oficiais (mykeeta.com, developers.mykeeta.com) são SPAs sem asset estático acessível; Simple Icons sem entrada "keeta" — pendência: kit de imprensa oficial |
| Sicredi | `sicredi.svg` (logotipo oficial horizontal, verdes oficiais #146e37/#64c832 extraídos do próprio arquivo) | Wikimedia Commons — `File:Logotipo do Sicredi (2016).svg` (https://commons.wikimedia.org/wiki/File:Logotipo_do_Sicredi_(2016).svg), origem declarada do arquivo: `marca.sicredi.com.br/logo/` — verificado 21/12/2026 |
| Itaú | `itau.svg` (logomarca oficial vigente, laranja #FF6200) | Wikimedia Commons — `File:Itaú Unibanco logo 2023.svg` (https://commons.wikimedia.org/wiki/File:Itaú_Unibanco_logo_2023.svg; logomarca introduzida em 12/2023) — verificado 21/12/2026. O arquivo `Banco Itaú logo.svg` do mesmo repositório foi REJEITADO nesta verificação por usar a identidade antiga (azul #1a5493 + amarelo) — nada do logotipo desatualizado entra no produto |
| Sicoob, Caixa, C6 | wordmark tipográfico (cor pública quando confirmada) | 21/12/2026: Simple Icons CDN sondado (sicoob/caixa/c6bank → 404) e Commons conferido por `imageinfo` com variantes de nome — nenhum asset vigente localizado. Na Caixa, o único asset do Commons é o logo de 1997 (não é a versão vigente — rejeitado por desatualizado) |
| 99Food (DiDi Food), Delivery Much, KEETA, Delivery Direto, Anota AI, Delivery Manager | wordmark tipográfico fiel (identificado como wordmark) | 21/12/2026 (2ª verificação, sites oficiais): `developer-food.99app.com` e `developer.deliverymuch.com.br` são SPAs sem asset estático; `api-docs.mykeeta.com` documenta a API sem kit de marca; `deliverydireto.com.br` e `anota.ai` publicam site institucional sem press kit acessível; `deliverymanager.com.br` inacessível ao fetch. Pendência: press kit/imprensa de cada fornecedor |
| **Rodada 15 (22/12/2026, 3ª verificação)** | — | Simple Icons re-sondado (`didi`, `didifood`, `keeta` → 404) e Commons verificado (`DiDi_Food_logo.svg`, `99Food_logo.png` → inexistentes). Os wordmarks tipográficos permanecem, agora padronizados (duas linhas, cor de marca confirmada quando pública, sem monogramas em quadrados — o escopo veda letras posando de marca). O slug do 99Food no mapa de identidade foi corrigido para `99food` (a chave antiga `99` fazia o parceiro cair no fallback genérico de tile cinza com slug cru). Verificação automatizada do mapeamento de cada parceiro em `scripts/verify-integration-scope.mjs` (§2) e no teste de tela `app/integrations/page.test.mjs` |
| Sicoob, Rede, Getnet, PagBank, InfinitePay, C6 (2ª verificação) | wordmark tipográfico fiel | 21/12/2026: `sicoob.com.br`, `getnet.com.br` e `infinitepay.io` respondem com site institucional sem asset de marca para download; `userede.com.br` e `c6bank.com.br` retornam 403 ao fetch; `pagbank.uol.com.br` indisponível ao fetch. Pendência: portal de imprensa/brand center de cada instituição |
| Inter | `inter.svg` (logo oficial) | Wikimedia Commons — `File:Inter logo.svg` (título verificado no log da busca, data 21/12/2026) |
| BTG Pactual | `btg.svg` (logo oficial) | Wikimedia Commons — `File:BTG Pactual logo.svg` (título verificado no log da busca, data 21/12/2026) |
| **Rodada 18 (22/12/2026): artes oficiais completas fornecidas pelo proprietário** | `ifood.jpg` (iFood), `delivery-much.png` (Delivery Much — chapéu + wordmark), `keeta.jpg` (KEETA — amarelo/verde), `helpness.jpg` (Helpness — Logística e Mobilidade) | Arquivos enviados pelo proprietário e copiados para `apps/web/public/brands/`; mapeados em `PROVIDER_BRAND_IDENTITY` e `BRAND_TILES` com `art: true` (a arte colorida completa é desenhada inteira no tile — quadrado arredondado — em vez de glifo monocromático ou wordmark). `BrandMark` (cartões do Marketplace, chips do topo e catálogo RM Connect) e o cabeçalho do `partner-detail` respeitam `art`; teste `marketplace-credentials.test.mjs` exige o parceiro certo, o arquivo existente em `/public/brands` e o tile com a arte |

Regras aplicadas: nenhum logo inventado; nenhuma distorção (SVG oficial com `object-contain` em tile branco); parceiro sem API confirmada aparece como "A validar", nunca "Conectado". Os logos NÃO são prova de integração — o status real vem sempre da API (`/integrations`, `/payments/providers`).

## Marketplaces / delivery

| Fornecedor | Estado no código | Fonte oficial consultada | Pendência externa |
| --- | --- | --- | --- |
| iFood | Adaptador REAL de status/cancelamento **e sincronização de catálogo (Catalog v2.0: preço e disponibilidade por `externalCode`)** (`marketplace-ifood.ts`); entrada de pedidos via `POST /inbound/ifood/orders` (chave `rmint_`) — requer que o parceiro/ERP do restaurante envie; polling/webhook oficial do iFood não implementado | developer.ifood.com.br (llms.txt → create-app, request-access, order/endpoints, order/cancellation, order/events, catalog/endpoints) | App no Portal do Desenvolvedor (clientId/clientSecret + merchantId), aprovação da loja, homologação iFood |
| RM Connect (agregador próprio) | Adaptador real configurável por env (`RM_CONNECT_API_URL/TOKEN/WEBHOOK_TOKEN`); sem env → log de mock e nada enviado | — | Serviço RM Connect em operação |
| Rappi / Delivery Much / marketplaces regionais | **Nenhum adaptador** (a pasta órfã `src/` da raiz listava nomes, mas era código morto não integrado — removida) | — | Estudo de doc + credenciamento |
| Primavera Entregas / Help Entregas | **Nenhum adaptador** | — | Estudo de doc + contrato |

## Adquirentes / pagamentos

| Fornecedor | Estado no código | Fonte oficial consultada | Pendência externa |
| --- | --- | --- | --- |
| Cielo E-commerce | **Adaptador PIX real implementado** (`providers-cielo.ts`, provedor oficial "Cielo2"): criação do QR Code em `/1/sales`, consulta autenticada no host oficial de consultas (`apiquery…`), confirmação de pagamento somente por consulta (webhooks sem assinatura são sempre recusados); registro condicional a `CIELO_MERCHANT_ID/KEY`. Cartão de crédito/débito ainda não implementado (exige tokenização + homologação) | docs.cielo.com.br/ecommerce-cielo (llms.txt, onbording-api-ecommerce, criar-pagamento-credito, pix, pix-cielo, cielo2-gerar-qr-code-pix, consulta-cielo2, capturar-apos-autorizacao) | Afiliação/EC Cielo + credenciais. **Atenção oficial: o provedor Cielo2 (Pix) ainda NÃO tem sandbox** — os primeiros testes exigirão credenciais reais com valores baixos ou aguardar a liberação do sandbox |
| Cielo TEF/LIO (presencial) | **Nenhum adaptador TEF** (arquitetura pronta em `lib/tef/`) | — | Contrato + SDK/PinPad + certificação |
| Stone, Rede, GetNet, PagBank, Mercado Pago | **Nenhum adaptador** (nomes apenas na lista de dispositivos POS e texto de UI) | — | Estudo de doc + credenciamento |
| PIX direto (PSP) | **Nenhum adaptador de recebimento** (o PIX via Cielo E-commerce está coberto pelo adaptador acima) | — | Credenciamento PSP alternativo, se desejado |

## Bancos / Open Finance

| Fornecedor | Estado no código | Pendência externa |
| --- | --- | --- |
| Sicredi, Sicoob, Itaú, Bradesco, BB, Caixa, Santander, Inter, Nubank | **Nenhum adaptador.** Existe apenas `BankAccount` (cadastro contábil de contas, sem conexão bancária) | Enrollment no Diretório Open Finance (JWS/certificados ICP), contrato com cada instituição, approval de app no diretório |
| Open Finance (pagamento iniciado / conciliação) | **Nada implementado** | Diretório + RFC de participação + certificados de produção |

## Canais internos já integrados (sem fornecedor externo)

- Entrada de pedidos de marketplaces (`/inbound/:provider/orders`), webhooks RM Connect, TEF core com simulador dev-only, Focus NFe, SEFAZ direta, SMTP, IA (OpenAI/Anthropic/Gemini/Groq/OpenRouter/compatível), WhatsApp (Baileys + fila da API oficial).

## Migrações (estado verificado contra PostgreSQL real)

- Cadeia completa: **67 migrações**, todas aplicadas com sucesso em banco efêmero (incluindo `20261220000000_marketplace_provider_config` e o backfill `20261220000001_webhook_log_backfill`).
- Drift schema↔migrações: **zero** após o backfill (o `WebhookLog` não tinha migração — defeito pré-existente, mascarado pelo `db push` do deploy).

## Código removido nesta sessão (higiene)

- `src/` na raiz do repositório (JS solto, fora dos workspaces): `IntegrationsService.js` (salvava credenciais em **texto puro** no Supabase), `BankingIntegrations.js`, `MarketplaceIntegrations.js` — código morto de sessão anterior que estava rastreado no repositório (a remoção aparece como pendente no `git status`, `D`, e só entra no histórico quando houver autorização de commit). Nenhum arquivo do projeto real os importava. Risco de segurança removido.
- `teste-commit/README.md` (artefato de teste de sessão anterior; também rastreado — remoção pendente de commit).

## Rodada 19 — padrão bancário 100% PJ, logotipos recebidos e nome fantasia (22/12/2026)

- **Padrão PJ (RM Conexão Bancária):** o catálogo único (`apps/web/lib/banking.ts`) passou a carregar, por instituição, a modalidade **PJ** (padrão inicial obrigatório), o estado real do painel (dez estados — nenhuma instituição homologada; todas em "Aguardando credenciais PJ", exceto o Nubank, "Indisponível por limitação oficial"), os serviços PJ oficialmente documentados, o portal oficial de desenvolvedores e o requisito de credenciamento. O Inter do catálogo é **Inter Empresas** (a identificação Inter PF fica preservada à parte e não é usada como PJ). A tela ganhou o painel "Homologação PJ · padrão empresarial" (`#homologacao-pj`). Auditoria e bloqueios: `docs/RM-INTEGRACOES/BANCOS-PJ.md`, `HOMOLOGACOES.md` (linha dos bancos) e `BLOQUEIOS-EXTERNOS.md` §3. Sem credenciais PJ/certificado/liberação não há adaptador chamado nem homologação declarada.
- **Renderização premium dos logotipos:** componente compartilhado `apps/web/components/banking/institution-mark.tsx` (superfície escura com contorno dourado discreto, placa clara centralizada, `object-contain`, centralização exata, realce suave) usado na faixa de cartões, no catálogo, no seletor do cadastro de conta e no painel PJ — todos lendo `BANK_INSTITUTIONS`.
- **Logotipos oficiais — rodada 22 (22/12/2026): MOLDURA QUADRADA FIXA (1:1) para as 14 + padrão BrandMark (iFood/KEETA/Rappi/99Food).** A rodada 21 havia criado faixas 12:5 para Caixa/Inter/PagBank; a rodada 22 removeu esse layout (`logoLayout` eliminado) e voltou TODAS as molduras ao quadrado, ajustando a arte: 14 derivadas **quadradas 512×512 full-bleed** em `apps/web/public/brands/` geradas por `docs/RM-CONEXAO-BANCARIA/tratamento-logotipos.mjs` (sharp) a partir dos originais intactos em `logos-recebidos/` (SHA-256 provado em teste) — cantos brancos preenchidos com a cor da marca (Sicoob, Itaú, Nubank, C6), banners compostos no quadrado por recorte central sem cortar a marca (Caixa, PagBank), marca ampliada sobre a cor original (BTG, PicPay), branco próprio (Santander, Mercado Pago, Sicredi, Inter Empresas). `apps/web/lib/banking.ts` ganhou `markBg` (cor oficial da arte); `institution-mark.tsx` reproduz o `BrandMark art` do RM Connect (tile quadrado na cor da marca + `object-cover` + `clipPath: inset(0 round 22%)`, sem filtros/blends) e o `command-center` passou a usar o MESMO componente (tile local removido). Testes: `banking.test.mjs` (originais SHA-256, 14×512×512, `markBg`, sem `logoLayout`) e `banking/page.test.mjs` (tamanhos 1:1, sem retângulo, `object-cover` + clip 22%, reuso no command-center). Tabela por marca em `docs/RM-CONEXAO-BANCARIA/CATALOGO-LOGOTIPOS.md`. **Atualização (rodada 23, 22/12/2026):** nova arte do Inter Empresas recebida (`logos-recebidos/inter empresas.png`, fundo creme `#FFF9EF`) aplicada pelo mesmo procedimento — `inter-empresas-2.png` 512×512 com a marca 486×215 centralizada e `markBg` do Inter atualizado para `#FFF9EF`; as demais 13 derivadas não mudaram (o `inter.jpg` anterior segue preservado como histórico).
- **Logotipos oficiais recebidos (14 arquivos) — APLICADOS em 22/12/2026 (rodada 20):** originais preservados em `docs/RM-CONEXAO-BANCARIA/logos-recebidos/`; cópias **byte a byte** (SHA-256 idêntico) aplicadas em `apps/web/public/brands/` (`bb.png`, `bradesco.jpg`, `btg.png`, `c6.jpg`, `caixa.webp`, `inter-empresas-2.png`, `itau.png`, `mercado-pago.png`, `nubank.png`, `pagbank.jpg`, `picpay.png`, `santander.png`, `sicoob.jpg`, `sicredi.jpg`) e `BANK_INSTITUTIONS` aponta para elas; SVGs antigos órfãos removidos (`mercadopago.svg`, `nubank.svg`, `picpay.svg` ficaram porque o RM Connect ainda os usa). **Correção visual:** `institution-mark.tsx` passou a exibir a imagem original sobre placa **branca** com `object-contain object-center` e `filter: none`/`mix-blend-mode: normal` — fundo branco permanece branco (nada de filtro, blend, opacidade ou sombra sobre os pixels); `inter.jpg` recebido tem conteúdo PNG e foi aplicado como `.png` (mesmos bytes). Provas: teste byte a byte em `apps/web/lib/banking.test.mjs`, teste de fidelidade em `apps/web/app/banking/page.test.mjs` e conferência de pixels em screenshot real do componente (14/14 placas brancas). Detalhes em `docs/RM-CONEXAO-BANCARIA/CATALOGO-LOGOTIPOS.md`.
- **Cabeçalho "RM + nome fantasia":** `apps/web/lib/tenant-display.ts` + `shell-profile.ts` (nome fantasia de `settings.company.tradeName`) + `app-shell.tsx` (exibe "RM + nome fantasia"; nunca CNPJ/razão social; fallback para identificação comercial do próprio estabelecimento ou apenas "RM") e atualização imediata ao salvar a empresa (`use-settings.ts`). Testes: `tenant-display.test.mjs`, `shell-profile.test.mjs`, `banking.test.mjs`, `banking/page.test.mjs`.


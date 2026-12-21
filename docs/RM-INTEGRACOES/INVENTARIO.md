# RM Central de Integrações — Inventário de fornecedores e canais

> Levantamento real em 20/12/2026. "Adaptador" significa código no repositório que chama a API oficial. Nada aqui implica homologação.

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

## Identidade visual dos parceiros (rodadas 6 e 8)

Arquivos de marca em `apps/web/public/brands/`, usados pelo `BrandMark` (`apps/web/components/integrations/brand-mark.tsx`) e mapeados em `PROVIDER_BRAND_IDENTITY` (`apps/web/lib/marketplace-credentials.ts`):

| Marca | Asset usado | Origem |
| --- | --- | --- |
| iFood | `ifood.svg` (símbolo oficial, vermelho #EA1D2C) | Simple Icons (forma e cor oficiais extraídas do brand guide) |
| Aiqfome | `aiqfome.svg` (símbolo oficial, roxo #7A1FA2 — cor oficial confirmada pelo arquivo de marca do Simple Icons em 21/12/2026) | Simple Icons (rodada 8: substitui o wordmark com cor estimada da rodada 6 — a cor anterior #0EA5A0 era estimada e foi corrigida) |
| Mercado Pago | `mercadopago.svg` (azul #00B1EA) | idem |
| SumUp | `sumup.svg` (preto #1E1C1C) | idem |
| PagSeguro | `pagseguro.svg` (amarelo #FFC801) | idem |
| Nubank | `nubank.svg` (roxo #820AD1) | idem |
| PicPay | `picpay.svg` (verde #21C25E) | idem |
| Rappi, Delivery Much, 99Food, Getnet, Stone | wordmark tipográfico sobre tile neutro (cor de marca confirmada usada apenas como faixa/acento) | assets oficiais INACESSÍVEIS na sessão (rappi.com.br 403, 99app.com 429, stone.co SPA sem assets estáticos; Simple Icons: sem entrada para Rappi/99Food — verificado 21/12/2026) — substituir pelo arquivo oficial quando o press kit for acessível |
| Cielo, Rede, PagBank, InfinitePay | wordmark tipográfico neutro (sem cor/shape) | assets oficiais inacessíveis na sessão — nenhuma cor ou símbolo inventado |
| KEETA | wordmark tipográfico neutro | sites oficiais (mykeeta.com, developers.mykeeta.com) são SPAs sem asset estático acessível; Simple Icons sem entrada "keeta" (21/12/2026) — pendência: kit de imprensa oficial |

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

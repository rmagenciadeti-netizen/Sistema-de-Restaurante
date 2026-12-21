# RM Central de Integrações — Inventário de fornecedores e canais

> Levantamento real em 20/12/2026. "Adaptador" significa código no repositório que chama a API oficial. Nada aqui implica homologação.

## Identidade visual dos parceiros (rodada 6)

Arquivos de marca em `apps/web/public/brands/`, usados pelo `BrandMark` (`apps/web/components/integrations/brand-mark.tsx`) e mapeados em `PROVIDER_BRAND_IDENTITY` (`apps/web/lib/marketplace-credentials.ts`):

| Marca | Asset usado | Origem |
| --- | --- | --- |
| iFood | `ifood.svg` (símbolo oficial, vermelho #EA1D2C) | Simple Icons (forma e cor oficiais extraídas do brand guide) |
| Mercado Pago | `mercadopago.svg` (azul #00B1EA) | idem |
| SumUp | `sumup.svg` (preto #1E1C1C) | idem |
| PagSeguro | `pagseguro.svg` (amarelo #FFC801) | idem |
| Nubank | `nubank.svg` (roxo #820AD1) | idem |
| PicPay | `picpay.svg` (verde #21C25E) | idem |
| Rappi, Delivery Much, 99Food, Getnet, Stone | wordmark tipográfico sobre tile neutro (cor de marca confirmada usada apenas como faixa/acento) | assets oficiais INACESSÍVEIS na sessão (rappi.com.br 403, 99app.com 429, stone.co SPA sem assets estáticos) — substituir pelo arquivo oficial quando o press kit for acessível |
| Cielo, Rede, PagBank, InfinitePay | wordmark tipográfico neutro (sem cor/shape) | assets oficiais inacessíveis na sessão — nenhuma cor ou símbolo inventado |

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

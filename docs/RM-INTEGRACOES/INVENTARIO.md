# RM Central de Integrações — Inventário de fornecedores e canais

> Levantamento real em 20/12/2026. "Adaptador" significa código no repositório que chama a API oficial. Nada aqui implica homologação.

## Marketplaces / delivery

| Fornecedor | Estado no código | Fonte oficial consultada | Pendência externa |
| --- | --- | --- | --- |
| iFood | Adaptador de status/cancelamento REAL (`marketplace-ifood.ts`); entrada de pedidos via `POST /inbound/ifood/orders` (chave `rmint_`) — requer que o parceiro/ERP do restaurante envie; polling/webhook oficial do iFood não implementado | developer.ifood.com.br (llms.txt → create-app, request-access, order/endpoints, order/cancellation, order/events) | App no Portal do Desenvolvedor (clientId/clientSecret), aprovação da loja, homologação iFood |
| RM Connect (agregador próprio) | Adaptador real configurável por env (`RM_CONNECT_API_URL/TOKEN/WEBHOOK_TOKEN`); sem env → log de mock e nada enviado | — | Serviço RM Connect em operação |
| Rappi / Delivery Much / marketplaces regionais | **Nenhum adaptador** (a pasta órfã `src/` da raiz listava nomes, mas era código morto não integrado — removida) | — | Estudo de doc + credenciamento |
| Primavera Entregas / Help Entregas | **Nenhum adaptador** | — | Estudo de doc + contrato |

## Adquirentes / pagamentos

| Fornecedor | Estado no código | Fonte oficial consultada | Pendência externa |
| --- | --- | --- | --- |
| Cielo E-commerce | Documentação oficial verificada (URLs, payload, sandbox, credenciais MerchantId/MerchantKey); adaptador `PaymentProvider` **não implementado nesta sessão** — ver PROGRESSO/HOMOLOGACOES | docs.cielo.com.br/ecommerce-cielo (llms.txt, onbording-api-ecommerce, criar-pagamento-credito, pix) | Afiliação/EC Cielo + credenciais sandbox/produção |
| Cielo TEF/LIO (presencial) | **Nenhum adaptador TEF** (arquitetura pronta em `lib/tef/`) | — | Contrato + SDK/PinPad + certificação |
| Stone, Rede, GetNet, PagBank, Mercado Pago | **Nenhum adaptador** (nomes apenas na lista de dispositivos POS e texto de UI) | — | Estudo de doc + credenciamento |
| PIX direto (PSP) | **Nenhum adaptador de recebimento** (a maquininha/TEF cobre PIX cartão; PIX via PSP bancário depende de Open Finance/credenciamento) | — | Credenciamento PSP |

## Bancos / Open Finance

| Fornecedor | Estado no código | Pendência externa |
| --- | --- | --- |
| Sicredi, Sicoob, Itaú, Bradesco, BB, Caixa, Santander, Inter, Nubank | **Nenhum adaptador.** Existe apenas `BankAccount` (cadastro contábil de contas, sem conexão bancária) | Enrollment no Diretório Open Finance (JWS/certificados ICP), contrato com cada instituição, approval de app no diretório |
| Open Finance (pagamento iniciado / conciliação) | **Nada implementado** | Diretório + RFC de participação + certificados de produção |

## Canais internos já integrados (sem fornecedor externo)

- Entrada de pedidos de marketplaces (`/inbound/:provider/orders`), webhooks RM Connect, TEF core com simulador dev-only, Focus NFe, SEFAZ direta, SMTP, IA (OpenAI/Anthropic/Gemini/Groq/OpenRouter/compatível), WhatsApp (Baileys + fila da API oficial).

## Código removido nesta sessão (higiene)

- `src/` na raiz do repositório (JS solto, fora dos workspaces): `IntegrationsService.js` (salvava credenciais em **texto puro** no Supabase), `BankingIntegrations.js`, `MarketplaceIntegrations.js` — código morto de sessão anterior que estava rastreado no repositório (a remoção aparece como pendente no `git status`, `D`, e só entra no histórico quando houver autorização de commit). Nenhum arquivo do projeto real os importava. Risco de segurança removido.
- `teste-commit/README.md` (artefato de teste de sessão anterior; também rastreado — remoção pendente de commit).

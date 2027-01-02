# Mapa de Integrações — RM Restaurant Evolution 2027

Auditoria das integrações existentes no repositório `Sistema-de-Restaurante` (branch `main`, `HEAD` `04515c66a6a7aa373a6dd1279878cabcbc9e6f99`), em 02/01/2027.

> **Como ler:** "implementado no código" significa que existe adaptador/serviço/rota. Isso **não** significa que esteja configurado com credenciais reais, homologado pelo parceiro ou funcionando em produção. Nenhuma credencial, homologação ou chamada autenticada a terceiros foi executada nesta auditoria. Nomes de variáveis de ambiente são citados sem valores.

---

## 1. Resumo por categoria

| Categoria | Integração | Situação no código | Configurada/homologada? | Produção? |
|---|---|---|---|---|
| Delivery/Marketplace | iFood | Adaptador direto (Merchant API): polling, pedidos, confirmação, cancelamento | Depende de credenciais por empresa (seladas). Não verificado nesta auditoria | Não verificado |
| Delivery/Marketplace | Keeta | Adaptador direto Open Delivery (spec v1.0.7): polling, webhook, ações, entrega própria | Depende de credenciamento Keeta (signup/NDA/SIT/UAT). Não verificado | Não verificado |
| Delivery/Marketplace | Rappi | Adaptador direto Restaurants Public API: polling, take/reject/ready, webhooks assinados | Depende de credenciais/parceria Rappi. Não verificado | Não verificado |
| Delivery/Marketplace | 99Food | Modo BRIDGE no catálogo; sem adaptador direto; pedidos pelo RM Connect Bridge (`/inbound`) | Credenciamento parceiro pendente | Não verificado |
| Delivery/Marketplace | Delivery Much | Modo BRIDGE; envio de status aguarda contrato de API | Pendente de contrato/credenciais | Não verificado |
| Delivery/Marketplace | AiQFome | Modo BRIDGE; sem documentação/credenciamento | Pendente | Não verificado |
| Delivery/Marketplace | Delivery Direto, Anota AI | Modo BRIDGE; API direta pendente | Pendente | Não verificado |
| Delivery/Hub | Delivery Manager | Modo BRIDGE; capacidades despacho/rastreio | Depende de contrato de API | Não verificado |
| Delivery/Hub | Helpness, Primavera, MT Entregas, Nova, Happy | Modo PENDING_PARTNER; sem API pública localizada | Depende do fornecedor | Não |
| Comunicação | WhatsApp Web (QR) | Implementado via Baileys, sessões persistidas no banco, eleição de líder no worker | Requer pareamento QR; houve erro histórico de DNS em produção (`web.whatsapp.com`) em 31/12/2026 | Não verificado |
| Comunicação | WhatsApp Cloud API | Outbox e envio quando `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATES` configurados | Depende de credenciais Meta. Não verificado | Não verificado |
| Comunicação | E-mail (SMTP) | `smtpEmailProviderFromEnv` registrado no worker/API | Depende de credenciais SMTP | Não verificado |
| Comunicação | Notificações/Webhooks de saída | Rotas `/webhooks`, `/api-credentials`; modelos `WebhookEndpoint`, `WebhookDelivery` | Implementado no código; entrega real não verificada | Não verificado |
| Bancário/Financeiro | RM Conexão Bancária (multi-bancos) | Catálogo de credenciamento por banco, certificado A1/PJ como upload selado (`BankCredentialFile`), teste real de conexão | Credenciais por empresa/cliente não verificadas | Não verificado |
| Bancário/Financeiro | DDA/Boleto | Modelos `DdaBoleto`, `BankAccount`, rotas `bank-reconciliation` (2) e `rm-connect` (31) | Depende de credenciais dos bancos | Não verificado |
| Bancário/Financeiro | Pagamentos do site comercial | Asaas marcado `implemented: true` (Pix, boleto, cartão, webhook); FBank, Sicredi, Banco do Brasil, Cora, Inter `implemented: false`; provedor Celcoin/Inter listado conforme `site-defaults.ts` | Depende de API key/token de webhook | Não verificado |
| Pagamentos PDV | Cielo E-commerce API 3.0 | Registrado apenas quando há MerchantId/MerchantKey (`createCieloProviderFromEnv`); sem credenciais `POST /payments/charges` responde 501 | Depende de credenciais | Não verificado |
| Pagamentos PDV/terminal | TEF | **Nenhum provedor TEF real no código**; só simulador explícito em desenvolvimento (`TEF_ENABLE_SIMULATOR=true` e `NODE_ENV!==production`). Modelos `TefProviderConfig`, `TefTransaction`, `TefEvent`; 13 rotas `/tef` | Não homologado; exige SDK/contrato do adquirente | Não |
| Fiscal | Focus NFe | Registrado por padrão (desligável com `FISCAL_FOCUSNFE_DISABLED=true`); cada empresa habilita com token próprio | Depende de token por empresa | Não verificado |
| Fiscal | SEFAZ direto | `SefazProvider` registrado; assina com certificado A1 da empresa e fala com webservices oficiais (mTLS) | Depende de certificado A1 e homologação SEFAZ | Não verificado |
| Impressão | Agente de impressão | `apps/print-agent/src/agent.js`; rotas `print-agent` (3) e `printing` (13); modelos `Printer`, `PrintAgent`, `PrintJob`; autenticação própria 1500/15 min | Não testado em impressora física nesta auditoria | Não verificado |
| IA | RM Inteligente / Assistente / Super IA / AI Core | Rotas `/ai` (14), `/assistant` (1), `/platform/ai` (4), `/platform/ai-core` (37); `ai-provider.ts`, `lib/ai/`, `lib/ai-core/`, `lib/assistant/` | Depende de provedor/chave de IA; endpoints e custos não verificados | Não verificado |
| Entrega ao cliente | Rastreamento e mapa | SSE (`live-events.ts`, `courier-live.ts`) + link Google Maps no acompanhamento; sem roteirizador próprio | Funciona no código; não testado em dispositivo/GPS real | Não verificado |
| API aberta | Open API + credenciais | Rotas `open-api` (15), `api-credentials` (7); modelos `ApiCredential`, `ApiRequestLog` | Implementado no código | Não verificado |
| Migração de dados | Smart Migration | Rotas `migrations` (27); modelos `MigrationSession/File/Backup/Record/Event/MappingTemplate` | Implementado no código | Não verificado |
| Site comercial | Site + checkout | Rotas `site` (15), `site-admin` (59); modelos `SitePage`, `SiteSetting`, `SiteMedia`, `CommercialCheckout`, `PaymentProviderConfig`, `GatewayCharge/WebhookEvent`, `PlanPublication` | Implementado no código | Não verificado |

---

## 2. Detalhamento por integração

### 2.1 Marketplaces e delivery

**Registro central:** `apps/api/src/providers.config.ts` registra `RmConnectProvider`, `IfoodProvider`, `KeetaProvider`, `RappiProvider` em `marketplaceProviders`.

| Item | Caminhos e observações |
|---|---|
| Catálogo de parceiros e modos | `apps/api/src/lib/marketplace-provider-config.ts` — `SUPPORTED_MARKETPLACE_PROVIDERS`: `ifood`, `99food`, `rappi`, `delivery-much`, `keeta`, `aiqfome`, `delivery-direto`, `anota-ai`, `delivery-manager`, `helpness`, `primavera`, `mt-entregas`, `nova`, `happy`. Modos: `DIRECT` (iFood, Keeta, Rappi), `BRIDGE` (99Food, Delivery Much, AiQFome, Delivery Direto, Anota AI, Delivery Manager), `PENDING_PARTNER` (Helpness, Primavera, MT Entregas, Nova, Happy). Credenciais por empresa seladas com AES-256-GCM (`secret-box`). |
| iFood | `apps/api/src/lib/marketplace-ifood.ts`, `apps/api/src/lib/ifood-poll.ts`; rotas `integrations` (20) e `ifood` via webhooks/worker; modelos `MarketplaceProviderConfig`, `IfoodSyncRun`, `ExternalOrder`, `Integration`. Requer app no Portal do Desenvolvedor iFood (clientId/clientSecret), merchantId e aprovação da loja. |
| Keeta | `apps/api/src/lib/marketplace-keeta.ts`; rota `apps/api/src/routes/keeta-webhook.ts` (2); worker com `KEETA_POLL_INTERVAL_MS`. Requer credenciamento Keeta (signup, NDA, loja de teste, SIT, UAT). |
| Rappi | `apps/api/src/lib/marketplace-rappi.ts`; rota `apps/api/src/routes/rappi-webhook.ts` (1). Requer parceria comercial Rappi e credenciais/sandbox. |
| RM Connect / Bridge | `apps/api/src/lib/marketplace-rm-connect.ts`; rotas `rm-connect` (31), `integrations` (20), `inbound` (`/inbound/:source/orders|webhook`), `partner-sync`; modelos `PartnerSetup`, `PartnerSyncRun`, `Integration`, `ExternalOrder`, `MarketplaceProviderConfig`. Env `RM_CONNECT_*`. |
| 99Food | Sem adaptador direto; entra por BRIDGE até credenciamento. |
| Pendências | Credenciamento/credenciais de cada parceiro, testes de sandbox e homologação de produção. Não há evidência de chamadas reais nesta auditoria. |

### 2.2 Comunicação (WhatsApp, e-mail, notificações, webhooks)

| Item | Caminhos e observações |
|---|---|
| WhatsApp (rotas) | `apps/api/src/routes/whatsapp.ts` (28) e `apps/api/src/routes/wa-comunicacao.ts` (43) montadas em `/api/v1/whatsapp` e `/api/v1/whatsapp/comunicacao`. |
| Sessões QR | Worker `apps/api/src/worker.ts`, biblioteca Baileys; tabelas `WhatsappSession`, `WhatsappAuthKey`, `WhatsappManager` (eleição de líder), `WhatsappConversation`, `WhatsappChatMessage`, `WhatsappAutoMessage`, `WhatsappAgentAction`, `WhatsappKnowledge`, `WhatsappUnanswered`. |
| WhatsApp Cloud API | Outbox no worker; variáveis `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATES`. Tabela `WhatsappMessage` (22 campos, outbox/TTL `EXPIRED`). |
| Agente/Vendedor IA no WhatsApp | `lib/` do agente (`whatsapp-agent/numbers.ts`, `local.ts` citados nas convenções do repo), rotas de agente e pipeline. Requer IA configurada e sessão ativa. |
| Marketing/Campanhas | `apps/api/src/lib/` marketing, rotas `promotions` (4), `category-schedules` (2); tabelas `MarketingCampaign`, `MarketingPromotion`, `MarketingTemplate`, `MarketingCampaignEvent`, `WhatsappMessage`. Envio real depende de canal WhatsApp/SMTP configurado. |
| E-mail | `apps/api/src/lib/smtp-email.ts` (`smtpEmailProviderFromEnv`), registrado em `providers.config.ts`; usado em recuperação de senha, convites e relatórios agendados (`ReportSchedule`, `ReportRecipient`). Variáveis `SMTP_*`. |
| Webhooks de saída | Rotas `apps/api/src/routes/webhooks.ts` (9), `api-credentials.ts` (7); modelos `WebhookEndpoint`, `WebhookDelivery`, `ApiCredential`, `ApiRequestLog`, `WebhookLog`. Assinatura/entrega real não verificada. |
| Notificações internas | Rota `notifications.ts` (5), modelo `Notification`; alertas em `alerts.ts` (1). |

### 2.3 Bancário e financeiro

| Item | Caminhos e observações |
|---|---|
| RM Bancário (ui) | Tela `/banking` (app web); rotas `apps/api/src/routes/rm-connect.ts` (31), `bank-reconciliation.ts` (2), `financial.ts` (12), `payments.ts` (6). |
| Credenciamento por banco | Documento `docs/RM-CONEXAO-BANCARIA/CREDENCIAMENTO-POR-BANCO.md`; catálogo em `apps/api/src/lib/bank-credentials.ts` e `bank-credential-files.ts`. Instituições listadas: Sicredi, Sicoob, Banco do Brasil, Caixa, Itaú, Bradesco, Santander, Inter Empresas, C6 Bank, BTG Pactual, Cresol, Mercado Pago, PagBank, PicPay Empresas (conforme documento). |
| Segurança de credenciais | Valores selados com `secret-box` por `tenantId`/instituição/serviço/ambiente; certificado A1 `.pfx/.p12` (até 512 KB) em `BankCredentialFile` selado (AES-256-GCM), validado (PKCS#12, senha, par chave/cert, validade, titular, CNPJ, ICP-Brasil), nunca em texto/resposta/log/auditoria. Substituir exige `replace: true` (409 caso contrário). |
| Teste de conexão | "Testar conexão real" faz chamada autenticada (OAuth2/basic/mTLS ou Bearer/`x-seller-token`); só marca aceito com evidência; alteração de credencial invalida o teste. |
| DDA/Boleto/Contas | Modelos `BankAccount`, `DdaBoleto` (33 campos), `BankConnection`, `BankProviderConfig`, `BankOperationAccount`, `BankCredentialFile`; `lib/dda.ts`, `lib/bank-statement.ts`. |
| Pagamentos do site comercial | `apps/api/src/lib/site-defaults.ts` — provedores: `ASAAS` (`implemented: true`; Pix, boleto, cartão, webhook `https://<api>/api/v1/site/webhooks/asaas`, campos `apiKey` e `webhookToken`), e `FBANK`, `SICREDI`, `BANCO_DO_BRASIL`, `CORA`, `INTER` com `implemented: false` (estrutura pronta, aguardam credenciais/homologação). Modelos `PaymentProviderConfig`, `PaymentProviderLog`, `GatewayCharge`, `GatewayWebhookEvent`, `CommercialCheckout`. |
| Cielo E-commerce (PDV/API) | `apps/api/src/lib/providers-cielo.ts` (`createCieloProviderFromEnv`) registrado só com MerchantId/MerchantKey; sem credenciais `POST /payments/charges` responde 501. |
| TEF | **Não há provedor TEF real.** `apps/api/src/providers.config.ts` registra apenas `createMockAdapter()` quando `TEF_ENABLE_SIMULATOR=true` e `NODE_ENV!==production`, explicitamente "simulator is only for development". Rotas `tef.ts` (13), modelos `TefProviderConfig`, `TefTransaction`, `TefEvent`. Integração real exige SDK/API do adquirente, credenciais, contrato e homologação. |
| Open Finance | Não foi encontrado adaptador próprio de Open Finance no código; iniciação Pix/consulta e conciliação dependem dos bancos/RM Connect. |

### 2.4 Fiscal

| Item | Caminhos e observações |
|---|---|
| Rotas | `apps/api/src/routes/fiscal.ts` (31), `fiscal-registry.ts` (19), `tax-rules.ts` (7). |
| Adaptadores | `apps/api/src/lib/fiscal-focus.ts` (`FocusNfeProvider`, registrado por padrão se `FISCAL_FOCUSNFE_DISABLED !== 'true'`; token por empresa), `apps/api/src/lib/fiscal-sefaz.ts` (`SefazProvider`, sempre registrado; assinatura A1 e mTLS com webservices SEFAZ). |
| Serviços | `fiscal-service.ts`, `fiscal-config.ts`, `fiscal-certificate.ts`, `fiscal-cfop.ts`, `fiscal-numbering.ts`, `fiscal-uf.ts`, `fiscal-uf-table.ts`, `fiscal-uf-endpoints.ts`, `icp-brasil-roots.ts`. |
| Modelos | `FiscalDocument` (30 campos), `FiscalNumbering`, `FiscalSettings`, `FiscalUnitConfig`, `FiscalEvent`, `FiscalContingency`, `OperationNature`, `CstCorrelation`, `ReceivedInvoice`, `TaxRule` (40 campos). |
| Tipos | NF-e, NFC-e (QR Code/recibo), NFS-e, contingência, XML/DANFE conforme rotas e serviços. |
| Pendência | Certificado digital A1 e CSC por empresa/unidade, homologação SEFAZ e token Focus NFe. Emissão real não verificada. |

### 2.5 Outras integrações

| Item | Caminhos e observações |
|---|---|
| Impressoras/PDV | `apps/print-agent/src/agent.js`; rotas `printing.ts` (13), `print-agent.ts` (3), `pos-terminal.ts` (5); modelos `Printer`, `PrintAgent`, `PrintJob`, `PosDevice`; opções de impressora Windows na migration `20261117160000_windows_printers`. Não testado com hardware. |
| Balanças | Não foi localizada rota/adaptador específico de balança nesta leitura; a rota `scale.ts` (4) refere-se a simulador de escala/negócio (ver relatório geral), não a balança física. |
| Inteligência Artificial | `apps/api/src/lib/ai-provider.ts`, `apps/api/src/lib/ai/domains.ts`, `tools.ts`, `apps/api/src/lib/ai-core/` (`connections.ts` corrigido: `reactivate` só marca `CONNECTED` após probe aprovado; `provisioning.ts` revalida licença a cada chamada), `apps/api/src/lib/assistant/`; rotas `ai.ts` (14), `assistant.ts` (1), `platform-ai.ts` (4), `ai-core.ts` (37); modelos `AiUsageEvent`, `AiConversation`, `AiMessage`, `PlatformAiConfig`, `AiCoreConnection`, `AiCoreConnectionEvent`, `AiCoreServer`, `AiCoreAgent`, `AiCoreAgentVersion`, `AiCoreAgentMemory`, `AiCoreAgentRun`, `AiCoreKnowledge`, `AiCoreProvisioning`. Provedor/modelo exatos não foram confirmados nesta rodada; credenciais e custos não verificados. |
| API aberta | `open-api.ts` (15), `api-credentials.ts` (7), `webhooks.ts` (9); modelos `ApiCredential`, `ApiRequestLog`, `WebhookEndpoint`, `WebhookDelivery`. |
| Site comercial e Vercel | `apps/site/src/app/api/site/[...path]/route.ts` e `apps/site/src/lib/site-api.ts` encaminham para a API; `apps/api/src/routes/site.ts` (15), `site-admin.ts` (59), `commercial.ts` (16), `commercial-billing.ts` (9), `commercial-reports.ts` (2), `public-contracts.ts` (5). |
| Entrega em tempo real | SSE `apps/api/src/lib/live-events.ts`, `courier-live.ts`; rotas `courier-portal.ts` (8), `couriers.ts` (9), `delivery.ts` (11); telas `/entregador/[token]`, `/acompanhar/[token]`, `/delivery`, `/couriers`; mapa via link Google Maps no acompanhamento. Sem provedor de mapas/roteirização pago no código. |
| CNPJ/BrasilAPI | `apps/api/src/lib/cnpj-lookup.ts`, `cnpj.ts`; hosts permitidos `brasilapi.com.br`, `publica.cnpj.ws` na política de rede; chamadas reais não verificadas nesta auditoria. |

---

## 3. Perfis de credenciais e variáveis de ambiente (nomes apenas)

- **Marketplaces:** credenciais por empresa seladas no banco via rotas de integração (ex.: `PUT /integrations/marketplace/ifood/credentials`); RM Connect usa `RM_CONNECT_*`; polling por `IFOOD_POLL_INTERVAL_MS`, `KEETA_POLL_INTERVAL_MS`, `RAPPI_POLL_INTERVAL_MS`.
- **WhatsApp:** `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATES`.
- **E-mail:** `SMTP_*`.
- **Fiscal:** token Focus NFe por empresa; `FISCAL_FOCUSNFE_DISABLED`; certificado A1/CSC por empresa/unidade.
- **Pagamentos:** `ASAAS` (apiKey/webhookToken por configuração do site); Cielo por MerchantId/MerchantKey (`providers-cielo.ts`).
- **TEF:** `TEF_ENABLE_SIMULATOR` (somente desenvolvimento).
- **Banco:** OAuth2/token/certificado A1 conforme banco, por ambiente homologação/produção.
- **IA:** chave do provedor configurada em `PlatformAiConfig`/AI Core ou variável de ambiente (valor não lido).

---

## 4. Conclusão de homologação

Nenhuma integração foi homologada ou testada contra o sistema externo real nesta auditoria. O que se pode afirmar com evidência de código:

1. **Implementadas com adaptador real:** iFood, Keeta, Rappi (marketplaces); Focus NFe e SEFAZ (fiscal); Asaas (pagamento do site); Cielo (somente quando credenciada); SMTP; WhatsApp Web (Baileys) e WhatsApp Cloud API (outbox); RM Connect/Bridge; agentes de IA (dependem de provedor).
2. **Parciais/ponte:** 99Food, Delivery Much, AiQFome, Delivery Direto, Anota AI, Delivery Manager (BRIDGE); FBank, Sicredi, Banco do Brasil, Cora, Inter no pagamento do site (`implemented: false`).
3. **Sem adaptador real:** TEF (apenas simulador de desenvolvimento); Helpness, Primavera, MT Entregas, Nova, Happy (PENDING_PARTNER); balanças físicas.
4. **Dependem exclusivamente de ação externa:** credenciais, certificados, homologação junto ao parceiro/banco/SEFAZ e infraestrutura de rede permitindo os hosts externos.

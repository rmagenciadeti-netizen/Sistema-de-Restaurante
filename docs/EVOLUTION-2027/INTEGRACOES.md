# RM Restaurant Evolution 2027 — Integrações

Resumo do estado real em 01/01/2027. O detalhe por fornecedor, com o que falta do proprietário, está em `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`; o credenciamento bancário por instituição em `docs/RM-CONEXAO-BANCARIA/CREDENCIAMENTO-POR-BANCO.md`.

## Marketplaces
| Integração | Código no repositório | Situação |
| --- | --- | --- |
| iFood | `marketplace-ifood.ts`, `ifood-poll.ts` | Adaptador real e polling agendado pelo worker; credenciamento no portal do desenvolvedor e `merchantId` dependem do proprietário. Webhook não implementado (documentação oficial bloqueada com 403). |
| Keeta (Open Delivery) | `marketplace-keeta.ts`, `keeta-poll.ts`, `keeta-webhook.ts` | Adaptador completo da spec (OAuth, polling, webhooks `/inbound/keeta/*`, descriptografia); homologação depende do fluxo de credenciamento da Keeta. |
| Rappi | `marketplace-rappi.ts`, `rappi-poll.ts`, `rappi-webhook.ts` | Adaptador completo (polling, aceite, pronto, webhooks com HMAC); credenciamento de parceiro depende da Rappi. Cancelamento pós-aceite não existe na API pública. |
| 99Food | citado em `marketplace-provider-config.ts` | Sem adaptador implementado. |

## Bancos e RM Connect
- Catálogo único em modalidade PJ; nenhum adaptador é chamado sem credenciais PJ; Nubank não tem API PJ pública.
- Certificados A1 ficam cifrados em `BankCredentialFile` (substituição exige `replace: true`).
- Inter Empresas, Sicredi, PicPay, Credsol e demais instituições dependem de conta PJ, credenciais e certificado ICP-Brasil A1 (ver `BANCOS-PJ.md`).

## Fiscal
- `fiscal.ts`, `fiscal-sefaz.ts`, `fiscal-focus.ts`, `nfe-builder.ts`, `fiscal-certificate.ts`, `fiscal-numbering.ts`, `fiscal-uf.ts`.
- Certificado A1 (PFX/P12) e senha vêm do cadastro fiscal cifrado; QR Code 2.0/3.0 com CSC e ID CSC (`fiscal-sefaz.test.ts` cobre escolha de versão).
- Emissão real em homologação/produção depende do certificado e do credenciamento SEFAZ do estabelecimento.

## WhatsApp
- Envio e recebimento pela sessão gerenciada pela API (`whatsapp.ts`, outbox de `WhatsappMessage`, status com TTL `EXPIRED` para mensagens não entregues).
- RM Vendedor IA e atendimento automático vivem em `apps/api/src/lib/whatsapp-agent/` e `lib/ai-core/catalog.ts` (`vendedor`, `atendente`, `marketing`, `financeiro`, `vendas`, `estoque`).

## Maquininhas / TEF
- Core TEF com aprovação validada, NSU único, estorno e conciliação; credenciais e contratos por adquirente (Cielo, Stone, Rede, GetNet, PagSeguro) dependem de afiliação.

## Equipamentos
- **Balanças**: existe apenas a leitura por código de barras (`settings.scale`, rota `scale.ts`). Protocolos seriais/TCP/USB de fabricantes (Filizola, Toledo, Urano etc.) não foram implementados nem auditados sem o equipamento.
- **Robô JIMI**: nenhuma integração ou auditoria de SDK/API. Bloqueado até o proprietário informar modelo exato, fabricante e documentação.

## Regra de registro
Uma integração só sai de "bloqueada externamente" com evidência (print do portal, e-mail de aprovação ou documento de credenciamento) registrada em `docs/RM-INTEGRACOES/HOMOLOGACOES.md`.

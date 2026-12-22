# RM Central de Integrações — Modelos de solicitação de credenciamento

> Modelos PRONTOS para envio pelo responsável (nada é enviado automaticamente pelo sistema — a autorização é humana). Preencha os campos `{{...}}` antes de enviar. Nunca inclua segredos, chaves ou senhas nestas solicitações.

## Dados técnicos do RM Agência de TI (comuns a todas as solicitações)

| Campo | Valor |
| --- | --- |
| Empresa/Software | RM Restaurant SaaS — RM Agência de TI |
| E-mail técnico | `{{e-mail da RM Agência de TI}}` |
| Telefone | `{{telefone da RM}}` |
| CNPJ da software house | `{{CNPJ da RM Agência de TI}}` |
| Estabelecimento (loja) | `{{razão social}}` — CNPJ `{{CNPJ do estabelecimento}}` |
| URL de produção (API) | `{{https://rm-restaurant-api.onrender.com/api/v1}}` |
| URL do estabelecimento (web) | `{{https://…}}` (Vercel) |
| Ambiente de homologação | `{{URL de staging}}` (quando existir) |
| Stack | Node.js 22, Express, PostgreSQL (Supabase), Next.js |
| Suporte a webhooks | Sim (HTTPS, responde 200/204 em até 5 s, validação de assinatura) |
| Suporte a polling | Sim (agendado no worker, lease por empresa+loja, backoff exponencial) |
| Idempotência | Chave única por pedido externo (tenant+canal+id externo) |

## Modelo 1 — iFood (credenciamento de aplicativo)

Para: contato/portal — https://developer.ifood.com.br
Assunto: Solicitação de acesso à Merchant API — {{razão social do estabelecimento}}

Prezados,
Solicito o credenciamento como parceiro de integração (software house) da API Merchant do iFood.
- Software: RM Restaurant (ERP de gestão para restaurantes).
- Estabelecimento a integrar: {{razão social}}, CNPJ {{CNPJ}}, loja {{nome no iFood}} (merchantId {{merchantId, se conhecido}}).
- Uso previsto: recebimento de pedidos (polling/ordem oficial), confirmação, cancelamento e sincronização de catálogo (Catalog v2.0).
Já possuímos o fluxo implementado conforme a documentação vigente e ambiente de homologação próprio.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 2 — KEETA (Developer Signup → NDA → SIT/UAT)

Para: formulário Developer Signup — https://developers.mykeeta.com/
Assunto: Developer Signup — RM Restaurant (ERP) para {{estabelecimento}}

Prezados,
Solicito o credenciamento de Software Service para a Keeta Open Delivery API.
- Software Service: RM Restaurant (RM Agência de TI), CNPJ {{CNPJ da RM}}.
- Merchant/estabelecimento: {{razão social}}, CNPJ {{CNPJ do estabelecimento}}.
- Escopo pretendido: Order API (polling + webhook), Merchant Fulfill para entrega própria e Store/Menu quando aplicável.
- Webhook: informaremos a URL após liberação do ambiente (`/api/v1/inbound/keeta/newEvent` e `/inbound/keeta/authorization`).
- Aceitamos assinatura de NDA e participação no SIT/UAT conforme o processo oficial.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 3 — Rappi (programa de partners)

Para: contato comercial Rappi (indicado pelo portal) — portal de integradores: https://integrations-manager.rappi.com/contact
Assunto: Credenciamento de integração — RM Restaurant para {{estabelecimento}}

Prezados,
Solicitamos o credenciamento como parceiro integrador da API de restaurantes do Rappi.
- Software: RM Restaurant (RM Agência de TI), CNPJ {{CNPJ da RM}}.
- Estabelecimento: {{razão social}}, CNPJ {{CNPJ do estabelecimento}}, lojas Rappi {{storeIds, se conhecidos}}.
- Escopo: recebimento de pedidos (webhook NEW_ORDER + polling), aceite via take, pronto para retirada e tratamento de cancelamentos.
- Ambiente: possuímos homologação própria (staging) e ambiente de produção em operação.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 4 — Delivery Much

Para: https://developer.deliverymuch.com.br/ (canal de integração)
Assunto: Solicitação de integração — RM Restaurant

Prezados,
Somos a RM Agência de TI e representamos {{estabelecimento}} (CNPJ {{CNPJ}}). Solicitamos os materiais de integração da API Delivery Much (autenticação, endpoints de pedidos e webhooks) e o credenciamento do estabelecimento. Possuímos fluxo de polling/webhook idempotente em produção.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 5 — 99Food (DiDi Food Open Platform)

Para: https://developer-food.99app.com/pt-BR/home
Assunto: Credenciamento Open Delivery — RM Restaurant para {{estabelecimento}}

Prezados,
Somos software de gestão (RM Restaurant, RM Agência de TI) e solicitamos o credenciamento do estabelecimento {{razão social}} (CNPJ {{CNPJ}}) na plataforma aberta do 99Food. Já operamos o padrão Open Delivery (ex.: KEETA) com polling/webhook/Order API idempotentes; bastam as credenciais da plataforma e o domínio base.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 6 — Aiqfome

Para: canal comercial/parcerias do Aiqfome (portal de desenvolvedores inacessível na verificação de 21/12/2026 — solicitar contato oficial)
Assunto: Credenciamento de integração — RM Restaurant

Prezados,
Representamos {{estabelecimento}} (CNPJ {{CNPJ}}) e solicitamos o credenciamento na plataforma Aiqfome (API Key, ID do restaurante e documentação oficial de API). Operamos pedidos inbound idempotentes com webhook e polling.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 7 — Delivery Direto

Para: https://deliverydireto.com.br/ (contratação do módulo de conexão com sistema de caixa)
Assunto: Ativação do módulo de conexão — RM Restaurant

Prezados,
Somos o sistema de gestão RM Restaurant (RM Agência de TI), utilizado por {{estabelecimento}} (CNPJ {{CNPJ}}). Solicitamos a ativação do módulo "Conexão com seu sistema de caixa" e as credenciais/tokens necessários à troca de pedidos.
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelo 8 — Anota AI

Para: https://anota.ai/ (contato comercial/suporte)
Assunto: Integração de pedidos — RM Restaurant

Prezados,
Representamos {{estabelecimento}} (CNPJ {{CNPJ}}). Solicitamos o contato de parcerias/integrações para troca de pedidos entre a Anota AI e o RM Restaurant (API ou webhooks oficiais).
Atenciosamente, {{nome}}, RM Agência de TI.

## Modelos 9–14 — Hubs de entrega (Delivery Manager, Helpness Entregas, Primavera Delivery, MT Entregas, Nova Entregas, Happy Entregas)

Para: contato comercial do fornecedor (nenhum portal público de API localizado em 21/12/2026)
Assunto: Credenciamento logístico — RM Restaurant

Prezados,
Somos a RM Agência de TI (software RM Restaurant) e representamos {{estabelecimento}} (CNPJ {{CNPJ}}). Solicitamos o credenciamento logístico: documentação oficial da API (cotação, solicitação de entregador, rastreamento, cancelamento e comprovante), credenciais do estabelecimento e canal técnico de homologação.
Atenciosamente, {{nome}}, RM Agência de TI.

# RM Restaurant Evolution 2027 — Módulos e integrações

Mapa dos módulos do sistema e de suas integrações. Rotas em `apps/api/src/routes`, telas em `apps/web/app` (operador), `apps/admin/app` (SaaS) e `apps/site/src/app` (comercial). Isolamento por `tenantId` em todas as consultas; permissões em `apps/api/src/lib/access/catalog`.

## Módulos

| Módulo | API | Telas | Notas |
|---|---|---|---|
| RM Delivery | `delivery.ts`, `couriers.ts`, `courier-portal.ts` | `apps/web/app/delivery`, `couriers`, `entregador/[token]`, `acompanhar/[token]` | portal do entregador exige GPS válido no aceite |
| RM Cozinha/KDS | `kds.ts` | `apps/web/app/kds` | filas e etapas de preparo |
| RM Bancário | `banking.ts` (credenciais seladas em `BankCredentialFile`) | `apps/web/app/banking` | PFX/P12 só como upload cifrado; testes reais exigem credenciais |
| RM Financeiro | `financial.ts` | `apps/web/app/financial` | contas, conciliação, fluxo de caixa |
| RM Fiscal | `fiscal.ts` | `apps/web/app/fiscal` | emissão condicionada a pagamento confirmado |
| RM PDV | `orders.ts`, `pos-terminal.ts`, `cash.ts`, `tables.ts` | `apps/web/app/pdv` | 3 interfaces: `CLASSIC`, `ROBOT`, `PREMIUM` (`settings.ts:98-101`) |
| RM Vendedor IA | `whatsapp*.ts` | `apps/web/app/whatsapp` | usa conexão QR existente; cria pedidos reais |
| RM CRM/Marketing | `customers.ts`, `marketing.ts`, campanhas em `wa-comunicacao` | `apps/web/app/customers`, `marketing` | campanhas via outbox WhatsApp |
| RM Integrações | `integrations.ts`, `rm-connect.ts`, webhooks de marketplace | `apps/web/app/integrations` | iFood/Keeta/Rappi exigem credenciamento |
| RM Central/Ecossistema | `store.ts`, `store-account.ts`, cardápio/loja via `site`/menu público | `apps/web/app/loja/[slug]`, `apps/web/app/store` | cardápio público, loja virtual e acompanhamento de pedido |
| RM AI Core | `ai-core.ts`, `ai.ts` | `apps/web/app/ai-core`, `apps/web/app/ai`, `apps/admin/app/ai-core` | 19 templates de agente, memória isolada por tenant |
| Catálogo/Planos (Admin) | `module-catalog.ts`, `plans.ts`, `commercial.ts`, `site-admin.ts` | `apps/admin/app/*` | 4 planos, submódulos, publicação com histórico |

## Integrações

| Integração | Onde | Estado |
|---|---|---|
| WhatsApp Business (QR, outbox, sessões) | `apps/api/src/lib/whatsapp*`, worker | implementada; TTL fecha mensagens indeliveráveis com `EXPIRED` |
| Modelo de IA self-hosted (Ollama/Qwen, endpoint OpenAI-compatível) | `apps/api/src/lib/ai-provider.ts`, `ai/gateway.ts` | integração implementada; daemon/GPU em produção é pendência externa |
| iFood / Keeta / Rappi | webhooks e adaptadores em `apps/api/src/routes` | código presente; homologação depende de credenciais (`docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`) |
| 99Food | sem adaptador próprio | não implementado; aguardando documentação/credencial |
| Bancos PJ (Inter Empresas, Sicredi, Open Finance, PIX, boletos, DDA) | `banking.ts`, `rm-conexao-bancaria` | implementado com credenciais seladas; homologação real pendente |
| Inter PF | sem API pública homologada | não declarado integrado |
| TEF/maquininhas | `tef.ts` | implementado; teste de bancada pendente |
| Balanças | `settings.scale` (leitura por código de barras) | protocolo serial/TCP não implementado: falta modelo/equipamento |
| Impressoras | agente local `apps/print-agent` | implementado via agente com chave de acesso (token) |
| Robô Jimi | nada integrado | pendência externa: SDK/documentação/equipamento |
| Supabase (produção) | `packages/db/prisma` | mantido; migrations versionadas em `packages/db/prisma/migrations` (duas com prefixo `20261229120000`, já aplicadas; não renomear sem conferir o histórico); nada destrutivo sem aprovação |
| Render (API) / Vercel (web, admin, site) | `docs/DEPLOY.md` | deploy só com aprovação do proprietário |

Regra vigente: nenhuma integração é declarada concluída sem comunicação real validada; o que depende de terceiro fica registrado em `PENDENCIAS-EXTERNAS.md`.

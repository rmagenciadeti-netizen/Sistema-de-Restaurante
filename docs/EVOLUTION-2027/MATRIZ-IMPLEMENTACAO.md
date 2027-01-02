# RM Restaurant Evolution 2027 — Matriz escopo × implementação real

Base: árvore local em `main` (`3582060`), contagens diretas nesta rodada (01/01/2027): 175 arquivos em `apps/api/src/routes` (inclui testes), 186 arquivos de teste da API, 98 páginas em `apps/web`, 23 no Admin, 7 no site, 91 migrations, 171 modelos Prisma, 18 templates de agente no AI Core. Statuses: **OK** implementado com teste; **PARCIAL** existe mas com lacuna confirmada; **EXTERNO** bloqueado por credencial/hardware/aprovação.

| Eixo do escopo | Estado | Evidência principal |
|---|---|---|
| Git: auditoria, reflog, stashes, commits órfãos, resgates | OK | `HISTORICO-RESGATE-GIT.md`; sem commits órfãos pendentes de integração. Em 01/01/2027 (noite): local `46fa679` + correção desta rodada, `origin/main` em `31f8d67` (conteúdo idêntico, exceto caches), divergência 3 à frente / 1 atrás; push pendente de autorização (ver `HOMOLOGACAO-FINAL.md`) |
| Módulos/licenciamento/catálogo (suspender, dependsOn, homologação, clientes por módulo) | OK | `apps/api/src/lib/licensing.ts`, `module-catalog.ts`; testes `module-catalog.integration.test.ts` |
| Planos (4 planos, preços, submódulos, limites, publicação, histórico antes/depois) | OK | `apps/api/src/routes/plans.ts`, `commercial.ts`; `SaaSPlan*`/`PlanPublication`; `site-commercial.integration.test.ts` |
| Site comercial (planos, checkout, proposta) | OK | `apps/site`, `apps/api/src/routes/site-admin.ts` |
| Permissões/catálogo de acesso/isolamento por tenant | OK | `apps/api/src/lib/access/catalog/*`; testes `access*` |
| RM AI Core: agentes, provisão, memória isolada, runs, auditoria | OK | `apps/api/src/lib/ai-core/*`, `routes/ai-core.ts`; nesta rodada corrigidos `provisioning.ts` (módulo suspenso bloqueia agente) e `memory.ts` (conhecimento sem match não vira resposta); regressões em `ai-core.integration.test.ts` |
| Provider de modelo local (Ollama/Qwen via endpoint OpenAI-compatível self-hosted) | OK (integração) / EXTERNO (daemon em produção) | `apps/api/src/lib/ai-provider.ts` (único provedor self-hosted, sem API paga); sem GPU/Ollama rodando neste ambiente |
| Gateway de IA (limites, breaker, cache) | OK | `apps/api/src/lib/ai/gateway.ts` |
| Autopilot/Central de Comando | OK | `apps/api/src/lib/command-center.ts`, rotas `command-center`/`automations` |
| RM Vendedor IA (WhatsApp, catálogo, pedidos reais, contexto) | OK | `apps/api/src/lib/whatsapp-agent/*`, `wa-comunicacao*`; 54/54 testes WhatsApp (01/01/2027) |
| WhatsApp infra (QR, outbox, retentativas, TTL `EXPIRED`) | OK | `whatsapp-inbound-resilience.integration.test.ts` |
| PDV 3 interfaces (CLASSIC/ROBOT/PREMIUM) selecionáveis | OK | `apps/api/src/lib/settings.ts:98-101`, `apps/web/app/pdv/page.tsx:153,500-620` |
| RM Entregador (portal por link, GPS obrigatório, rastreamento) | OK | `apps/api/src/routes/courier-portal.ts`, `lib/courier-portal.ts`; telas `apps/web/app/entregador/[token]`, `apps/web/app/acompanhar/[token]`, `apps/web/app/couriers` |
| RM Delivery (zonas, taxas, entregadores, jobs) | OK | rotas `delivery.ts`, `couriers.ts`; `DeliveryZone`/`DeliveryJob` |
| KDS/cozinha, financeiro, fiscal, bancário, TEF, marketplaces (Keeta/Rappi), multiloja, CRM | OK | rotas `kds`/`financial`/`fiscal`/`banking`/`tef`/`rm-connect`/webhooks; `INVENTARIO.md` |
| Segurança site (cabeçalhos, `__diag` neutralizado) | OK | `apps/site/next.config.mjs`, verificação local de 01/01/2027 em `HOMOLOGACAO.md` |
| 15 ideias (simulador, visão computacional, voz, compras autônomas, gêmeo digital, etc.) | PARCIAL | `IDEIAS-15.md`: várias cobertas por `intelligence`/`command-center`; sem telas/agentes próprios para as demais |
| Ampliação AI Core aos 10 papéis do escopo | PARCIAL | `AGENTES.md`: 18 templates existentes; papéis como visão/voz não implementados |
| Balanças (protocolo serial/TCP) | EXTERNO | só leitura por código de barras (`settings.scale`); exige modelo/equipamento |
| Robô Jimi | EXTERNO | sem SDK/documentação/equipamento; nada declarado integrado |
| Marketplaces (iFood credenciamento, 99Food adaptador) | EXTERNO | `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md` |
| Bancário/Open Finance homologação, fiscal A1/CSC, adquirentes | EXTERNO | credenciais PJ/certificados pendentes |
| Deploy produção, domínio `rmrestaurant.com.br`, migrations Supabase | EXTERNO | `PENDENCIAS-EXTERNAS.md` e `CHECKLIST-PRODUCAO.md` (aprovação do proprietário) |

Fonte única dos requisitos: `ESCOPO-MESTRE-COMPLETO.md`. Nenhum requisito foi descartado; itens PARCIAL/EXTERNO seguem abertos com dono e condição de desbloqueio.

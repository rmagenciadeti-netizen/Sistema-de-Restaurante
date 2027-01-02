# RM Restaurant Evolution 2027 — Matriz escopo × implementação real

Base: árvore local em `main` (HEAD `04515c6` + alterações de 02/01/2027 ainda não commitadas). Contagens diretas em 02/01/2027: 177 arquivos em `apps/api/src/routes` (inclui testes), 187 arquivos de teste da API, 99 páginas em `apps/web`, 23 no Admin, 7 no site, 92 migrations, 174 modelos Prisma, 19 templates de agente no AI Core, 132 telas no catálogo de acesso e 89 no guia. A tabela abaixo registra a auditoria de 01/01/2027; a seção "Atualização verificada — 02/01/2027" no fim corrige os itens concluídos nesta rodada. Statuses: **OK** implementado com teste; **PARCIAL** existe mas com lacuna confirmada; **EXTERNO** bloqueado por credencial/hardware/aprovação.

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

## Atualização verificada — 02/01/2027

| Eixo do escopo | Estado atualizado | Evidência principal |
|---|---|---|
| Simulador de negócios e análises da evolução (previsão de movimento, cliente 360 preditivo, fornecedores, rotas, qualidade) | OK (leitura) | `apps/api/src/lib/evolution.ts`, `evolution.test.ts` (6/6); ferramentas `simulator`, `forecast`, `prediction`, `scores`, `routes` em `apps/api/src/lib/ai/tools.ts` e `domains.ts` |
| Endpoints e telas dos módulos | OK | `GET /profit/business-simulator` + aba Simulador em `/pricing`; `GET /purchasing/supplier-scores` + painel em `/purchasing`; `GET /customers/predictions` + aba Cliente 360 preditivo em `/crm`; `GET /delivery/routes` + painel em `/delivery` |
| Qualidade inteligente (checklists, execuções ponderadas, ocorrências) | OK | `packages/db/prisma/schema.prisma` (`QualityChecklist`, `QualityRun`, `QualityOccurrence`), migration `20270102000000_evolution_quality`, `apps/api/src/routes/quality.ts`, `/quality` em `apps/web/app/quality/page.tsx`, testes em `catalog-tools.integration.test.ts` |
| Balança: parser de etiqueta e simulador | OK (etiqueta); EXTERNO (serial/TCP) | `apps/api/src/lib/scale.ts`, `POST /scale/simulate` em `routes/scale.ts`, simulador em `/scale-file`; testes em `operations.test.ts` e `catalog-tools.integration.test.ts`; protocolo físico depende do equipamento |
| Etapa 4: suporte e coordenação | OK | Template `suporte` em `ai-core/catalog.ts` (19 templates), `POST /ai/support/ask` em `routes/ai.ts`, aba "Suporte e coordenação" em `/ai`; testes em `ai-core.test.ts` e `ai-core.integration.test.ts`; não executa ações críticas |
| Etapa 4: comando por voz | OK (navegador) | `apps/web/components/ai/ai-common.tsx` (`VoiceButton`, `ListenButton`), usado no assistente, suporte e Modo Professor; mesmas permissões/rotas; sem suporte no navegador o botão não aparece |
| Etapa 4: robô JIMI e visão computacional | EXTERNO | `AUDITORIA-JIMI-VISAO.md`: nenhuma referência a JIMI no código; sem câmera/modelo multimodal/política de retenção; bloqueado por protocolo/hardware/credenciais |
| Catálogo de acesso e guia | OK | `generate-access-screens.mjs` → 132 telas; `generate-guide-screens.mjs` → 89 telas |
| Git | PARCIAL (push pendente) | `main` local em `04515c6` está 4 commits à frente / 1 atrás de `origin/main` (`31f8d67`) + alterações desta rodada não commitadas; push exige autorização expressa |

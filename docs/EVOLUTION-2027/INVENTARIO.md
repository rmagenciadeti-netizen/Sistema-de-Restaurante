# RM Restaurant Evolution 2027 — Inventário da situação real

Levantado sobre o código em `main` e reconferido por contagem direta em 02/01/2027 (HEAD local `04515c6` + alterações desta rodada, ainda não commitadas).

## Números do sistema
- Arquivos em `apps/api/src/routes`: 177 (inclui testes) | endpoints registrados: 794 (contagem de 31/12/2026) + novos endpoints desta rodada listados abaixo
- Páginas do app do restaurante (`apps/web`): 99 | páginas do Admin (`apps/admin`): 23 | site (`apps/site`): 7
- Modelos Prisma: 174 | arquivos de teste da API: 187 | migrations: 92 | templates de agente: 19 | telas no catálogo de acesso: 132 | telas no guia: 89
- Módulos licenciáveis no catálogo (`MODULE_CATALOG` / `MODULE_DEFAULTS`): 22
  `pos, tables, delivery, kds, printing, inventory, financial, employees, reports, fiscal, marketing, whatsapp, integrations, intelligence, profit, network, command-center, wa-seller, wa-order-notices, wa-marketing, wa-birthdays, wa-campaigns, wa-reports`

## O que já existe (preservado)
- **Catálogo de módulos e licenciamento**: `apps/api/src/lib/licensing.ts`, `module-catalog.ts`, rotas `rm-modules`, tabelas `SaaSModule`, `TenantModule`, licenças e bloqueio global; tela `apps/web/app/modules` e `apps/admin/app/modules`.
- **Planos comerciais**: `SaaSPlan`, `SaaSPlanModule`, `SaaSPlanPrice`, `PlanPublication` (versionado/histórico) e `SaaSPlanChange`; editor completo no painel (`apps/web/components/commercial-site/plan-edit-modal.tsx`), publicação no site e API `/api/v1/plans`, `/site-admin`.
- **Site comercial**: `apps/site` com planos, checkout, pagamento, proposta, lead; `apps/api/src/routes/site.ts` e `site-admin.ts`.
- **Permissões e acesso**: catálogo de acesso (`apps/api/src/lib/access/catalog/*.ts`), grupos de permissão, sobrescritas por usuário (`PermissionGroup`, `UserPermissionOverride`), validação no backend por endpoint (testes `access*.test.ts`).
- **RM AI Core**: `apps/api/src/lib/ai-core`, rotas `ai-core`, `ai`, `ai-gateway`, tela `apps/admin/app/ai-core` e `apps/web/app/ai-core`; provider configurável (Ollama/OpenAI-compatível), agentes, limites diários e auditoria.
- **Autopilot / Central de Comando**: `apps/api/src/lib/command-center.ts`, rotas `command-center`, `automations`, telas `/command-center`, `/zero-falhas`.
- **RM Vendedor IA no WhatsApp**: `apps/api/src/lib/whatsapp-agent/*` (interpretação de quantidades, trocas), `wa-seller`, `wa-order-notices`, `wa-marketing`, `wa-birthdays`, `wa-campaigns`, `wa-reports`, outbox e "Não Enviadas".
- **PDV**: `apps/web/app/pdv/page.tsx` com três interfaces persistidas em `settings.pdv.model` (`apps/api/src/lib/settings.ts:98-101`): `CLASSIC` (Interface básica), `ROBOT` (RM Robô IA) e `PREMIUM` (PDV Moderno Black Gold + Food Market); seleção em Administração > Empresa > PDV, mesma base de vendas/estoque/fiscal; `apps/web/components/pdv-premium.tsx`, `pos-terminal.ts`.
- **RM Entregador**: portal do entregador por link individual (`apps/web/app/entregador/[token]`), aceite com GPS válido obrigatório e rastreamento (`apps/api/src/routes/courier-portal.ts`, `lib/courier-portal.ts`), link de acompanhamento ao cliente (`apps/web/app/acompanhar/[token]`) e gestão em `apps/web/app/couriers`.
- **Delivery e entregadores**: `Courier`, `DeliveryJob`, `DeliveryZone`, rotas `couriers.ts`, `delivery.ts`, relatórios por entregador.
- **Financeiro, fiscal, bancos, TEF, marketplaces**: rotas `financial`, `fiscal`, `banking`, `bank-reconciliation`, `tef`, `rm-connect`, webhooks Keeta/Rappi, `scale` (balança por código de barras) e `fiscal-config`.
- **Multiloja**: `Unit`, `network`, preço por unidade, visão consolidada.
- **CRM/Marketing 360**: leads, propostas, contratos, campanhas, cupons, fidelidade, aniversários.

## Lacunas confirmadas (o que o escopo pede e ainda não existe ou está bloqueado)
1. **Balanças**: parser EAN-13 e simulador de etiqueta implementados (`apps/api/src/lib/scale.ts`, `POST /scale/simulate`, painel em `/scale-file`); protocolo serial/TCP da balança continua não auditado e depende do modelo/equipamento.
2. **Robô JIMI**: auditoria registrada em `AUDITORIA-JIMI-VISAO.md`; integração bloqueada por protocolo/SDK e hardware do fabricante.
3. **Visão computacional**: não implementada; bloqueada por câmeras/rede, modelo com suporte a imagens e política de privacidade — ver `AUDITORIA-JIMI-VISAO.md`.
4. **15 ideias**: Simulador de Negócios, Previsão de Movimento, Cliente 360 preditivo, Pontuação de Fornecedores, Rotas sugeridas, Qualidade Inteligente e Comando por Voz foram implementados nesta rodada (ver abaixo); continuam sem implementação própria: Compras Autônomas, Escala Inteligente como tela/agente, Desenvolvedor Autônomo, Gêmeo Digital, Marketplace de Fornecedores e Conselho Empresarial IA.
5. **Admin 2.0**: gestão de restaurantes/planos/módulos/infra existe parcialmente; falta consolidação visual e ações em lote.

## Correções desta rodada (01/01/2027, AI Core)
- `apps/api/src/lib/ai-core/provisioning.ts`: agente existente volta a ser bloqueado quando o módulo contratado do template fica suspenso (antes retornava o agente sem reverificar o módulo).
- `apps/api/src/lib/ai-core/memory.ts`: conhecimento do tenant sem correspondência com a consulta não é mais apresentado como resposta (relevância calculada antes do bônus de tenant).
- Regressões adicionadas em `apps/api/src/routes/ai-core.integration.test.ts` (2 testes novos).

## Entregas desta rodada (02/01/2027)
- **Análises da evolução**: `apps/api/src/lib/evolution.ts` + `evolution.test.ts` (simulador de cenários, previsão de movimento por dia/hora, cliente 360 preditivo, pontuação de fornecedores, rotas sugeridas, indicadores de qualidade) e ferramentas de leitura no assistente (`apps/api/src/lib/ai/tools.ts`, `domains.ts`).
- **Endpoints e telas**: `GET /profit/business-simulator` (painel `/pricing?tab=simulator`), `GET /purchasing/supplier-scores` (painel em `/purchasing`), `GET /customers/predictions` (aba Cliente 360 preditivo em `/crm`), `GET /delivery/routes` (painel em `/delivery`).
- **Qualidade inteligente**: modelos `QualityChecklist`, `QualityRun`, `QualityOccurrence`, migration `20270102000000_evolution_quality`, rotas `/api/v1/quality` (checklists, execuções com nota ponderada, ocorrências), tela `/quality` e feature no catálogo de acesso (`operation.ts`).
- **Balança**: `POST /scale/simulate` (analisar etiqueta ou gerar código de exemplo) e simulador em `/scale-file`; testes em `operations.test.ts` e `catalog-tools.integration.test.ts`.
- **Etapa 4**: template `suporte` (RM Suporte e Coordenação), rota `POST /ai/support/ask`, aba "Suporte e coordenação" em `/ai`, ditado/leitura por voz no navegador (`ai-common.tsx`) e auditoria `AUDITORIA-JIMI-VISAO.md`.
- **Catálogos**: `generate-access-screens.mjs` (132 telas) e `generate-guide-screens.mjs` (89 telas) regenerados.

## Bloqueios externos (não resolvíveis em código)
- Equipamentos físicos (balanças seriais/TCP, impressoras, JIMI) exigem modelo/protocolo e teste em bancada.
- Visão computacional exige câmera/modelo multimodal/política de privacidade.
- Push/deploy para produção depende de aprovação do ambiente.

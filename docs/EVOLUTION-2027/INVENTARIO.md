# RM Restaurant Evolution 2027 — Inventário da situação real

Levantado sobre o código em `main` (atualizado em 01/01/2027, commit `3582060`). Números conferidos por contagem direta no repositório nesta data.

## Números do sistema
- Arquivos em `apps/api/src/routes`: 175 (inclui testes) | endpoints registrados: 794 (contagem de 31/12/2026)
- Páginas do app do restaurante (`apps/web`): 98 | páginas do Admin (`apps/admin`): 23 | site (`apps/site`): 7
- Modelos Prisma: 171 | arquivos de teste da API: 186 | migrations: 91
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

## Lacunas confirmadas (o que o escopo pede e não existe)
1. **Balanças**: só existe leitura por código de barras (`settings.scale`); não há protocolo de balança (serial/TCP) auditado.
2. **Robô JIMI**: não há integração nem auditoria de compatibilidade.
3. **15 ideias**: parcialmente cobertas (multiloja, cliente 360, campanhas, cardápio dinâmico por horário/categoria, estoque/desperdício em `intelligence/stock`, alertas). Não existem: Simulador de Negócios, Visão Computacional, Comando por Voz, Previsão de Movimento, Compras Autônomas, Escala Inteligente, Desenvolvedor Autônomo, Gêmeo Digital, Marketplace de Fornecedores, Qualidade Inteligente, Conselho Empresarial IA como telas/agentes próprios.
4. **Admin 2.0**: gestão de restaurantes/planos/módulos/infra existe parcialmente; falta consolidação visual e ações em lote.

## Correções desta rodada (01/01/2027, AI Core)
- `apps/api/src/lib/ai-core/provisioning.ts`: agente existente volta a ser bloqueado quando o módulo contratado do template fica suspenso (antes retornava o agente sem reverificar o módulo).
- `apps/api/src/lib/ai-core/memory.ts`: conhecimento do tenant sem correspondência com a consulta não é mais apresentado como resposta (relevância calculada antes do bônus de tenant).
- Regressões adicionadas em `apps/api/src/routes/ai-core.integration.test.ts` (2 testes novos).

## Bloqueios externos (não resolvíveis em código)
- Equipamentos físicos (balanças, impressoras, JIMI) exigem modelo/protocolo e teste em bancada.
- Push/deploy para produção depende de aprovação do ambiente.

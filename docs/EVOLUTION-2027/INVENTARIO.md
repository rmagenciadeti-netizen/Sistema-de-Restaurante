# RM Restaurant Evolution 2027 — Inventário da situação real

Levantado sobre o código em `main` (commit `14c4f6b`). Números conferidos por contagem direta no repositório.

## Números do sistema
- Rotas de API (arquivos): 85 | endpoints registrados: 794
- Páginas do app do restaurante (`apps/web`): 96 | páginas do Admin (`apps/admin`): 23
- Modelos Prisma: 170 | arquivos de teste da API: 184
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
- **PDV**: `apps/web/app/pdv/page.tsx` com dois modelos persistidos em `settings.pdv.model`: `CLASSIC` (rótulo atual "Modelo antigo (atual)") e `PREMIUM` (Black Gold), mesma base de vendas/estoque/fiscal; `apps/web/components/pdv-premium.tsx`, `pos-terminal.ts`.
- **Delivery e entregadores**: `Courier`, `DeliveryJob`, `DeliveryZone`, rotas `couriers.ts`, `delivery.ts`, relatórios por entregador.
- **Financeiro, fiscal, bancos, TEF, marketplaces**: rotas `financial`, `fiscal`, `banking`, `bank-reconciliation`, `tef`, `rm-connect`, webhooks Keeta/Rappi, `scale` (balança por código de barras) e `fiscal-config`.
- **Multiloja**: `Unit`, `network`, preço por unidade, visão consolidada.
- **CRM/Marketing 360**: leads, propostas, contratos, campanhas, cupons, fidelidade, aniversários.

## Lacunas confirmadas (o que o escopo pede e não existe)
1. **PDV — três interfaces**: hoje existem 2 modelos (`CLASSIC`, `PREMIUM`) com rótulos antigos; falta renomear para "Interface básica" e "PDV Moderno", criar a opção "Interface RM Robô IA" e permitir escolha por estabelecimento/plano com persistência.
2. **RM Entregador**: não existe painel exclusivo do entregador, link seguro individual, validação de GPS para aceitar/entregar, rastreamento em tempo real, histórico de localização nem link de acompanhamento ao cliente. O WhatsApp não envia link de entregador.
3. **Balanças**: só existe leitura por código de barras (`settings.scale`); não há protocolo de balança (serial/TCP) auditado.
4. **Robô JIMI**: não há integração nem auditoria de compatibilidade.
5. **15 ideias**: parcialmente cobertas (multiloja, cliente 360, campanhas, cardápio dinâmico por horário/categoria, estoque/desperdício em `intelligence/stock`, alertas). Não existem: Simulador de Negócios, Visão Computacional, Comando por Voz, Previsão de Movimento, Compras Autônomas, Escala Inteligente, Desenvolvedor Autônomo, Gêmeo Digital, Marketplace de Fornecedores, Qualidade Inteligente, Conselho Empresarial IA como telas/agentes próprios.
6. **Admin 2.0**: gestão de restaurantes/planos/módulos/infra existe parcialmente; falta consolidação visual e ações em lote.

## Bloqueios externos (não resolvíveis em código)
- Equipamentos físicos (balanças, impressoras, JIMI) exigem modelo/protocolo e teste em bancada.
- Push/deploy para produção depende de aprovação do ambiente.

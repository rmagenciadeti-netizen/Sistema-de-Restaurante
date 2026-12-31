# RM Restaurant Evolution 2027 — Plano técnico e execução

## Regras
- Toda evolução é aditiva sobre o existente: nenhum módulo, rota, tabela ou permissão é removido.
- Cada etapa só é marcada como concluída após teste real (unitário/integração/tipos/build) na árvore final.
- Novas rotas entram no catálogo de acesso (`apps/api/src/lib/access/catalog/*.ts`); novas seções de configuração entram em `SETTINGS_SECTIONS` e no catálogo; novas telas entram em `apps/web/lib/menu-catalog.ts` e no guia (`generate-guide-screens.mjs`).

## Etapas
1. **Auditoria** — `docs/EVOLUTION-2027/INVENTARIO.md` (feito).
2. **Arquitetura** — este documento: módulos, submódulos, dependências e autorização continuam no catálogo central (`SaaSModule`/`TenantModule`/grupos de permissão), com validação de backend.
3. **Admin e planos** — catálogo central já existente; editor dos planos com preços, módulos, opcionais, limites, destaque, ordem, condições, histórico (`PlanPublication`) e publicação no site. Pendente: revisão de consistência de módulos/submódulos e liberação por cliente/estabelecimento na UI.
4. **IA central** — AI Core existente (provedor, agentes, limites, auditoria). Pendente: ampliar agentes para as novas ideias.
5. **Evolução dos módulos / 15 ideias** — incremental por ideia, reaproveitando `intelligence`, `command-center`, `inventory`, `delivery`, `marketing`.
6. **PDV** — três interfaces: `CLASSIC` → "Interface básica"; novo `ROBOT` → "Interface RM Robô IA"; `PREMIUM` → "PDV Moderno — Black Gold Premium + Food Market". Seleção persistida em `settings.pdv.model`, mesmo motor de vendas/estoque/fiscal.
7. **RM Entregador** — novo portal público por link seguro individual (`Courier.accessToken`), GPS obrigatório para aceitar/entregar (permissão + coordenadas válidas + precisão + atualidade + comunicação), rastreamento (`CourierLocation`/campos no `DeliveryJob`), link de acompanhamento do cliente, gestão pelo restaurante/Admin.
8. **Equipamentos** — balanças e JIMI: depende de modelo/protocolo e bancada física; auditar quando houver equipamento/credenciais.
9. **Testes** — suíte API (1196+ testes), testes web, tipos e builds dos 4 apps.
10. **Homologação** — validação em preview/produção após push aprovado.

## Status de execução
- [x] Etapa 1 — inventário
- [x] Etapa 2 — plano técnico
- [ ] Etapa 3 — pendências de UI/consistência
- [ ] Etapa 4 — ampliação dos agentes
- [ ] Etapa 5 — 15 ideias
- [x] Etapa 6 — PDV 3 interfaces (implementado em `692470b`; tsc web/api/web-tests verdes)
- [x] Etapa 7 — RM Entregador (implementado em `cdc625a`; unit 4/4, integração 6/6, access 13/13, enforcement 12/12, guide 10/10, migrations 8/8, tsc web/api verdes)
- [ ] Etapa 8 — equipamentos (bloqueado por hardware)
- [ ] Etapa 9 — testes completos
- [ ] Etapa 10 — homologação (depende de push/deploy aprovados)

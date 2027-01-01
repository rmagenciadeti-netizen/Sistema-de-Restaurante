# RM Restaurant Evolution 2027 — Plano técnico e execução

## Regras
- Toda evolução é aditiva sobre o existente: nenhum módulo, rota, tabela ou permissão é removido.
- Cada etapa só é marcada como concluída após teste real (unitário/integração/tipos/build) na árvore final.
- Novas rotas entram no catálogo de acesso (`apps/api/src/lib/access/catalog/*.ts`); novas seções de configuração entram em `SETTINGS_SECTIONS` e no catálogo; novas telas entram em `apps/web/lib/menu-catalog.ts` e no guia (`generate-guide-screens.mjs`).

## Etapas
1. **Auditoria** — `docs/EVOLUTION-2027/INVENTARIO.md` (feito).
2. **Arquitetura** — este documento: módulos, submódulos, dependências e autorização continuam no catálogo central (`SaaSModule`/`TenantModule`/grupos de permissão), com validação de backend.
3. **Admin e planos** — catálogo central de módulos no RM Admin com submódulos (`dependsOn`), situação de homologação e clientes por módulo (suspender/reativar); editor dos 4 planos com preços, módulos e submódulos (com validação de dependências no editor e no backend), opcionais com preço próprio, limites, destaque, ordem, condições e publicação no site; histórico de alterações por plano (`AuditLog` de criado/atualizado/situação/publicado/despublicado + `PlanPublication` versionado) com comparação antes/depois na UI; validação de módulos/dependências/preços no backend ao salvar e publicar; módulos já contratados pelos clientes (`TenantModule`) preservados ao editar planos; permissões por plano/cliente/estabelecimento/usuário aplicadas no backend (`effectiveModules`, `moduleDenied`, catálogo de acesso e grupos).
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
- [x] Etapa 3 — catálogo de módulos (submódulos, homologação, clientes por módulo com suspender/reativar), editor dos 4 planos (preços, módulos/submódulos com dependências, opcionais, limites, publicação), histórico por plano (`AuditLog` + `PlanPublication` com comparativo antes/depois na UI), validação de módulos/dependências/preços no backend e preservação dos módulos já contratados (`TenantModule`) ao editar planos; `module-catalog.integration.test.ts` cobre catálogo/clientes, histórico e preservação (13/13) — commits `f46ad5b` (API), `0ca74ae` (web/guia) e `1e17370` (docs), integrados com `origin/main` em `c59e418`
- [ ] Etapa 4 — ampliação dos agentes
- [ ] Etapa 5 — 15 ideias
- [x] Etapa 6 — PDV 3 interfaces (implementado em `692470b`; tsc web/api/web-tests verdes)
- [x] Etapa 7 — RM Entregador (implementado em `cdc625a`; unit 4/4, integração 6/6, access 13/13, enforcement 12/12, guide 10/10, migrations 8/8, tsc web/api verdes)
- [ ] Etapa 8 — equipamentos (bloqueado por hardware)
- [x] Etapa 9 — testes completos (01/01/2027, `rm_test` exclusivo: job de desenvolvimento `api-local-4000`/pid 1384 encerrado e banco resetado antes da execução): suíte API 1225 testes, 1225 passaram, 0 falharam (`api_suite_exit=0`, duração 589476 ms); testes WhatsApp 54/54 (arquivos afetados 32/32); teste `wa-comunicacao.test.ts` corrigido (promoção com data fixa vencida agora usa datas relativas) 22/22; testes web 201/201; tsc 4 apps sem erros; builds de api, site, web e admin concluídos; site local 200 com cabeçalhos e `__diag` 404. Ver `HOMOLOGACAO.md`.
- [ ] Etapa 10 — homologação: `rm-restaurant-site.vercel.app` e `rm-restaurant-api.onrender.com/api/v1/health` respondem HTTP 200; `www.rmrestaurant.com.br` responde 307 para `/login` (aponta para o app de sistema, não para o site comercial); deploy não foi executado nesta etapa. Ver `HOMOLOGACAO.md` e `PENDENCIAS-EXTERNAS.md`.
- [ ] Pós-etapas desta rodada: 4 e 5 documentadas em `AGENTES.md` e `IDEIAS-15.md` (análise feita, implementação pendente); 8 bloqueada por hardware; segurança em `SEGURANCA.md`; integrações em `INTEGRACOES.md`; checklist em `CHECKLIST-PRODUCAO.md`; resumo em `RELATORIO-FINAL.md`.
- Rodada de 01/01/2027 (tarde): resgate/auditoria Git concluídos (`HISTORICO-RESGATE-GIT.md`); correções AI Core em `provisioning.ts`/`memory.ts` com 2 regressões novas em `ai-core.integration.test.ts`; escopo consolidado em `ESCOPO-MESTRE-COMPLETO.md` com matriz em `MATRIZ-IMPLEMENTACAO.md`, módulos em `MODULOS-E-INTEGRACOES.md` e homologação final em `HOMOLOGACAO-FINAL.md`.
- Suíte completa da API: 1227/1227 (banco isolado, 01/01/2027); typecheck e build da API OK. Regressões de AI Core incluídas na contagem.

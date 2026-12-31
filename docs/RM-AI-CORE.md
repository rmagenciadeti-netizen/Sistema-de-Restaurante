# RM AI Core

Central de inteligência artificial administrada pelo master no RM Admin. O cliente do RM Restaurant continua com os especialistas e o Modo Professor, mas não configura provedor, chave, servidor ou modelo.

## Banco

Migration `20261231132750_ai_core` (estritamente aditiva, idempotente):

- `AiCoreConnection` / `AiCoreConnectionEvent` — conexões externas de IA (gateway, Ollama em VPS, agente personalizado), chave selada em `apiKeyEnc` com `secret-box`, histórico de testes/estados.
- `AiCoreServer` — inventário de servidores monitorados (papel, host, endpoint de saúde, último sinal).
- `AiCoreAgent` / `AiCoreAgentVersion` — agentes por empresa, um por template de módulo; histórico de versões com fluxo candidata → homologada → publicada → substituída/revertida.
- `AiCoreAgentMemory` — memória isolada por empresa + agente (escopos CONTEXT, PREFERENCE, LEARNING, FEEDBACK, RUN).
- `AiCoreAgentRun` — log de execuções (operação, situação, ferramentas, tokens, latência, erro).
- `AiCoreKnowledge` — base de conhecimento global (tenantId nulo) ou por empresa; semeada com os temas do RM.
- `AiCoreProvisioning` — registro de cada provisionamento (módulos ativos, agentes criados/existentes/suspensos, erro).

## API master (`/api/v1/platform/ai-core`)

Todas as rotas exigem `MASTER_ADMIN`.

- `GET /overview`, `GET /health`, `GET /usage?days=`, `GET /runs`, `GET /updates`, `GET /catalog`, `GET /tenants`.
- Conexões: `GET/POST /connections`, `PATCH/DELETE /connections/:id`, `POST /connections/:id/test` (chamada real, timeout de 8 s, sem expor a chave), `POST /connections/:id/state` (`connect`, `disconnect`, `suspend`, `reactivate`), `GET /connections/:id/events`. Endereços de metadados (`169.254.0.0/16`, `metadata.google.internal`) e credenciais na URL são recusados.
- Servidores: `GET/POST /servers`, `PATCH/DELETE /servers/:id`, `POST /servers/:id/check`.
- Agentes: `GET /agents`, `PATCH /agents/:id`, `POST /agents/:id/test`, `GET /agents/:id/logs`, `GET/POST /agents/:id/memory`, `DELETE /agents/:id/memory/:memoryId`, `GET/POST /agents/:id/versions`, `POST /versions/:id/homologate|publish|rollback`.
- Provisionamento: `POST /provision` (uma empresa com `tenantId` ou todas), `GET /provisioning`.
- Conhecimento: `GET/POST /knowledge`, `PATCH/DELETE /knowledge/:id`.

## Provisionamento automático

`provisionTenant` roda ao criar empresa, ao alterar módulos e ao alterar a licença (`apps/api/src/routes/tenants.ts`). Cria os agentes dos templates dos módulos ativos (`apps/api/src/lib/ai-core/catalog.ts`), sempre inclui o agente de infraestrutura, suspende agentes de módulos retirados e nunca sobrescreve um agente já existente. Empresas legadas sem licença nem linhas de módulo recebem agentes sob demanda (`ensureAgent`).

## Modo Professor

`POST /api/v1/ai/teacher/ask` (permissão `intelligence.teacher:query`, concedida a todos os papéis) usa o agente `professor`: busca na base de conhecimento e memória da empresa, chama o modelo RM quando disponível e habilitado e cai para resposta determinística da base quando não há modelo. A tela fica na aba **Modo Professor** da Central de Inteligência (`/ai`). O cliente vê apenas o status humanizado "IA do RM disponível/não configurada", sem provedor, modelo ou servidor.

## Testes

- `apps/api/src/lib/ai-core/ai-core.test.ts` — unidade (proteção de endpoint, busca, resposta determinística, templates, custo).
- `apps/api/src/routes/ai-core.integration.test.ts` — integração com PostgreSQL real (autorização master, conexões com chave selada, servidores, provisionamento idempotente, Modo Professor, fluxo de versões, pausa de agente).

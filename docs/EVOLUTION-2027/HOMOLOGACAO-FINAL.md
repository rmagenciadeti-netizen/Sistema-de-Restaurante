# RM Restaurant Evolution 2027 — Homologação final

Registro das verificações desta rodada de fechamento (01/01/2027, tarde), sobre a árvore `main` em `3582060` com as correções de AI Core desta rodada. Histórico anterior em `HOMOLOGACAO.md`.

## Banco isolado

- `npm run db:test` com `TEST_PG_DB=rm_evolution_20270101`: PostgreSQL em `127.0.0.1:5433` aceitando conexões, banco criado e `prisma migrate deploy` concluído. A suíte completa rodou exclusivamente nesse banco; `rm_test` não foi tocado.

## Suíte completa da API (resultado real desta rodada)

- Comando: `node --import tsx --test --test-force-exit --test-concurrency=1 $(find src -name '*.test.ts')` com `RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1` no banco isolado.
- Resultado: **1227 testes, 1225+2 pass, 0 fail, 0 cancelled** (duração 582 s, execução de 01/01/2027). Duas falhas de uma execução anterior foram do próprio ambiente: `JWT_SECRET` de 26 caracteres (a API exige ≥32, `apps/api/src/middleware/auth.ts:19`); com segredo válido de 64 caracteres a suíte inteira passou. Inclui as 2 regressões novas de AI Core e os 54 testes de WhatsApp.

## Regressões novas (AI Core)

- `provisioning.test`: agente com módulo suspenso não executa (`ok:false`, 0 runs COMPLETED, 0 memórias RUN) — falhava antes da correção em `provisioning.ts`.
- `memory.test`: conhecimento do tenant sem match na consulta retorna `[]` — falhava antes da correção em `memory.ts`.

## Tipagem e builds

- `npx tsc --noEmit -p apps/api/tsconfig.json`: **OK** (`TSC_API_OK`, 26 s).
- `npm run build --workspace apps/api`: **OK** (`tsc`, 28 s, saída 0).
- Workspaces não alterados nesta rodada (`web`, `admin`, `site`): últimos builds verdes de 01/01/2027 em `HOMOLOGACAO.md`; reexecução não obrigatória por falta de mudança de código.

## Pendências que impedem "pronto para produção"

Nenhum bloqueio novo. Mantêm-se: deploy/domínio (aprovação), credenciamentos de marketplace, credenciais bancárias/fiscais, equipamentos (balanças/JIMI) e ampliação dos agentes/15 ideias (etapas 4–5 do plano). Detalhes em `PENDENCIAS-EXTERNAS.md`.

## Rodada de auditoria — 01/01/2027 (noite)

Árvore `main` em `46fa679` (3 commits locais à frente) + correção desta rodada; banco isolado `rm_audit_0101` em `127.0.0.1:5433`, recriado e migrado com `prisma migrate deploy`.

- Auditoria estática: 448 caminhos de API usados por `apps/web` e `apps/admin` conferidos contra as rotas registradas em `apps/api/src/index.ts` (0 rotas inexistentes; os 22 aparentes eram parâmetros/query dinâmicos conferidos manualmente); 118 telas de `apps/web/app` e `apps/admin/app` sem página órfã inesperada; reexportações do `apps/admin` resolvem; links do `apps/site` (`/contato`, `/demonstracao`, `/faq`, `/privacidade`, `/termos`) atendidos por `[slug]` e `apps/api/src/lib/site-defaults.ts`; nenhum dado mock em código entregue (só o playground do Central de Comando, declaradamente fictício).
- `npx tsc --noEmit` em `apps/api`, `apps/web`, `apps/admin` e `apps/site`: **OK** (saída 0 nos quatro).
- `npm test --workspace apps/web`: **201 testes, 201 pass, 0 fail**.
- Suíte completa da API (mesmo comando e variáveis acima, `JWT_SECRET` 64 e `MFA_ENCRYPTION_KEY` 64 hex): **1222 testes, 1220 pass, 0 fail, 2 cancelled** — o processo foi cortado pelo limite de 600 s do comando nos dois últimos arquivos (`windows-printers.integration.test.ts` e `worker-runtime.integration.test.ts`), não por falha. Reexecução desses dois + `ai-core.integration.test.ts` em banco recém-migrado: **17 testes, 17 pass, 0 fail, 0 cancelled**.
- Defeito corrigido: `apps/api/src/lib/ai-core/connections.ts` — reativar (`action: 'reactivate'`) uma conexão sem último erro a marcava como `CONNECTED` mesmo sem nunca ter passado no teste (`authStatus: NOT_TESTED` ou `FAILED`). Agora só volta a `CONNECTED` quando `authStatus === 'OK'`, `homologatedAt` preenchido e sem `lastError`; caso contrário fica `DISCONNECTED`. Coberto em `apps/api/src/routes/ai-core.integration.test.ts`.
- Documentação corrigida: `IDEIAS-15.md` (ideias 2, 3, 5 e 14 já têm consulta somente leitura no assistente via `apps/api/src/lib/ai/tools.ts`).
- `npx tsc --noEmit -p apps/api/tsconfig.json` e `npm run build --workspace apps/api` após a correção: **OK**.
- Git: `origin/main` passou a ter `31f8d67` ("EVOLUTION"), de conteúdo idêntico ao dos 3 commits locais (diferença só nos caches `next-env.d.ts`); `main` local está 3 à frente e 1 atrás. Push não executado (sem autorização expressa nesta rodada).

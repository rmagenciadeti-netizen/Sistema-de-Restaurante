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

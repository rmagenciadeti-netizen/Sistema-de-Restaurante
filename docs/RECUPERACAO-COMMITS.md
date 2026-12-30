# Recuperação de commits unreachable — RM Restaurant (2026-12-30)

Auditoria de recuperação dos commits inalcançáveis encontrados por `git fsck --unreachable --no-reflogs`
(28 commits). Objetivo: recuperar alterações úteis ainda não presentes em `main`, sem duplicar conteúdo.

Método: cada commit foi comparado com todo o histórico alcançável por `git patch-id --stable`
(dedupe por patch), depois por comparação de árvore (`git diff <commit> main`) e inspeção de conteúdo.

## Resultado: nenhuma alteração inédita a integrar

| Commit | Assunto | Veredito |
|---|---|---|
| `5754085` | fix(ci): índice do guia idêntico Windows/Linux | Fix já reimplementado; `scripts/generate-guide-screens.mjs` atual em `main` contém a mesma normalização |
| `f6d5743` | fix(ci): desaninha teste do iFood, normaliza guia | Mesmos arquivos já corrigidos em `main` (`marketplace-ifood.test.ts`, `schema-migrations.integration.test.ts`, `ci-test-failures.mjs`) |
| `03e8a50` | ci: relator de falhas entende TAP/spec | Snapshot de árvore inteira (9260 arquivos); código real já mesclado via linha 22/12 (`03d3c05`/`69f9c74`); sem patch extraível útil |
| `e26b190` | feat: RM Vendedor IA 3.0 - Fallback conversacional | Snapshot de árvore inteira; evoluído e substituído por `a6ba5b2` + `numbers.ts` em `main` |
| `c474509` | feat(integradores): logos oficiais iFood/Much/KEETA/Helpness | Arquivos já presentes em `main` (`apps/web/public/brands/ifood.jpg`, `keeta.jpg`, `helpness.jpg`, `delivery-much.png`) e referenciados em `apps/web/lib/marketplace-credentials.ts` |
| `d6f5c0c` | chore(integradores): silencia lint das imagens | Conteúdo já presente no `partner-detail.tsx` atual |
| `603e9e5` | final | Só artefatos: cluster Postgres efêmero (`db-ephemeral/`), `_push.log`, `tsconfig.tsbuildinfo` — descartado de propósito |
| `2fb6ff9`, `ed39ed5`, `7c459e2`, `b24b421`, `dfe70d9` | Workspace snapshot (29/12) | `git diff <snapshot> main`: nenhum arquivo existe só no snapshot — sem conteúdo exclusivo |
| `3a87ffc`, `5d87e4e` | WIP stashes | Só mudanças de permissão (chmod) em `scripts/backup/*.sh` e artefato gerado (`print-agent/src/agent.js`, 0 linhas) |
| `e1a4653` | WIP stash | Só `apps/admin/next-env.d.ts` gerado (2 linhas) |
| Demais 13 | `WIP on main` / `index on main` | Pares de stash cujo conteúdo entrou nos commits correspondentes de `main` (patch-id duplicado do lado alcançável) |

## Conclusão

- **Commits examinados:** 28 (listados acima por grupo).
- **Alterações inéditas integradas:** 0 — todo conteúdo útil já está em `main`; o resto é
  stash duplicado, artefato gerado ou lixo de ambiente (`db-ephemeral/`, logs).
- **Histórico:** nenhum commit foi apagado, resetado ou reescrito; os objetos seguem no
  repositório até o `git gc` padrão.
- Este documento é apenas técnico: não altera nenhum comportamento do sistema.

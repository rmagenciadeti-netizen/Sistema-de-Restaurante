# RM Restaurant Evolution 2027 — Histórico do resgate do Git

Linha do tempo do incidente de reset/resgate e do que foi recuperado. Nada foi descartado: nenhum `reset --hard`, `clean -fd` ou force push foi executado durante o resgate.

## O que aconteceu

- Durante commit/push houve um reset na máquina do proprietário; a tentativa de resgate posterior com pouco alcance fez o escopo parecer desaparecido.
- A `main` remota foi reconstruída em etapas (docs de recuperação em `docs/RECUPERACAO-COMMITS.md`) e, em 01/01/2027, a branch `evolucao-resgate` (PR #32, commit `8154780a`, 46 arquivos) foi mesclada em `085a0dd`, preservando a programação do resgate e as correções da `main`.
- Conflitos do merge eram apenas CRLF (main) × LF (branch) em `apps/api/src/index.ts`, `apps/site/next.config.mjs`, `apps/web/lib/route-kinds.ts` e `packages/db/prisma/schema.prisma`; conteúdo idêntico, resolvido com `-X ours` preservando a main.
- `3582060` normalizou permissões de scripts (755→644) e caches gerados; a `main` local e `origin/main` ficaram iguais em `3582060`.

## Auditoria executada nesta rodada (01/01/2027)

- `git status`, `git log --all`, `git reflog`, `git stash list`, `git worktree list`, `git branch -a`, `git ls-files --deleted`: sem stash, worktree extra, branch órfã ou arquivo rastreado apagado.
- `git fsck --full --no-reflogs --unreachable`: 41 commits inacessíveis (resgates e rascunhos anteriores); comparação de arquivos tocados com o HEAD atual, normalizando CRLF/LF e excluindo caches `.tsbuildinfo`, `.mlai/` e `.env`, não encontrou diferença de conteúdo pendente de integração. Exemplo: stash `1d070299b41b` sem divergências.
- Diffs diretos de commits de resgate (`ee1f284`, `ed39b82`, entre outros) contra HEAD em `delivery-errors.ts`, `whatsapp-auto.ts`, `whatsapp-cloud.ts`, `whatsapp-sessions.ts`: conteúdo já presente na árvore atual; nenhuma recuperação adicional necessária.
- Alterações locais pendentes no ambiente (preservadas, não descartadas): correções de AI Core + testes desta rodada, caches gerados (`next-env.d.ts`, `tsconfig.tsbuildinfo`) e quebras de linha (CRLF/LF) sem mudança de conteúdo em `apps/print-agent/src/agent.js`, `scripts/backup/pg-backup.sh` e `scripts/backup/pg-restore-check.sh`.

## Conclusão

Nenhuma funcionalidade, documento ou alteração válida foi perdida no resgate. Commits de recuperação permanecem acessíveis via reflog; as fontes de escopo (`ESCOPO MESTRE EVOLUCAO.docx`, `Pasted notes.md`, `docs/EVOLUTION-2027/`) foram consolidadas em `ESCOPO-MESTRE-COMPLETO.md`.

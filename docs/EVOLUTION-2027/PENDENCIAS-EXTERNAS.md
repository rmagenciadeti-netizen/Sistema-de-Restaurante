# RM Restaurant Evolution 2027 — Pendências externas e aprovações

Itens que dependem de terceiros, credenciais, hardware ou aprovação humana. Detalhamento de integrações em `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`.

## Aprovações humanas
- Remover a rota temporária `apps/site/src/app/api/__diag/route.ts` (sonda sem autenticação que grava `?query` em `/tmp/rm-diag.log`): `git rm` + commit bloqueados pelo gate de aprovação nesta etapa.
- Enviar a `main` local ao GitHub (`git push` com `GITHUB_TOKEN`): bloqueado pelo gate de aprovação nesta etapa; a mesclagem com `origin/main` já está no commit `c59e418` e a árvore está pronta para envio.
- Deploy em produção (Vercel/Render/Supabase) não foi executado.

## Domínio e produção
- `https://rm-restaurant-site.vercel.app/` responde HTTP 200 e `https://rm-restaurant-api.onrender.com/api/v1/health` responde HTTP 200 (checagem somente leitura em 01/01/2027).
- `https://www.rmrestaurant.com.br/` responde HTTP 307 com `location: /login`, ou seja, o domínio aponta para o app de sistema, não para o site comercial. Falta confirmar/apontar o domínio no projeto `rm-restaurant-site` da Vercel.

## Externos (mesmos bloqueios de `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`)
- iFood, KEETA e RAPPI: credenciamento/credenciais do fornecedor.
- Cielo e demais adquirentes: afiliação, credenciais e homologação.
- Open Finance/conciliacao bancária: certificados e credenciais PJ.
- Equipamentos (Etapa 8 do plano): bloqueada por hardware físico.
- Agentes (Etapa 4) e 15 ideias (Etapa 5): pendentes de implementação.

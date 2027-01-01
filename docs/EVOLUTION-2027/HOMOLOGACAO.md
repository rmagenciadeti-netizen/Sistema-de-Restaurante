# RM Restaurant Evolution 2027 — Homologação

Registro das verificações reais executadas em 01/01/2027 sobre a árvore integrada (mesclagem de `origin/main` em `main`).

## Verificações de código
- Suíte completa da API em banco isolado `rm_test_ev2027` (`RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1`, sequencial): `tests 1225`, `pass 1224`, `fail 1`, `duration_ms 585915`, `api_suite_exit=1`.
  - Falha: `apps/api/src/lib/wa-comunicacao.test.ts` — "promotion campaign sends the current promotional price from Produtos": o teste usa `endsAt: new Date('2027-01-01')`, data já vencida em 01/01/2027; `dispatchCampaign` devolve `queued: 0` e a asserção espera `1`. Falha pré-existente e não relacionada às alterações.
- `npm test --workspace apps/web`: `tests 201`, `pass 201`, `fail 0`.
- `npx tsc --noEmit` em `apps/api`, `apps/web`, `apps/admin`, `apps/site`: saída 0 nos quatro.
- `npm run build --workspace apps/api`, `apps/site`, `apps/web`, `apps/admin`: saída 0 nos quatro.
- Testes focados da API (module-catalog, site-commercial, access, access-enforcement, guide, schema-migrations): 44/44 (executado antes da integração, sobre o mesmo código dessas áreas).

## Produção (checagem somente leitura)
- `https://rm-restaurant-site.vercel.app/` — HTTP 200.
- `https://rm-restaurant-api.onrender.com/api/v1/health` — HTTP 200.
- `https://www.rmrestaurant.com.br/` — HTTP 307 com `location: /login` (o domínio não está servindo o site comercial; ver `PENDENCIAS-EXTERNAS.md`).

## Segurança
- A rota `apps/site/src/app/api/__diag/route.ts` (sonda sem autenticação que grava `?query` em `/tmp/rm-diag.log`) veio do commit remoto `0d79d26` e continua no repositório; a remoção (`git rm` + commit) ficou bloqueada pelo gate de aprovação.
- Nenhum segredo foi adicionado ao repositório; conexões de banco e chaves continuam por variáveis de ambiente.

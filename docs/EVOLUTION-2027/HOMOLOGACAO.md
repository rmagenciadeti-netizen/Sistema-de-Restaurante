# RM Restaurant Evolution 2027 — Homologação

Registro das verificações reais executadas em 01/01/2027 sobre a árvore local (`main`, base `bfd3ae1` + commit de documentação desta rodada).

## Verificações de código
- `npx tsc --noEmit` em `apps/api`, `apps/web`, `apps/admin` e `apps/site`: saída 0 nos quatro.
- `npm run build --workspace apps/api`: saída 0.
- `npm run build --workspace apps/web`: saída 0.
- `npm run build --workspace apps/admin`: saída 0.
- `npm run build --workspace apps/site`: saída 0.
- `npm test --workspace apps/web`: `tests 201`, `pass 201`, `fail 0`, `web_tests_exit=0`.

## Suíte da API (rodada final, 01/01/2027)
- Causa das falhas anteriores confirmada como ambiental: o job de desenvolvimento `api-local-4000` (pid 1384) mantinha conexões com o banco de teste `rm_test` (127.0.0.1:5433) e o registro global `WhatsappManager`, interferindo nos testes de sessão/worker do WhatsApp. O job foi encerrado, `rm_test` foi resetado com `bash scripts/test-db.sh -- reset` e a porta 4000 ficou livre, sem conexões externas no banco antes da execução.
- `node --import tsx --test --test-force-exit --test-concurrency=1 $(find src -name '*.test.ts')` com `RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1` em `rm_test` exclusivo: `tests 1225`, `pass 1225`, `fail 0`, `cancelled 0`, `skipped 0`, `duration_ms 589475.9`, `api_suite_exit=0` (log `/tmp/api-suite-final-20270101b.log`).
- Falhas reproduzidas com o pid 1384 ativo: `apps/api/src/routes/whatsapp-inbound-resilience.integration.test.ts:424` (heartbeat/sessão `CONNECTED`) e `apps/api/src/routes/whatsapp-order-alerts.integration.test.ts:75` (`workerOnline` verdadeiro). Após encerrar o job e resetar o banco, os dois arquivos passaram: `32` testes, `32` passaram, `0` falharam (log `/tmp/wa-iso-after-stop.log`).
- Testes de WhatsApp no banco recém-resetado (`wa-comunicacao.test.ts`, `whatsapp-inbound-resilience.integration.test.ts`, `whatsapp-order-alerts.integration.test.ts`): `tests 54`, `pass 54`, `fail 0`, `whatsapp_tests_exit=0` (log `/tmp/whatsapp-tests-final.log`).
- `apps/api/src/lib/wa-comunicacao.test.ts`: `tests 22`, `pass 22`, `fail 0`.
- Causa da falha antiga de campanha: o teste "promotion campaign sends the current promotional price from Produtos" usava `startsAt: 2026-01-01` e `endsAt: 2027-01-01` comparados com a data real; em 01/01/2027 a promoção já estava vencida. A fixture passou a usar `Date.now() ± 1 dia`, mantendo o mesmo comportamento testado.

## Sonda `__diag` e cabeçalhos do site (verificação local)
- Servidor `next start` do `apps/site` na porta 3199 (encerrado depois):
  - `GET /` → `200`.
  - `GET /api/__diag?probe=1` → `404`.
  - Cabeçalhos presentes: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Content-Security-Policy: frame-ancestors 'none'`.
  - `/tmp/rm-diag.log` não existe.

## Produção (somente leitura, 01/01/2027)
- `https://rm-restaurant-site.vercel.app/` → HTTP 200.
- `https://rm-restaurant-api.onrender.com/api/v1/health` → HTTP 200, cabeçalhos `content-security-policy`, `referrer-policy: no-referrer`, `strict-transport-security`, `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`.
- `https://www.rmrestaurant.com.br/` → HTTP 307 para `https://www.rmrestaurant.com.br/login` (domínio no app de login, não no site comercial).
- `https://rmrestaurant.com.br/` → sem resposta na checagem.

## Preview local
- API local na porta 4000 (`api-local-4000`, pid 1384) foi encerrada para isolar o banco de testes; porta 4000 livre.
- Portas 3000/3001 (apps/admin e apps/web em dev) foram conferidas anteriormente (307 → `/login`), não reverificadas nesta rodada final.
- Não foram executadas checagens de navegador (Playwright) nesta rodada.

## O que não foi homologado
- Cenários de ponta a ponta em navegador (venda WhatsApp, cardápio, PDV, entrega rastreada, edição/publicação de plano, suspensão de módulo, sincronização de estoque, emissão fiscal, falha/recuperação de integração) — apenas os testes automatizados que cobrem esses fluxos.
- Deploy de produção, troca de domínio e migrações no Supabase não executados.

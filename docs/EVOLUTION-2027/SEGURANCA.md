# RM Restaurant Evolution 2027 — Segurança

Auditoria feita sobre a árvore local em 01/01/2027 (código + cabeçalhos observados em produção).

## Verificado no código
- **Cabeçalhos HTTP da API**: `helmet()` global (`apps/api/src/index.ts:111`). Em produção (`/api/v1/health`) foram observados `content-security-policy`, `referrer-policy: no-referrer`, `strict-transport-security`, `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`.
- **CORS**: lista fechada de origens (`parseAllowedOrigins` valida `http(s)://host` exato; requisição de origem não listada falha com `OriginNotAllowedError` — `apps/api/src/index.ts:112-130`), somada a `RM_RESTAURANT_URL` e `RM_ADMIN_URL`.
- **Sessão**: cookie de sessão `httpOnly` + cookie CSRF de duplo envio (`apps/api/src/lib/session-cookie.ts:45-51`); escritas exigem `x-csrf-token` e `Origin` do próprio host (`CSRF_INVALID`).
- **Rate limiting**: `express-rate-limit` em `/api/v1` — 3000/15min por sessão autenticada, 300/15min para anônimos, 1500 no print-agent, 1000 em `/inbound` e `/payments/webhook`, 1000 e 90 por link em `/public/contracts` (`apps/api/src/index.ts:143-164`).
- **Permissões**: catálogo de acesso em `apps/api/src/lib/access/catalog/*.ts`; `access.test.ts` e `access-enforcement.integration.test.ts` falham se existir rota sem permissão declarada.
- **Isolamento multi-tenant**: coberto pelos testes de integração da API (sessão, permissões e isolamento entre estabelecimentos).
- **Fronteiras das telas**: `apps/web` e `apps/admin` enviam `X-Frame-Options: DENY` e CSP com nonce por requisição (`apps/web/next.config.ts:6-9`, `apps/admin/next.config.ts:6-9`, `apps/web/lib/csp.ts`).
- **Segredos**: `JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `FISCAL_ENCRYPTION_KEY` e `DATABASE_URL` vêm do ambiente; em `NODE_ENV=production` a API recusa iniciar com valores ausentes, curtos ou de exemplo (`.env.example:88`).
- **Certificados bancários**: ficam selados em `BankCredentialFile`, nunca no texto de `BankProviderConfig` nem em respostas/auditoria; substituir exige `replace: true` (409 caso contrário).

## Sonda de diagnóstico (apps/site/src/app/api/__diag/route.ts)
- Era um `GET` público, sem autenticação, que anexava `url.search` em `/tmp/rm-diag.log`.
- Nenhum outro arquivo do repositório referenciava `__diag` ou `rm-diag` (busca em `apps`, `packages`, `scripts`, `docs`).
- Nesta rodada a rota foi **neutralizada**: passou a responder `404` sem gravar nada (a exclusão do arquivo via `git rm` depende de aprovação expressa do proprietário).

## Cabeçalhos do site comercial
- Antes desta rodada o site (`rm-restaurant-site.vercel.app`) só enviava HSTS.
- `apps/site/next.config.mjs` agora envia `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` e `Content-Security-Policy: frame-ancestors 'none'` em todas as rotas. Build do site validado localmente; efeito em produção depende do próximo deploy.

## Domínio
- `https://www.rmrestaurant.com.br/` responde `307` para `https://www.rmrestaurant.com.br/login` com CSP de nonce — ou seja, o domínio está apontado para a aplicação de login, não para o projeto do site comercial. `https://rm-restaurant-site.vercel.app/` responde `200` e a API `200`.
- A correção exige troca de domínio no painel da Vercel (operação externa, depende de aprovação e de acesso à API da Vercel, que este ambiente não alcança sem liberar `api.vercel.com`).

## Lacunas e riscos restantes
- Exclusão definitiva de `apps/site/src/app/api/__diag/route.ts` pendente de aprovação.
- Deploy do site/web/admin e ajuste do domínio na Vercel não executados (exigem aprovação expressa).
- Auditoria de cabeçalhos do site e do admin só foi feita sobre o código e o build local, não sobre um deploy novo.

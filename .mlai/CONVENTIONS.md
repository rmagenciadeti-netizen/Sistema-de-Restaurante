# Conventions

## Guards (added after a mistake repeated)
- Every link added to the site must point to a page that exists in the build.
- Report a test, build or fix as passing only after running it in the same task; quote the command and its result, and write "Not verified:" otherwise.
- The sidebar lives in apps/web/lib/menu-catalog.ts: each screen has one href in one business group (no duplicates, keep existing routes/permissions). When adding a screen, add it to a group and to the permission mapping tests.
- POST /cash/payments expects `amount` as a number (Zod moneySchema rejects strings). Send `Math.round(Number(total) * 100) / 100`, not `.toFixed(2)`.
- For PDV sales, open the cash session for the same unit the PDV uses (Unidade Matriz); the /cash form defaults to "Unidade padrão da conta" (unitId null) when the admin has no unit.
- Fix overflow, clipped text, overlap and low contrast that the browser check reports before calling UI work done.
- Bank credential certificates (`certificatePfx`) are upload files (`type: 'file'`) stored sealed in `BankCredentialFile`, never as text in `BankProviderConfig`, never in responses/audit logs. Convert to base64 only in memory when the probe needs mTLS. Replacing an existing file requires `replace: true` (409 otherwise); removing deletes the row and invalidates the last test.
- Before finishing, stop the servers and background commands you started; long-lived work goes in a job or the preview.
- New API route = declare it in the access catalog (apps/api/src/lib/access/catalog/*.ts) in the same change; `access.test.ts` and `access-enforcement.integration.test.ts` fail with "endpoints of the restaurant app without a permission" otherwise. Then run `node --import tsx scripts/generate-access-screens.mjs`.
- A new settings section (SETTINGS_SECTIONS in apps/api/src/lib/settings.ts) also needs a `PUT /settings/<section>` rule in the catalog.
- Changing a screen label/tab under apps/web/app resets the guide index: run `node --import tsx scripts/generate-guide-screens.mjs` (the `guide.test.ts --check` fails otherwise).

## Running the API suite
- Test DB: `npm run db:test` (scripts/test-db.sh) starts/reuses a PostgreSQL on 127.0.0.1:5433 (cluster in /tmp/rm-test-pg, trust auth as postgres), creates `rm_test` and runs `prisma migrate deploy`; `npm run db:test -- reset` drops and recreates `rm_test` (use it before a full run, the tests leave data behind); `npm run db:test -- stop` stops it. The old `db-test-data/` dir in the repo is a Windows PostgreSQL 19 cluster and does not boot on the Linux PostgreSQL 15.
- Always run the full suite sequentially: `node --import tsx --test --test-force-exit --test-concurrency=1 $(find src -name '*.test.ts')` with `RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1 DATABASE_URL='postgresql://postgres@127.0.0.1:5433/rm_test?schema=public'`, plus JWT_SECRET, MFA_ENCRYPTION_KEY (64 hex) — without MFA_ENCRYPTION_KEY the "NÃO ENVIADAS" outbox test is skipped. Parallel runners (default concurrency) share one test DB and fail randomly (~45 s in); sequential takes ~8-9 min and is the real result (1148/1148).
- Outbox TTL closes undeliverable `WhatsappMessage` rows with error `'EXPIRED'` (and syncs the campaign event): keep that exact code — `whatsapp-inbound-resilience.integration.test.ts` asserts `error === 'EXPIRED'`. Do not invent new codes like `EXPIRED_NO_DELIVERY`.
- The seller's number parsing lives in `whatsapp-agent/numbers.ts` (`quantityIn` reads digit and word quantities); `local.ts` normalizes `3x`/`2 x` multipliers to a plain quantity before intent matching, and "troca X por Y" picks the option from the words after "por".

## Testing the API with curl (cookie sessions)
- Login returns a `Set-Cookie` session; writes need the double-submit CSRF: read the `rm_csrf` cookie from the cookie jar and echo it in `x-csrf-token`, and send `Origin` equal to the API's own host (e.g. `http://127.0.0.1:4000`) or the request dies with `CSRF_INVALID`.
- Browser-check logins need a pause (press Tab) between fill and submit, or the form posts empty fields and returns 400.
- QA promo flow: create product → promotion (`POST /api/v1/promotions`) → `PATCH/POST /whatsapp/comunicacao/marketing/promotions/:id` (select/publish/pause/cancel/schedule); expired promotions get 400 on publish/schedule. Product has no DELETE: deactivate with `PATCH /products/:id {"active":false}` and mark the name "(removido)".

## RM Comunicação 360° (WhatsApp marketing, birthdays, reports)
- All automatic outbound WhatsApp messages go through the `WhatsappMessage` outbox (QR session manager or Cloud worker sends; retries/status/history are free). Never call the socket/provider directly from a feature.
- Marketing/birthday/report sends must carry a `dedupKey` (`campaign:{id}:{digits}`, `birthday:{day}:{digits}`, `rsched:{slot}:{kind}:{digits}`, `courier:{orderId}`). The unique `(tenantId, dedupKey)` index makes retries and double schedules idempotent; catch P2002 and treat as already sent.
- WhatsApp submodules (`wa-seller`, `wa-order-notices`, `wa-marketing`, `wa-birthdays`, `wa-campaigns`, `wa-reports`) are branches of the `whatsapp` module: `SUBMODULE_PARENTS` in apps/api/src/lib/licensing.ts must match `dependsOn` in MODULE_CATALOG. `effectiveModules` makes a child inherit from the parent (no row = inherited), suspends only that branch when the tenant has a `blocked` row, and ignores a child grant without the parent. A tenant with no license row stays unrestricted (`req.auth.modules` is undefined).
- The PUT /tenants/:id/license endpoint records a `blocked` TenantModule row for every submodule left out while its parent is granted; GET /:id/license returns the effective list (inherited children included) so the licenses page shows and toggles them.
- New screens under RM Comunicação: /marketing (campaigns, module `wa-marketing`/`wa-campaigns`), /birthdays (`wa-birthdays`), /wa-reports (`wa-reports`); API lives under /api/v1/whatsapp/comunicacao/* and enforces each submodule with `moduleDenied`/`moduleDeniedAny` (also declared in apps/api/src/lib/access/catalog/crm.ts and regenerated with `node --import tsx scripts/generate-access-screens.mjs`).
- Promoções de Produtos são a única fonte de preço/validade para o RM Marketing: `MarketingPromotion` guarda só seleção/publicação/frequência/público; preços e status vêm de `Promotion` em `apps/api/src/lib/marketing-promotions.ts` (promoção vencida/pausada nunca é divulgada; publicar e enviar são independentes).
- New Prisma migrations: `packages/db/prisma/migrations/<timestamp>_<name>/migration.sql`, idempotent (DO blocks for enums/FKs, IF NOT EXISTS everywhere); `node scripts/check-migrations.mjs` audits count.

@echo off
cd /d %~dp0apps\api
set DATABASE_URL=postgresql://postgres:postgres@localhost:5433/rmtest?schema=public
set RUN_DB_TESTS=1
set JWT_SECRET=ffffffffffffffffffffffffffffffff
set MFA_ENCRYPTION_KEY=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=
node --import tsx --test src/lib/access/access.test.ts src/routes/access-groups.integration.test.ts src/routes/access-enforcement.integration.test.ts src/routes/tenant-isolation.integration.test.ts src/routes/bank-accounts.integration.test.ts src/routes/marketplace-credentials.integration.test.ts src/routes/payments-sync.integration.test.ts src/routes/tef.integration.test.ts src/routes/tef-operations.integration.test.ts src/routes/inbound.integration.test.ts src/lib/ifood-poll.integration.test.ts src/lib/inbound-orders.integration.test.ts src/lib/marketplace-ifood.test.ts src/lib/providers-cielo.test.ts src/lib/integration-secrets.test.ts src/lib/worker-health.test.ts src/routes/worker-runtime.integration.test.ts src/routes/finance-closing.integration.test.ts src/routes/migrations-finance.integration.test.ts > ..\..\api-all.log 2>&1
echo EXIT=%ERRORLEVEL% > ..\..\api-all-exit.txt

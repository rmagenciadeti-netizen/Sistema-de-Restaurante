import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { openBankCredentials } from '../lib/bank-credentials';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Own file/process: own API rate-limit budget.
const enabled = process.env.RUN_DB_TESTS === '1';
const setTestEnv = (name: string, value: string) => { process.env[name] = value; };

test('Bank credentialing center: catalog, sealed storage, real connection probe, permissions, audit, tenant isolation and Open Finance account selection', { skip: !enabled, timeout: 180_000 }, async t => {
  setTestEnv('JWT_SECRET', randomBytes(32).toString('hex'));
  setTestEnv('MFA_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  setTestEnv('FISCAL_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  setTestEnv('RM_RESTAURANT_URL', 'https://restaurant.example');
  setTestEnv('RM_ADMIN_URL', 'https://admin.example');
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await response.text();
    const parsed = response.status === 204 || !text ? null : JSON.parse(text);
    return { status: response.status, body: parsed as any, text };
  };
  const suffix = randomBytes(4).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${suffix}`, slug: `${label}-${suffix}`.toLowerCase(), status: 'ACTIVE' } });
    const tokens = {} as Record<'ADMIN' | 'CASHIER', string>;
    for (const role of [UserRole.ADMIN, UserRole.CASHIER] as const) {
      const user = await prisma.user.create({ data: { tenantId: tenant.id, name: role, email: `${role}-${label}-${suffix}@test.local`, passwordHash: 'x', role } });
      tokens[role] = signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: null, role });
    }
    return { tenant, tokens };
  };
  const A = await makeTenant('bankcred'); const B = await makeTenant('bankcredx');

  // Local fake institution endpoints: real HTTP server to prove the probe performs a real authenticated call.
  const validSecret = 'sk_test_VALID_SECRET_123';
  const bank = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/token') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const auth = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString('utf8');
        const [clientId, clientSecret] = auth.split(':');
        if (clientId === 'app-1' && clientSecret === validSecret && form.get('grant_type') === 'client_credentials') {
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ access_token: 'tok_abc', token_type: 'Bearer', expires_in: 300 }));
        } else if (clientId === 'app-1' && clientSecret === validSecret && form.get('grant_type') === 'password' && form.get('username') === 'cresol-user' && form.get('password') === 'cresol-pass') {
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ access_token: 'tok_cresol' }));
        } else {
          res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid_client', error_description: 'Invalid client credentials' }));
        }
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/users/me') {
      if (req.headers.authorization === 'Bearer bearer-token-ok') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 123 })); }
      else { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: 'unauthorized' })); }
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const bankPort = await new Promise<number>(resolve => bank.listen(0, '127.0.0.1', () => resolve((bank.address() as AddressInfo).port)));
  const bankBase = `http://127.0.0.1:${bankPort}`;

  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await new Promise<void>(resolve => bank.close(() => resolve()));
    const ids = [A.tenant.id, B.tenant.id];
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  await t.test('catalog lists each institution with its own services and fields; cashier is refused', async () => {
    const list = await call('GET', '/rm-connect/bank-credentials', A.tokens.ADMIN);
    assert.equal(list.status, 200, list.text);
    assert.equal(list.body.items.length, 15);
    const cresol = list.body.items.find((item: any) => item.institution === 'cresol');
    assert.ok(cresol, 'Cresol is in the credentialing catalog');
    assert.deepEqual(cresol.services.map((service: any) => service.key), ['boleto']);
    const boleto = cresol.services[0];
    assert.equal(boleto.grantType, 'password');
    assert.deepEqual(boleto.fields.filter((field: any) => field.required).map((field: any) => field.key).sort(), ['apiUrl', 'clientId', 'clientSecret', 'password', 'tokenUrl', 'username']);
    const nubank = list.body.items.find((item: any) => item.institution === 'nubank');
    assert.deepEqual(nubank.services, [], 'Nubank keeps the documented PJ limitation');
    const sicoob = list.body.items.find((item: any) => item.institution === 'sicoob');
    assert.ok(sicoob.services.some((service: any) => service.key === 'boleto'), 'bank services include boleto');
    assert.ok(sicoob.services.some((service: any) => service.key === 'dda'), 'bank services include DDA');
    assert.equal((await call('GET', '/rm-connect/bank-credentials', A.tokens.CASHIER)).status, 403);
    assert.equal((await call('GET', '/rm-connect/bank-credentials/inexistente', A.tokens.ADMIN)).status, 404);
  });

  await t.test('validation: unknown institution/service/fields and bad values are refused without storing anything', async () => {
    assert.equal((await call('PUT', '/rm-connect/bank-credentials/sicoob/inexistente', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: { clientId: 'x' } })).status, 404);
    assert.equal((await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: { bogus: 'x' } })).status, 400);
    assert.equal((await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'PRODUCTION', credentials: { tokenUrl: 'http://api.example.com/token' } })).status, 400);
    assert.equal((await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'PRODUCTION', credentials: { certificatePfx: 'não é base64' } })).status, 400);
    assert.equal((await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: {} })).status, 400);
    assert.equal(await prisma.bankProviderConfig.count({ where: { tenantId: A.tenant.id } }), 0, 'refused attempts stored nothing');
  });

  await t.test('credentials are sealed at rest, merged on re-save and the API never returns values', async () => {
    const saved = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION',
      credentials: { clientId: 'app-1', clientSecret: validSecret, tokenUrl: `${bankBase}/token`, apiUrl: bankBase },
    });
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual(saved.body.configuredKeys, ['apiUrl', 'clientId', 'clientSecret', 'tokenUrl']);
    assert.ok(saved.body.missingRequired.includes('certificatePfx') && saved.body.missingRequired.includes('certificatePassword'), 'partial save reports what is missing');
    assert.ok(!saved.text.includes(validSecret), 'response never contains the secret');
    const row = await prisma.bankProviderConfig.findUniqueOrThrow({ where: { tenantId_institution_service_environment: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION' } } });
    assert.ok(row.credentialsEnc && !row.credentialsEnc.includes(validSecret), 'sealed at rest');
    const opened = openBankCredentials(A.tenant.id, 'sicoob', 'pix', 'HOMOLOGATION', row.credentialsEnc!);
    assert.equal(opened.clientId, 'app-1');
    assert.equal(opened.clientSecret, validSecret);
    const view = await call('GET', '/rm-connect/bank-credentials/sicoob', A.tokens.ADMIN);
    assert.equal(view.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION.status, 'INCOMPLETE');
    // Merge keeps the previous secret when only another field is re-saved.
    const merged = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: { clientId: 'app-2' } });
    assert.equal(merged.status, 200);
    const row2 = await prisma.bankProviderConfig.findUniqueOrThrow({ where: { tenantId_institution_service_environment: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION' } } });
    const opened2 = openBankCredentials(A.tenant.id, 'sicoob', 'pix', 'HOMOLOGATION', row2.credentialsEnc!);
    assert.equal(opened2.clientId, 'app-2');
    assert.equal(opened2.clientSecret, validSecret);
    // Clear a single key.
    const cleared = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: {}, clearCredentials: ['clientId'] });
    assert.equal(cleared.status, 200);
    assert.ok(!cleared.body.configuredKeys.includes('clientId'));
    assert.ok(cleared.body.configuredKeys.includes('clientSecret'));
    // Tenant isolation: B sees nothing of A.
    const viewB = await call('GET', '/rm-connect/bank-credentials/sicoob', B.tokens.ADMIN);
    assert.equal(viewB.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION.status, 'NOT_CONFIGURED');
  });

  await t.test('connection test performs a real OAuth2 call: incomplete is refused, wrong secret fails, right secret marks TEST_OK', async () => {
    const incomplete = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(incomplete.status, 409, 'incomplete credentials cannot be tested');
    assert.ok(incomplete.body.missingRequired.includes('clientId') || incomplete.body.missingRequired.includes('certificatePfx'));
    const saved = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION',
      credentials: { clientId: 'app-1', clientSecret: validSecret, certificatePfx: Buffer.from('test-pfx').toString('base64'), certificatePassword: 'cert-pass', tokenUrl: `${bankBase}/token`, apiUrl: bankBase },
    });
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual(saved.body.missingRequired, []);
    // Wrong secret → institution answers 401 and the failure is recorded honestly.
    await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: { clientSecret: 'wrong-secret' } });
    const failed = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(failed.status, 200, failed.text);
    assert.equal(failed.body.ok, false);
    assert.equal(failed.body.status, 'TEST_FAILED');
    assert.match(failed.body.message, /HTTP 401/);
    const afterFail = await prisma.bankProviderConfig.findUniqueOrThrow({ where: { tenantId_institution_service_environment: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION' } } });
    assert.equal(afterFail.lastTestOk, false);
    // Right secret → token issued by the local server → TEST_OK. Changing the credential resets the old evidence.
    await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: { clientSecret: validSecret } });
    const reset = await prisma.bankProviderConfig.findUniqueOrThrow({ where: { tenantId_institution_service_environment: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION' } } });
    assert.equal(reset.lastTestOk, null, 'changed credentials invalidate the previous test');
    const passed = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(passed.status, 200, passed.text);
    assert.equal(passed.body.ok, true, passed.text);
    assert.equal(passed.body.status, 'TEST_OK');
    const view = await call('GET', '/rm-connect/bank-credentials/sicoob', A.tokens.ADMIN);
    assert.equal(view.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION.status, 'TEST_OK');
    assert.equal(view.body.services.find((service: any) => service.key === 'pix').environments.PRODUCTION.status, 'NOT_CONFIGURED');
  });

  await t.test('Cresol boleto (password grant) and Mercado Pago (Bearer) probes run real authenticated calls', async () => {
    const cresol = await call('PUT', '/rm-connect/bank-credentials/cresol/boleto', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION',
      credentials: { username: 'cresol-user', password: 'cresol-pass', clientId: 'app-1', clientSecret: validSecret, tokenUrl: `${bankBase}/token`, apiUrl: bankBase },
    });
    assert.equal(cresol.status, 200, cresol.text);
    assert.deepEqual(cresol.body.missingRequired, []);
    const cresolTest = await call('POST', '/rm-connect/bank-credentials/cresol/boleto/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(cresolTest.body.ok, true, cresolTest.text);
    const mp = await call('PUT', '/rm-connect/bank-credentials/mercadopago/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', credentials: { accessToken: 'bearer-token-ok', apiUrl: bankBase, probePath: '/users/me' },
    });
    assert.equal(mp.status, 200, mp.text);
    const mpTest = await call('POST', '/rm-connect/bank-credentials/mercadopago/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(mpTest.body.ok, true, mpTest.text);
    await call('PUT', '/rm-connect/bank-credentials/mercadopago/pix', A.tokens.ADMIN, { environment: 'HOMOLOGATION', credentials: { accessToken: 'bad-token' } });
    const mpFail = await call('POST', '/rm-connect/bank-credentials/mercadopago/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(mpFail.body.ok, false);
    assert.match(mpFail.body.message, /HTTP 401/);
  });

  await t.test('deleting credentials clears both environments and is audited without values', async () => {
    const deleted = await call('DELETE', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN);
    assert.equal(deleted.status, 200, deleted.text);
    const rows = await prisma.bankProviderConfig.findMany({ where: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix' } });
    assert.ok(rows.every(row => row.credentialsEnc === null && row.lastTestOk === null));
    const view = await call('GET', '/rm-connect/bank-credentials/sicoob', A.tokens.ADMIN);
    assert.equal(view.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION.status, 'NOT_CONFIGURED');
    const testAfterClear = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(testAfterClear.status, 409);
    const audits = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, action: { in: ['BANK_CREDENTIALS_UPDATED', 'BANK_CREDENTIALS_TESTED', 'BANK_CREDENTIALS_CLEARED'] } } });
    assert.ok(audits.length >= 4, 'credential actions are audited');
    assert.ok(!JSON.stringify(audits.map(audit => audit.metadata)).includes(validSecret), 'audit never carries secret values');
  });

  await t.test('Open Finance account selection: one account per operation, only from an active consent, cleared on revoke', async () => {
    const created = await call('POST', '/rm-connect/bank-connections', A.tokens.ADMIN, { institution: 'cresol' });
    assert.equal(created.status, 201, created.text);
    const connectionId = created.body.id;
    const active = await call('PATCH', `/rm-connect/bank-connections/${connectionId}`, A.tokens.ADMIN, {
      status: 'ACTIVE', consentId: 'consent-123', expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      accounts: [
        { id: 'acc-1', name: 'Conta principal', number: '12345-6', agency: '0101', type: 'CHECKING', holderName: 'RM Teste LTDA' },
        { id: 'acc-2', name: 'Conta Pix', number: '54321-0', agency: '0101', type: 'PAYMENT' },
      ],
    });
    assert.equal(active.status, 200, active.text);
    const selectStatement = await call('PUT', '/rm-connect/bank-connections/selection', A.tokens.ADMIN, { operation: 'statement', bankConnectionId: connectionId, externalAccountId: 'acc-1' });
    assert.equal(selectStatement.status, 200, selectStatement.text);
    assert.equal(selectStatement.body.accountLabel, 'Conta principal');
    const selectPix = await call('PUT', '/rm-connect/bank-connections/selection', A.tokens.ADMIN, { operation: 'pix_statement', bankConnectionId: connectionId, externalAccountId: 'acc-2' });
    assert.equal(selectPix.status, 200, selectPix.text);
    const list = await call('GET', '/rm-connect/bank-connections/selection', A.tokens.ADMIN);
    assert.equal(list.status, 200, list.text);
    assert.equal(list.body.available.length, 2);
    assert.equal(list.body.operations.find((item: any) => item.operation === 'statement').selected.externalAccountId, 'acc-1');
    assert.equal(list.body.operations.find((item: any) => item.operation === 'pix_statement').selected.externalAccountId, 'acc-2');
    assert.equal((await call('PUT', '/rm-connect/bank-connections/selection', A.tokens.ADMIN, { operation: 'statement', bankConnectionId: connectionId, externalAccountId: 'acc-999' })).status, 400);
    assert.equal((await call('PUT', '/rm-connect/bank-connections/selection', B.tokens.ADMIN, { operation: 'statement', bankConnectionId: connectionId, externalAccountId: 'acc-1' })).status, 404);
    const view = await call('GET', '/rm-connect/bank-credentials/cresol', A.tokens.ADMIN);
    assert.equal(view.body.openFinance.accounts.length, 2);
    assert.equal(view.body.openFinance.accounts[0].agency, '0101');
    const revoked = await call('DELETE', `/rm-connect/bank-connections/${connectionId}`, A.tokens.ADMIN);
    assert.equal(revoked.status, 200);
    assert.equal(await prisma.bankOperationAccount.count({ where: { tenantId: A.tenant.id, bankConnectionId: connectionId } }), 0);
    const created2 = await call('POST', '/rm-connect/bank-connections', A.tokens.ADMIN, { institution: 'sicoob' });
    assert.equal((await call('PUT', '/rm-connect/bank-connections/selection', A.tokens.ADMIN, { operation: 'statement', bankConnectionId: created2.body.id, externalAccountId: 'acc-1' })).status, 409);
    const audits = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, action: 'BANK_OPERATION_ACCOUNT_SELECTED' } });
    assert.equal(audits.length, 2);
  });
});

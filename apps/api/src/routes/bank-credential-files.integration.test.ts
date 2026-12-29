import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { openBankCredentials, readRowCredentials } from '../lib/bank-credentials';
import { credentialsWithCredentialFiles, openCredentialFile } from '../lib/bank-credential-files';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Own file/process: own API rate-limit budget.
const enabled = process.env.RUN_DB_TESTS === '1';
const setTestEnv = (name: string, value: string) => { process.env[name] = value; };
const pfxBase64 = readFileSync(join(__dirname, 'fixtures', 'test-a1.pfx.b64'), 'utf8').trim();

test('Bank credential files: real PKCS#12 upload, validation, sealed storage, replacement, password recheck, probe, permissions, tenant isolation and audit', { skip: !enabled, timeout: 180_000 }, async t => {
  setTestEnv('JWT_SECRET', randomBytes(32).toString('hex'));
  setTestEnv('MFA_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  setTestEnv('FISCAL_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  setTestEnv('BANK_CREDENTIALS_ENV', 'test');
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
  const A = await makeTenant('bankfile'); const B = await makeTenant('bankfilex');

  const validSecret = 'sk_test_VALID_SECRET_FILES';
  const bank = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/token') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const auth = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString('utf8');
        const [clientId, clientSecret] = auth.split(':');
        const form = new URLSearchParams(body);
        if (clientId === 'app-1' && clientSecret === validSecret && form.get('grant_type') === 'client_credentials') {
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ access_token: 'tok_abc', token_type: 'Bearer', expires_in: 300 }));
        } else {
          res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid_client' }));
        }
      });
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
    await prisma.bankCredentialFile.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.bankProviderConfig.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  await t.test('upload refuses wrong extension, fake PKCS#12, wrong password and missing password without storing a file', async () => {
    const put = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION',
      credentials: { clientId: 'app-1', clientSecret: validSecret, tokenUrl: `${bankBase}/token`, apiUrl: bankBase },
    });
    assert.equal(put.status, 200, put.text);
    assert.ok(put.body.missingRequired.includes('certificatePfx'));
    assert.ok(put.body.missingRequired.includes('certificatePassword'));

    const noPassword = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'e-cnpj.pfx', contentBase64: pfxBase64,
    });
    assert.equal(noPassword.status, 400, noPassword.text);
    assert.match(noPassword.body.message, /senha do certificado/i);

    const wrongExtension = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'certificado.txt', contentBase64: pfxBase64, password: 'teste123',
    });
    assert.equal(wrongExtension.status, 422, wrongExtension.text);
    assert.match(wrongExtension.body.message, /Formato não aceito/);

    const fakePfx = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'falso.pfx', contentBase64: Buffer.from('isto nao e um certificado').toString('base64'), password: 'teste123',
    });
    assert.equal(fakePfx.status, 422, fakePfx.text);
    assert.match(fakePfx.body.message, /PKCS#12/);

    const wrongPassword = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'e-cnpj.pfx', contentBase64: pfxBase64, password: 'senha-errada',
    });
    assert.equal(wrongPassword.status, 422, wrongPassword.text);
    assert.match(wrongPassword.body.message, /Senha do certificado incorreta/);

    const nonFileField = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/clientId', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'clientId.pfx', contentBase64: pfxBase64, password: 'teste123',
    });
    assert.equal(nonFileField.status, 400, nonFileField.text);

    assert.equal(await prisma.bankCredentialFile.count({ where: { tenantId: A.tenant.id } }), 0, 'refused uploads stored nothing');
    assert.equal((await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.CASHIER, { environment: 'HOMOLOGATION', fileName: 'x.pfx', contentBase64: pfxBase64, password: 'teste123' })).status, 403);
  });

  await t.test('real certificate is uploaded with the saved password, validated, sealed at rest and never returned as content', async () => {
    const put = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', credentials: { certificatePassword: 'teste123' },
    });
    assert.equal(put.status, 200, put.text);

    const uploaded = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'e-CNPJ Matriz.pfx', contentBase64: pfxBase64,
    });
    assert.equal(uploaded.status, 201, uploaded.text);
    const file = uploaded.body.file;
    assert.equal(file.fieldKey, 'certificatePfx');
    assert.equal(file.fileName, 'e-CNPJ Matriz.pfx');
    assert.equal(file.extension, '.pfx');
    assert.equal(file.sizeBytes, Buffer.from(pfxBase64, 'base64').length);
    assert.equal(file.cnpj, '12345678000195');
    assert.equal(file.keyMatches, true);
    assert.ok(file.holder.length > 0);
    assert.ok(new Date(file.validTo).getTime() > Date.now());
    assert.ok(!uploaded.text.includes(pfxBase64.slice(0, 40)), 'response never contains the certificate content');
    assert.equal(uploaded.body.file.contentEnc, undefined);

    const row = await prisma.bankCredentialFile.findFirstOrThrow({ where: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION', fieldKey: 'certificatePfx' } });
    assert.ok(!row.contentEnc.includes(pfxBase64.slice(0, 40)), 'sealed at rest');
    assert.deepEqual(openCredentialFile(A.tenant.id, 'sicoob', 'pix', 'HOMOLOGATION', 'certificatePfx', row.contentEnc), Buffer.from(pfxBase64, 'base64'));
    const config = await prisma.bankProviderConfig.findFirstOrThrow({ where: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION' } });
    assert.equal(readRowCredentials(A.tenant.id, config)?.certificatePfx, undefined, 'certificate is not duplicated as text in credentials');
    const merged = await credentialsWithCredentialFiles(A.tenant.id, 'sicoob', 'pix', 'HOMOLOGATION', readRowCredentials(A.tenant.id, config) ?? {});
    assert.equal(merged.certificatePfx, pfxBase64, 'converted to base64 only when the bank API needs it');

    const view = await call('GET', '/rm-connect/bank-credentials/sicoob', A.tokens.ADMIN);
    assert.equal(view.status, 200, view.text);
    const homologation = view.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION;
    assert.equal(homologation.files.length, 1);
    assert.equal(homologation.files[0].fileName, 'e-CNPJ Matriz.pfx');
    assert.ok(homologation.configuredKeys.includes('certificatePfx'));
    assert.ok(!homologation.missingRequired.includes('certificatePfx'), 'uploaded certificate satisfies the required field');
    assert.equal(homologation.status, 'NOT_TESTED', 'all required credentials are filled, only the connection test is pending');
    assert.ok(!view.text.includes(pfxBase64.slice(0, 40)));
  });

  await t.test('replacing requires explicit confirmation, overwrites in place, and the connection probe uses the uploaded certificate', async () => {
    const duplicate = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'novo.p12', contentBase64: pfxBase64, password: 'teste123',
    });
    assert.equal(duplicate.status, 409, duplicate.text);
    assert.match(duplicate.body.message, /Substituir arquivo/);

    const replaced = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', fileName: 'novo.p12', contentBase64: pfxBase64, password: 'teste123', replace: true,
    });
    assert.equal(replaced.status, 201, replaced.text);
    assert.equal(replaced.body.file.fileName, 'novo.p12');
    assert.equal(replaced.body.file.extension, '.p12');
    const count = await prisma.bankCredentialFile.count({ where: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION', fieldKey: 'certificatePfx' } });
    assert.equal(count, 1, 'replacement does not duplicate files');

    const completed = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION',
      credentials: { clientId: 'app-1', clientSecret: validSecret, certificatePassword: 'teste123', tokenUrl: `${bankBase}/token`, apiUrl: bankBase },
    });
    assert.equal(completed.status, 200, completed.text);
    assert.deepEqual(completed.body.missingRequired, [], 'uploaded file completes the required credentials');
    assert.ok(completed.body.configuredKeys.includes('certificatePfx'));

    const tested = await call('POST', '/rm-connect/bank-credentials/sicoob/pix/test', A.tokens.ADMIN, { environment: 'HOMOLOGATION' });
    assert.equal(tested.status, 200, tested.text);
    assert.equal(tested.body.ok, true, tested.text);
    const view = await call('GET', '/rm-connect/bank-credentials/sicoob', A.tokens.ADMIN);
    const homologation = view.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION;
    assert.equal(homologation.status, 'TEST_OK');
  });

  await t.test('saving a wrong certificate password is refused while the stored password keeps working; tenant B and cashier cannot touch tenant A files', async () => {
    const wrongPassword = await call('PUT', '/rm-connect/bank-credentials/sicoob/pix', A.tokens.ADMIN, {
      environment: 'HOMOLOGATION', credentials: { certificatePassword: 'senha-errada' },
    });
    assert.equal(wrongPassword.status, 422, wrongPassword.text);
    assert.match(wrongPassword.body.message, /Senha do certificado incorreta/);
    const config = await prisma.bankProviderConfig.findFirstOrThrow({ where: { tenantId: A.tenant.id, institution: 'sicoob', service: 'pix', environment: 'HOMOLOGATION' } });
    assert.equal(openBankCredentials(A.tenant.id, 'sicoob', 'pix', 'HOMOLOGATION', config.credentialsEnc!).certificatePassword, 'teste123', 'wrong password was not stored');

    const viewB = await call('GET', '/rm-connect/bank-credentials/sicoob', B.tokens.ADMIN);
    assert.equal(viewB.status, 200, viewB.text);
    assert.deepEqual(viewB.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION.files, [], 'tenant B sees no file from tenant A');
    assert.equal((await call('DELETE', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx?environment=HOMOLOGATION', B.tokens.ADMIN)).status, 404);
    assert.equal((await call('DELETE', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx?environment=HOMOLOGATION', A.tokens.CASHIER)).status, 403);
    assert.equal(await prisma.bankCredentialFile.count({ where: { tenantId: A.tenant.id } }), 1, 'other tenant and cashier changed nothing');
  });

  await t.test('removing the file clears it, restores the requirement and records audits without content', async () => {
    const removed = await call('DELETE', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx?environment=HOMOLOGATION', A.tokens.ADMIN);
    assert.equal(removed.status, 200, removed.text);
    assert.equal(removed.body.removed, true);
    assert.equal((await call('DELETE', '/rm-connect/bank-credentials/sicoob/pix/files/certificatePfx?environment=HOMOLOGATION', A.tokens.ADMIN)).status, 404);

    const view = await call('GET', '/rm-connect/bank-credentials/sicoob', A.tokens.ADMIN);
    const homologation = view.body.services.find((service: any) => service.key === 'pix').environments.HOMOLOGATION;
    assert.deepEqual(homologation.files, []);
    assert.ok(homologation.missingRequired.includes('certificatePfx'));
    assert.equal(homologation.status, 'INCOMPLETE');

    const audits = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, action: { in: ['BANK_CREDENTIAL_FILE_UPLOADED', 'BANK_CREDENTIAL_FILE_REMOVED'] } } });
    assert.ok(audits.some(audit => audit.action === 'BANK_CREDENTIAL_FILE_UPLOADED'));
    assert.ok(audits.some(audit => audit.action === 'BANK_CREDENTIAL_FILE_REMOVED'));
    const serialized = JSON.stringify(audits.map(audit => audit.metadata));
    assert.ok(!serialized.includes(pfxBase64.slice(0, 40)), 'audit metadata never contains the certificate content');
    assert.ok(!serialized.includes('teste123'), 'audit metadata never contains the password');
  });
});

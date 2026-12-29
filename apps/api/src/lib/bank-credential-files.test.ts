import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BANK_CREDENTIAL_INSTITUTIONS, deriveBankCredentialStatus, environmentStatus, findBankServiceDef } from './bank-credentials';
import { CredentialFileError, analyzeUploadedCertificate, assertPkcs12Structure, decodeUploadedCredentialFile } from './bank-credential-files';

const pfxBase64 = readFileSync(join(__dirname, '..', 'routes', 'fixtures', 'test-a1.pfx.b64'), 'utf8').trim();
const pfxBuffer = Buffer.from(pfxBase64, 'base64');
const sicoobPix = findBankServiceDef('sicoob', 'pix');
assert.ok(sicoobPix, 'sicoob/pix is in the catalog');
const certField = sicoobPix.fields.find(field => field.key === 'certificatePfx');
assert.ok(certField, 'certificatePfx field exists');

const SECRET_KEYS = ['accessToken', 'apiKey', 'appKey', 'applicationKey', 'certificatePassword', 'clientSecret', 'password', 'webhookSecret'];

test('catalog classifies credential fields: files are upload fields, secrets are password fields, identifiers and urls stay text', () => {
  for (const institution of BANK_CREDENTIAL_INSTITUTIONS) {
    for (const service of institution.services) {
      for (const field of service.fields) {
        assert.ok(field.maxLength > 0, `${institution.slug}/${service.key}/${field.key} has maxLength`);
        if (field.key === 'certificatePfx') {
          assert.equal(field.type, 'file', `${institution.slug}/${service.key} certificatePfx is an upload field`);
          assert.deepEqual(field.accept, ['.pfx', '.p12']);
          assert.equal(field.fileKind, 'pkcs12');
          assert.ok((field.maxBytes ?? 0) > 0, 'upload limit defined');
          assert.equal(field.secret, true);
          continue;
        }
        if (field.type === 'file') {
          assert.ok(field.accept && field.accept.length > 0, `${institution.slug}/${service.key}/${field.key} declares accepted extensions`);
          assert.ok((field.maxBytes ?? 0) > 0, `${institution.slug}/${service.key}/${field.key} declares maxBytes`);
        }
        if (SECRET_KEYS.includes(field.key)) {
          assert.equal(field.type, 'password', `${institution.slug}/${service.key}/${field.key} is a protected password field`);
          assert.equal(field.secret, true, `${institution.slug}/${service.key}/${field.key} is marked secret`);
        }
        if (field.type === 'password') assert.equal(field.secret, true, `${institution.slug}/${service.key}/${field.key} password fields never echo back`);
      }
    }
  }
  assert.equal(certField.type, 'file');
});

test('upload decoding refuses wrong extension, PEM text, invalid base64 and oversized files before touching the certificate', () => {
  const expectError = (fn: () => unknown, pattern: RegExp, status?: number) => assert.throws(fn, (error: unknown) => error instanceof CredentialFileError && pattern.test(error.message) && (status === undefined || error.status === status));
  expectError(() => decodeUploadedCredentialFile(Buffer.from('abc').toString('base64'), 'certificado.txt', certField), /Formato não aceito/, 422);
  expectError(() => decodeUploadedCredentialFile('não é base64!!', 'certificado.pfx', certField), /Arquivo inválido/, 400);
  expectError(() => decodeUploadedCredentialFile('', 'certificado.pfx', certField), /Arquivo inválido/, 400);
  expectError(() => decodeUploadedCredentialFile(Buffer.from('-----BEGIN CERTIFICATE-----\nMIIB').toString('base64'), 'certificado.pfx', certField), /PEM/, 422);
  const huge = Buffer.alloc((certField.maxBytes ?? 512 * 1024) + 1, 0x30).toString('base64');
  expectError(() => decodeUploadedCredentialFile(huge, 'grande.pfx', certField), /muito grande/, 413);
  const decoded = decodeUploadedCredentialFile(pfxBase64, 'e-CNPJ A1.pfx', certField);
  assert.equal(decoded.extension, '.pfx');
  assert.equal(decoded.mimeType, 'application/x-pkcs12');
  assert.deepEqual(decoded.buffer, pfxBuffer);
});

test('PKCS#12 structure is checked from the bytes, not the extension: random bytes and DER certificates are refused', () => {
  const expectInvalid = (buffer: Buffer) => assert.throws(() => assertPkcs12Structure(buffer), (error: unknown) => error instanceof CredentialFileError && /PKCS#12/.test(error.message) && error.status === 422);
  expectInvalid(Buffer.from('conteudo qualquer chamado certificado.pfx'));
  // Self-signed X.509 DER certificate (starts with SEQUENCE, not PKCS#12 INTEGER version + authSafe ContentInfo)
  expectInvalid(Buffer.from('MIIB+jCCAWKgAwIBAgIUQ0hBTkdFLVRISVMtQ0VSVC1ERVIwDQYJKoZIhvcNAQELBQAwFDESMBAGA1UEAwwJbG9jYWxob3N0', 'base64'));
  assert.doesNotThrow(() => assertPkcs12Structure(pfxBuffer));
});

test('real PKCS#12 analysis reads holder, CNPJ, validity and private key match, and refuses the wrong password', () => {
  const analysis = analyzeUploadedCertificate(pfxBuffer, 'teste123');
  assert.equal(analysis.keyMatches, true);
  assert.equal(analysis.cnpj, '12345678000195');
  assert.ok(analysis.validTo instanceof Date && analysis.validTo.getTime() > Date.now(), 'fixture certificate is within validity');
  assert.ok(analysis.holder.length > 0);
  assert.ok(analysis.issuer.length > 0);
  assert.ok(['VALID', 'EXPIRING'].includes(analysis.status));
  assert.throws(() => analyzeUploadedCertificate(pfxBuffer, 'senha-errada'), (error: unknown) => error instanceof CredentialFileError && /Senha do certificado incorreta/.test(error.message) && error.status === 422);
  assert.throws(() => analyzeUploadedCertificate(Buffer.from('nao e um pfx'), 'teste123'), (error: unknown) => error instanceof CredentialFileError && error.status === 422);
});

test('uploaded certificate counts as a configured key and satisfies the required-field check without a text value', () => {
  const files = [{ fieldKey: 'certificatePfx' }];
  const status = environmentStatus('tenant-test', sicoobPix, 'HOMOLOGATION', undefined, files);
  assert.equal(status.configured, true);
  assert.ok(status.configuredKeys.includes('certificatePfx'));
  assert.ok(!status.missingRequired.includes('certificatePfx'));
  assert.equal(status.status, 'INCOMPLETE', 'still missing the other required credentials');

  const requiredOthers: Record<string, string> = {};
  for (const field of sicoobPix.fields) {
    if (!field.required || field.key === 'certificatePfx') continue;
    if (field.requiredIn && !field.requiredIn.includes('HOMOLOGATION')) continue;
    requiredOthers[field.key] = field.type === 'url' ? 'https://api.example.com' : 'valor';
  }
  const deriveStatus = deriveBankCredentialStatus(sicoobPix, undefined, requiredOthers, 'HOMOLOGATION', files);
  assert.equal(deriveStatus, 'NOT_TESTED');
  const rowWithoutTest = { environment: 'HOMOLOGATION', lastTestOk: null } as never;
  assert.equal(deriveBankCredentialStatus(sicoobPix, rowWithoutTest, requiredOthers, 'HOMOLOGATION', []), 'INCOMPLETE');
  assert.equal(deriveBankCredentialStatus(sicoobPix, rowWithoutTest, requiredOthers, 'HOMOLOGATION', files), 'NOT_TESTED');
});

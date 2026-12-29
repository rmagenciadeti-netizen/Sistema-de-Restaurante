import { createHash } from 'node:crypto';
import forge from 'node-forge';
import type { BankCredentialFile } from '@prisma/client';
import { prisma } from './prisma';
import { sealBufferWith, openBufferWith } from './secret-box';
import { CertificateError, checkCertificate, parsePfx } from './fiscal-certificate';
import { BANK_CREDENTIALS_ENV, readRowCredentials, type BankEnvironment, type CredentialFieldDef } from './bank-credentials';

// Arquivos de credenciamento bancário: o binário original fica selado (AES-256-GCM) no banco, nunca em pasta
// pública, nunca em log e nunca é devolvido pela API. A API expõe apenas os metadados e o resultado da validação.

export const MAX_CREDENTIAL_FILE_BYTES = 512 * 1024;
export const CREDENTIAL_FILE_EXTENSIONS: Record<'pkcs12', string[]> = { pkcs12: ['.pfx', '.p12'] };
const MIME_BY_EXTENSION: Record<string, string> = { '.pfx': 'application/x-pkcs12', '.p12': 'application/x-pkcs12' };
const PKCS7_DATA_OID = '1.2.840.113549.1.7.1';

export class CredentialFileError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

export type PublicCredentialFile = {
  fieldKey: string;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  status: string;
  validFrom: string | null;
  validTo: string | null;
  holder: string | null;
  issuer: string | null;
  serial: string | null;
  cnpj: string | null;
  icpBrasil: boolean;
  keyMatches: boolean;
  warnings: string[];
  uploadedAt: string;
  updatedAt: string;
  daysLeft: number | null;
};

const filePurpose = (tenantId: string, institution: string, service: string, environment: BankEnvironment, fieldKey: string) =>
  `bank-credential-file:${tenantId}:${institution}:${service}:${environment}:${fieldKey}`;

export const sealCredentialFile = (tenantId: string, institution: string, service: string, environment: BankEnvironment, fieldKey: string, buffer: Buffer): string =>
  sealBufferWith(filePurpose(tenantId, institution, service, environment, fieldKey), BANK_CREDENTIALS_ENV, buffer).toString('base64');

export const openCredentialFile = (tenantId: string, institution: string, service: string, environment: BankEnvironment, fieldKey: string, contentEnc: string): Buffer =>
  openBufferWith(filePurpose(tenantId, institution, service, environment, fieldKey), BANK_CREDENTIALS_ENV, Buffer.from(contentEnc, 'base64'));

const cleanFileName = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180);
};

export const fileExtension = (fileName: string): string => {
  const match = /\.[A-Za-z0-9]+$/.exec(fileName.trim());
  return match ? match[0].toLowerCase() : '';
};

const formatBytes = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function decodeUploadedCredentialFile(contentBase64: unknown, fileNameRaw: unknown, field: CredentialFieldDef): { buffer: Buffer; fileName: string; extension: string; mimeType: string } {
  const fileName = cleanFileName(fileNameRaw);
  if (!fileName) throw new CredentialFileError('Selecione o arquivo do certificado antes de enviar.', 400);
  if (typeof contentBase64 !== 'string') throw new CredentialFileError('Arquivo não recebido: selecione o arquivo do certificado novamente.', 400);
  const extension = fileExtension(fileName);
  const allowed = field.accept?.length ? field.accept.map(item => item.toLowerCase()) : CREDENTIAL_FILE_EXTENSIONS[field.fileKind ?? 'pkcs12'];
  if (!extension || !allowed.includes(extension)) {
    throw new CredentialFileError(`Formato não aceito (${extension || 'sem extensão'}): envie um arquivo ${allowed.join(' ou ')}.`, 422);
  }
  const normalized = contentBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) throw new CredentialFileError('Arquivo inválido: não foi possível ler o conteúdo enviado.', 400);
  const buffer = Buffer.from(normalized, 'base64');
  if (buffer.length === 0 || buffer.toString('base64') !== normalized) throw new CredentialFileError('Arquivo inválido: não foi possível ler o conteúdo enviado.', 400);
  if (/^-----BEGIN [A-Z ]+-----/.test(buffer.subarray(0, 64).toString('utf8'))) {
    throw new CredentialFileError(`Arquivo inválido: o conteúdo é um arquivo PEM em texto, não um certificado ${allowed.join('/')} binário. Exporte o certificado A1 em ${allowed.join('/')}.`, 422);
  }
  const maxBytes = field.maxBytes ?? MAX_CREDENTIAL_FILE_BYTES;
  if (buffer.length > maxBytes) throw new CredentialFileError(`Arquivo muito grande (${formatBytes(buffer.length)}): o limite é ${formatBytes(maxBytes)}.`, 413);
  return { buffer, fileName, extension, mimeType: MIME_BY_EXTENSION[extension] ?? 'application/octet-stream' };
}

// A extensão não prova nada: o arquivo precisa decodificar como DER e ter a estrutura de um PKCS#12
// (SEQUENCE { version INTEGER, authSafe ContentInfo com OID pkcs7-data }), e não um certificado solto ou bytes aleatórios.
export function assertPkcs12Structure(buffer: Buffer): void {
  const invalid = () => new CredentialFileError('Arquivo inválido: o conteúdo não é um certificado PKCS#12 (.pfx/.p12) válido.', 422);
  let root: forge.asn1.Asn1;
  try { root = forge.asn1.fromDer(forge.util.createBuffer(buffer.toString('binary'))); }
  catch { throw invalid(); }
  if (root.type !== forge.asn1.Type.SEQUENCE || !Array.isArray(root.value)) throw invalid();
  const parts = root.value as forge.asn1.Asn1[];
  if (parts.length < 2 || parts[0].type !== forge.asn1.Type.INTEGER || parts[1].type !== forge.asn1.Type.SEQUENCE) throw invalid();
  const oids = new Set<string>();
  const walk = (node: forge.asn1.Asn1) => {
    if (node.type === forge.asn1.Type.OID && typeof node.value === 'string') oids.add(forge.asn1.derToOid(node.value));
    if (Array.isArray(node.value)) (node.value as forge.asn1.Asn1[]).forEach(walk);
  };
  walk(parts[1]);
  if (!oids.has(PKCS7_DATA_OID)) throw invalid();
}

export type CredentialFileAnalysis = {
  status: 'VALID' | 'EXPIRING';
  validFrom: Date;
  validTo: Date;
  holder: string;
  issuer: string;
  serial: string;
  cnpj: string | null;
  icpBrasil: boolean;
  keyMatches: boolean;
  warnings: string[];
};

export function analyzeUploadedCertificate(buffer: Buffer, password: string): CredentialFileAnalysis {
  let cert: ReturnType<typeof parsePfx>;
  try { cert = parsePfx(buffer, password); }
  catch (error) {
    if (error instanceof CertificateError) throw new CredentialFileError(error.message, 422);
    throw error;
  }
  const check = checkCertificate(cert, null);
  if (check.problems.length > 0) throw new CredentialFileError(check.problems.join(' '), 422);
  return {
    status: check.state === 'EXPIRING' ? 'EXPIRING' : 'VALID',
    validFrom: cert.validFrom, validTo: cert.validTo, holder: cert.holder, issuer: cert.issuer, serial: cert.serial,
    cnpj: cert.cnpj, icpBrasil: cert.icpBrasil, keyMatches: cert.keyMatches,
    warnings: check.warnings,
  };
}

export function publicCredentialFile(row: BankCredentialFile, now = new Date()): PublicCredentialFile {
  const daysLeft = row.validTo ? Math.floor((row.validTo.getTime() - now.getTime()) / 86_400_000) : null;
  return {
    fieldKey: row.fieldKey,
    fileName: row.fileName,
    extension: row.extension,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    status: row.status,
    validFrom: row.validFrom?.toISOString() ?? null,
    validTo: row.validTo?.toISOString() ?? null,
    holder: row.holder,
    issuer: row.issuer,
    serial: row.serial,
    cnpj: row.cnpj,
    icpBrasil: row.icpBrasil,
    keyMatches: row.keyMatches,
    warnings: Array.isArray(row.warnings) ? (row.warnings as unknown[]).filter((item): item is string => typeof item === 'string') : [],
    uploadedAt: row.uploadedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    daysLeft,
  };
}

export async function listInstitutionCredentialFiles(tenantId: string, institution: string): Promise<BankCredentialFile[]> {
  return prisma.bankCredentialFile.findMany({ where: { tenantId, institution }, orderBy: { uploadedAt: 'desc' } });
}

export type SaveCredentialFileInput = {
  tenantId: string;
  institution: string;
  service: string;
  environment: BankEnvironment;
  fieldKey: string;
  field: CredentialFieldDef;
  fileName: unknown;
  contentBase64: unknown;
  password?: string | null;
  replace: boolean;
  uploadedBy?: string | null;
};

async function invalidateTest(tenantId: string, institution: string, service: string, environment: BankEnvironment) {
  await prisma.bankProviderConfig.updateMany({
    where: { tenantId, institution, service, environment },
    data: { lastTestAt: null, lastTestOk: null, lastTestMessage: null, lastTestLatencyMs: null },
  });
}

export async function saveBankCredentialFile(input: SaveCredentialFileInput): Promise<PublicCredentialFile> {
  const { tenantId, institution, service, environment, fieldKey, field } = input;
  if (field.type !== 'file') throw new CredentialFileError(`O campo "${fieldKey}" não é um campo de arquivo.`, 400);
  if ((field.fileKind ?? 'pkcs12') !== 'pkcs12') throw new CredentialFileError('Tipo de arquivo não suportado para este campo.', 400);
  const decoded = decodeUploadedCredentialFile(input.contentBase64, input.fileName, field);
  assertPkcs12Structure(decoded.buffer);

  const unique = { tenantId_institution_service_environment_fieldKey: { tenantId, institution, service, environment, fieldKey } };
  const existing = await prisma.bankCredentialFile.findUnique({ where: unique });
  if (existing && !input.replace) {
    throw new CredentialFileError('Já existe um arquivo enviado neste campo e ambiente. Use "Substituir arquivo" para trocar o certificado.', 409);
  }

  const row = await prisma.bankProviderConfig.findUnique({ where: { tenantId_institution_service_environment: { tenantId, institution, service, environment } } });
  const stored = row ? readRowCredentials(tenantId, row) ?? {} : {};
  const password = (input.password ?? '').length > 0 ? (input.password as string) : (stored.certificatePassword ?? '');
  if (!password) throw new CredentialFileError('Informe a senha do certificado digital para validar o arquivo antes de enviá-lo.', 400);

  const analysis = analyzeUploadedCertificate(decoded.buffer, password);
  const contentEnc = sealCredentialFile(tenantId, institution, service, environment, fieldKey, decoded.buffer);
  const sha256 = createHash('sha256').update(decoded.buffer).digest('hex');
  const now = new Date();
  const data = {
    fileName: decoded.fileName, extension: decoded.extension, mimeType: decoded.mimeType, sizeBytes: decoded.buffer.length, sha256, contentEnc,
    status: analysis.status, validFrom: analysis.validFrom, validTo: analysis.validTo, holder: analysis.holder, issuer: analysis.issuer,
    serial: analysis.serial, cnpj: analysis.cnpj, icpBrasil: analysis.icpBrasil, keyMatches: analysis.keyMatches, warnings: analysis.warnings,
    uploadedBy: input.uploadedBy ?? null, uploadedAt: now,
  };
  const saved = await prisma.bankCredentialFile.upsert({
    where: unique,
    create: { tenantId, institution, service, environment, fieldKey, ...data },
    update: data,
  });
  await invalidateTest(tenantId, institution, service, environment);
  return publicCredentialFile(saved, now);
}

export async function removeBankCredentialFile(tenantId: string, institution: string, service: string, environment: BankEnvironment, fieldKey: string): Promise<boolean> {
  const result = await prisma.bankCredentialFile.deleteMany({ where: { tenantId, institution, service, environment, fieldKey } });
  if (result.count > 0) await invalidateTest(tenantId, institution, service, environment);
  return result.count > 0;
}

export async function removeCredentialFilesForService(tenantId: string, institution: string, service: string, environment?: BankEnvironment): Promise<number> {
  const result = await prisma.bankCredentialFile.deleteMany({ where: { tenantId, institution, service, ...(environment ? { environment } : {}) } });
  return result.count;
}

// Used when saving a new certificate password: proves the stored file opens with it and refreshes the metadata.
export async function refreshCredentialFileWithPassword(tenantId: string, institution: string, service: string, environment: BankEnvironment, fieldKey: string, password: string): Promise<PublicCredentialFile | null> {
  const unique = { tenantId_institution_service_environment_fieldKey: { tenantId, institution, service, environment, fieldKey } };
  const row = await prisma.bankCredentialFile.findUnique({ where: unique });
  if (!row) return null;
  let buffer: Buffer;
  try { buffer = openCredentialFile(tenantId, institution, service, environment, fieldKey, row.contentEnc); }
  catch { throw new CredentialFileError('Não foi possível abrir o arquivo do certificado já enviado. Envie o arquivo novamente.', 422); }
  const analysis = analyzeUploadedCertificate(buffer, password);
  const now = new Date();
  const saved = await prisma.bankCredentialFile.update({
    where: unique,
    data: {
      status: analysis.status, validFrom: analysis.validFrom, validTo: analysis.validTo, holder: analysis.holder, issuer: analysis.issuer,
      serial: analysis.serial, cnpj: analysis.cnpj, icpBrasil: analysis.icpBrasil, keyMatches: analysis.keyMatches, warnings: analysis.warnings,
    },
  });
  return publicCredentialFile(saved, now);
}

export async function assertCredentialFilePassword(tenantId: string, institution: string, service: string, environment: BankEnvironment, password: string): Promise<void> {
  const rows = await prisma.bankCredentialFile.findMany({ where: { tenantId, institution, service, environment } });
  for (const row of rows) {
    let buffer: Buffer;
    try { buffer = openCredentialFile(tenantId, institution, service, environment, row.fieldKey, row.contentEnc); }
    catch { throw new CredentialFileError('Não foi possível abrir o arquivo do certificado já enviado. Envie o arquivo novamente.', 422); }
    analyzeUploadedCertificate(buffer, password);
  }
}

// Injects the sealed files of the environment into the credential map in memory (base64) only at the moment the
// bank API needs the PKCS#12 — e.g. the mTLS connection probe. The database never stores the certificate as text.
export async function credentialsWithCredentialFiles(
  tenantId: string,
  institution: string,
  service: string,
  environment: BankEnvironment,
  credentials: Record<string, string>,
  files?: BankCredentialFile[],
): Promise<Record<string, string>> {
  const rows = files ?? await prisma.bankCredentialFile.findMany({ where: { tenantId, institution, service, environment } });
  if (rows.length === 0) return credentials;
  const merged = { ...credentials };
  for (const row of rows) {
    try { merged[row.fieldKey] = openCredentialFile(tenantId, institution, service, environment, row.fieldKey, row.contentEnc).toString('base64'); }
    catch { /* unreadable file: probe reports missing/incomplete instead of crashing */ }
  }
  return merged;
}

// Status helpers: files count as configured keys and satisfy the required-field check.
export function fileKeysOf(files: Pick<BankCredentialFile, 'fieldKey'>[] | undefined): string[] {
  return [...new Set((files ?? []).map(file => file.fieldKey))];
}

export function withFileKeys(credentials: Record<string, string>, files: Pick<BankCredentialFile, 'fieldKey'>[] | undefined): Record<string, string> {
  const keys = fileKeysOf(files);
  if (keys.length === 0) return credentials;
  const merged = { ...credentials };
  for (const key of keys) if (!merged[key]) merged[key] = '[arquivo]';
  return merged;
}

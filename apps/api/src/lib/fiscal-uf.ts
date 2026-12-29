import { UF_FISCAL_ENDPOINTS, type UfEnv, type UfService } from './fiscal-uf-endpoints';

export type FiscalModel = 'NFE' | 'NFCE';
export type QrVersion = 2 | 3;

export const SUPPORTED_UFS = Object.keys(UF_FISCAL_ENDPOINTS).sort();
export const QR_VERSIONS: QrVersion[] = [2, 3];

export type ResolvedUfEndpoints = {
  authorizer: string;
  services: Record<UfService, string>;
  /** Public NFC-e QR Code endpoint for the selected environment (null for NF-e). */
  qrUrl: string | null;
  /** Version used when the tenant did not choose one manually. */
  defaultQrVersion: QrVersion;
};

/**
 * QR Code default per environment: model 65 v3 is the current national layout, but some
 * homologation readers still only accept v2, so v2 stays the safe default outside MT
 * (where the existing tests/flow already use v3 in homologation and v2 in production).
 */
export function defaultQrVersion(uf: string, env: UfEnv): QrVersion {
  return uf === 'MT' && env === 'HOMOLOGATION' ? 3 : 2;
}

/** Version 2 always needs the CSC; version 3 dispenses the CSC (NT 2020.001). */
export function cscRequired(version: QrVersion): boolean {
  return version < 3;
}

export function resolveUfEndpoints(uf: string, model: FiscalModel, env: UfEnv): ResolvedUfEndpoints | null {
  const key = uf.trim().toUpperCase();
  const entry = UF_FISCAL_ENDPOINTS[key];
  if (!entry) return null;
  const table = entry[model];
  const services = table?.[env];
  if (!services) return null;
  return { authorizer: entry.authorizer, services, qrUrl: model === 'NFCE' ? entry.qr?.[env] ?? null : null, defaultQrVersion: defaultQrVersion(key, env) };
}

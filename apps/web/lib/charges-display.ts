// Pure helpers for the online charges monitor (Integrações › PIX e fiscal › Cobranças online).

export type ChargeLike = { id: string; orderId: string; provider: string; method: string; status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED'; qrPayload?: string | null; error?: string | null; amount: string | number; createdAt: string; paidAt?: string | null };

export const CHARGE_STATUS_LABEL: Record<ChargeLike['status'], string> = { PENDING: 'Pendente', PAID: 'Paga', FAILED: 'Falhou', EXPIRED: 'Expirada', REFUNDED: 'Estornada' };
export const CHARGE_STATUS_TONE: Record<ChargeLike['status'], 'green' | 'amber' | 'red' | 'slate'> = { PENDING: 'amber', PAID: 'green', FAILED: 'red', EXPIRED: 'red', REFUNDED: 'slate' };

// Only a pending charge of a provider that offers authenticated consultation can be synced. Syncing never resends
// the charge: it asks the provider for the real state (the same rule the TEF flow follows).
export const canSyncCharge = (charge: ChargeLike, providersWithQuery: string[]): boolean => charge.status === 'PENDING' && providersWithQuery.includes(charge.provider);

// Which registered payment providers support the authenticated consultation (query): the API exposes only names,
// so the screen marks the ones known to support it — Cielo's is the consultation-only design (unsigned webhooks).
export const providersWithQuery = (registered: string[]): string[] => registered.filter(name => name === 'cielo');

// The PIX copy-and-paste code is the payload the customer scans: shown with a copy action while the charge is pending.
export const pixCodeOf = (charge: ChargeLike): string | null => (charge.status === 'PENDING' && charge.qrPayload ? charge.qrPayload : null);
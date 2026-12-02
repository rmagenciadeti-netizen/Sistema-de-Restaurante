import type { StoreZone } from '../types-store';

// "Jardim São José" and "jardim sao jose" are the same place.
export const placeKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const ABBREVIATIONS: [RegExp, string][] = [[/\bjd\b/g, 'jardim'], [/\bvl\b/g, 'vila'], [/\bpq\b/g, 'parque'], [/\bres\b/g, 'residencial'], [/\bcj\b/g, 'conjunto']];
const expand = (value: string) => ABBREVIATIONS.reduce((text, [pattern, full]) => text.replace(pattern, full), placeKey(value));

// The zone that serves a neighborhood (Entregas e zonas › Bairros atendidos); the zone's own name counts too ("Centro").
export function zoneForNeighborhood(zones: StoreZone[], neighborhood: string): StoreZone | null {
  const wanted = expand(neighborhood);
  if (wanted.length < 2) return null;
  return zones.find(zone => (zone.neighborhoods ?? []).some(place => expand(place) === wanted)) ?? zones.find(zone => expand(zone.name) === wanted) ?? null;
}

// Pieces of an address typed by the customer, kept apart so the neighborhood can pick the zone and the whole thing travels as one line to the kitchen and the courier.
export type AddressParts = { cep: string; street: string; number: string; complement: string; district: string; city: string };
export const emptyAddress: AddressParts = { cep: '', street: '', number: '', complement: '', district: '', city: '' };

export function addressLine(parts: AddressParts): string {
  const street = [parts.street.trim(), parts.number.trim()].filter(Boolean).join(', ');
  return [street, parts.complement.trim(), parts.district.trim(), parts.city.trim(), parts.cep.trim() ? `CEP ${parts.cep.trim()}` : ''].filter(Boolean).join(' - ');
}

export const addressComplete = (parts: AddressParts) => parts.street.trim().length >= 2 && parts.number.trim().length >= 1 && parts.district.trim().length >= 2;

// ViaCEP answer reduced to what the form needs.
export function fromViaCep(payload: { erro?: boolean | string; logradouro?: string; bairro?: string; localidade?: string; uf?: string }): Partial<AddressParts> | null {
  if (!payload || payload.erro) return null;
  return { street: payload.logradouro ?? '', district: payload.bairro ?? '', city: [payload.localidade, payload.uf].filter(Boolean).join('/') };
}

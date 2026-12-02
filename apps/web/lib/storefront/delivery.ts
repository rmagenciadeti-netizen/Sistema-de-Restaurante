import type { StoreData, StoreZone } from '../types-store';
import { zoneForNeighborhood, type AddressParts } from './zones';

export type Fulfillment = 'DELIVERY' | 'TAKEAWAY';

// The delivery fee rules of Configurações › Entrega e retirada as the customer meets them:
//  SINGLE   → one fee for everyone (zones are ignored);
//  UNMAPPED → the zone of the neighborhood when there is one, the single fee for everywhere else;
//  ZONES / DISTRICT → a zone is required whenever the restaurant has zones.
export type ZoneResolution = { zone: StoreZone | null; auto: boolean; needsChoice: boolean; singleFee: boolean; askDistrict: boolean };

export function resolveZone(data: Pick<StoreData, 'deliveryZones' | 'fulfillment'>, input: { fulfillment: Fulfillment | null; address: Pick<AddressParts, 'district'>; zoneId: string }): ZoneResolution {
  const none: ZoneResolution = { zone: null, auto: false, needsChoice: false, singleFee: false, askDistrict: false };
  if (input.fulfillment !== 'DELIVERY') return none;
  const { deliveryFeeMode } = data.fulfillment;
  const zones = data.deliveryZones;
  if (deliveryFeeMode === 'SINGLE') return { ...none, singleFee: true };
  if (zones.length === 0) return { ...none, singleFee: deliveryFeeMode === 'UNMAPPED' };
  const auto = zoneForNeighborhood(zones, input.address.district);
  const manual = zones.find(zone => zone.id === input.zoneId) ?? null;
  const zone = auto ?? manual;
  return { zone, auto: auto !== null, needsChoice: zone === null && deliveryFeeMode !== 'UNMAPPED', singleFee: zone === null && deliveryFeeMode === 'UNMAPPED', askDistrict: auto === null && input.address.district.trim().length < 2 };
}

// Delivery is the first choice of a store that delivers; a pickup-only store starts on pickup.
export const defaultFulfillment = (data: Pick<StoreData, 'fulfillment'>): Fulfillment | null => (data.fulfillment.allowDelivery ? 'DELIVERY' : data.fulfillment.allowPickup ? 'TAKEAWAY' : null);

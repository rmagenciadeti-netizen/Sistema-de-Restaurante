import type { StoreData, TableMenu } from '../types-store';
import type { TableInfo } from '../../components/storefront/types';

// Restaurants register tables as "05" or as "Mesa 5": the customer always reads "Mesa 05", never "Mesa Mesa 5".
export const tableNumber = (label: string) => label.replace(/^\s*mesa\s*/i, '').trim() || label.trim();
export const tableName = (label: string) => `Mesa ${tableNumber(label)}`;

// The menu of a table has the same shape as the virtual store's, minus what a table does not have: delivery, pickup, scheduling and online payment methods.
export function tableToStore(menu: TableMenu, token: string): { data: StoreData; table: TableInfo } {
  const data: StoreData = {
    restaurant: menu.profile, open: true, hours: menu.hours,
    fulfillment: { allowPickup: false, allowDelivery: false, allowDineIn: true, estimatedTime: false, pickupMinutes: 0, deliveryMinutes: 0, deliveryFeeMode: 'SINGLE', singleFee: 0, minDelivery: 0, freeDeliveryMin: 0 },
    scheduling: { enabled: false, maxDaysAhead: 0, leadTime: '00:30', blockedFrom: null, blockedTo: null, slots: [] },
    allowBuyWhenClosed: true, autoAccept: !menu.awaitingConfirmation, storeMode: menu.storeMode, minorControl: false, brandColor: menu.brandColor, metaPixelId: null,
    subtitle: menu.subtitle, loyalty: menu.loyalty, categories: menu.categories, deliveryZones: [], paymentMethods: [],
  };
  return { data, table: { token, label: menu.table, unit: menu.unit, serviceFeePercent: Number(menu.serviceFeePercent) || 0, awaitingConfirmation: menu.awaitingConfirmation } };
}

import type { ModifierGroupView } from '../api';
import type { StoreProduct } from '../types-store';
import { parseQuantity } from '../quantity';

export const MAX_QTY = 20;
export type Mods = Record<string, number>;
// One line of the cart: the same product with other options (add-ons, remark, packaging, weight) is another line.
export type CartLine = { id: string; productId: string; quantity: number | string; weight: string; notes: string; mods: Mods; withPackaging: boolean };
export type LineDraft = Omit<CartLine, 'id'>;

export const round2 = (value: number) => Math.round(value * 100) / 100;
export const parseWeight = (value: string) => { const parsed = Number(value.replace(',', '.')); return Number.isFinite(parsed) ? Math.round(parsed * 1000) / 1000 : 0; };
export const validWeight = (value: string) => { const weight = parseWeight(value); return weight > 0 && weight <= 999.999; };

const groupCount = (group: ModifierGroupView, mods: Mods) => group.options.reduce((sum, option) => sum + (mods[option.id] ?? 0), 0);

export function selectionError(groups: ModifierGroupView[], mods: Mods): string | null {
  for (const group of groups) {
    const count = groupCount(group, mods);
    if (count < group.minSelect) return `Escolha ao menos ${group.minSelect} opção(ões) em “${group.name}”.`;
    if (count > group.maxSelect) return `Escolha no máximo ${group.maxSelect} opção(ões) em “${group.name}”.`;
  }
  return null;
}
export function modifiersTotal(groups: ModifierGroupView[], mods: Mods): number {
  let total = 0;
  for (const group of groups) {
    const picked = group.options.filter(option => (mods[option.id] ?? 0) > 0);
    if (picked.length === 0) continue;
    const mode = group.pricingMode ?? 'SUM';
    if (mode === 'HIGHEST') total += Math.max(...picked.map(option => Number(option.price)));
    else if (mode === 'AVERAGE') {
      const units = picked.reduce((sum, option) => sum + (mods[option.id] ?? 0), 0);
      const sum = picked.reduce((acc, option) => acc + Number(option.price) * (mods[option.id] ?? 0), 0);
      if (units > 0) total += round2(sum / units);
    } else total += picked.reduce((acc, option) => acc + Number(option.price) * (mods[option.id] ?? 0), 0);
  }
  return round2(total);
}
export const modifiersPayload = (mods: Mods) => Object.keys(mods).filter(optionId => mods[optionId] > 0).map(optionId => ({ optionId, quantity: mods[optionId] }));

// Fractional quantities (e.g. 0,5 of a dish) exist only for products that allow them and are not sold by weight (those carry a weight instead).
export const isFractional = (product: StoreProduct) => Boolean(product.allowFractionalQuantity && !product.soldByWeight);
export const maxFor = (product: StoreProduct) => Math.min(MAX_QTY, product.stock?.max ?? MAX_QTY);
export const soldOut = (product: StoreProduct) => Boolean(product.stock?.soldOut);
export const onSale = (product: StoreProduct) => product.promoPrice !== null && product.promoPrice !== undefined && Number(product.promoPrice) < Number(product.price);
export const currentPrice = (product: StoreProduct) => Number(onSale(product) ? product.promoPrice : product.price);
// Anything the customer must or may choose before adding: add-ons, a weight, a fractional amount or packaging.
export const needsChoices = (product: StoreProduct) => (product.modifierGroups?.length ?? 0) > 0 || Boolean(product.soldByWeight) || isFractional(product) || Boolean(product.packagingEnabled);

export const lineQuantity = (product: StoreProduct, line: Pick<CartLine, 'quantity'>) => parseQuantity(line.quantity, isFractional(product), MAX_QTY);

export function lineUnitPrice(product: StoreProduct, line: Pick<CartLine, 'weight' | 'mods' | 'withPackaging'>): number {
  const base = product.soldByWeight ? round2(currentPrice(product) * parseWeight(line.weight)) : currentPrice(product);
  return round2(base + modifiersTotal(product.modifierGroups ?? [], line.mods) + (line.withPackaging ? Number(product.packagingPrice ?? 0) : 0));
}
export const lineTotal = (product: StoreProduct, line: CartLine) => round2(lineUnitPrice(product, line) * (lineQuantity(product, line) ?? 0));

const configKey = (line: LineDraft) => [line.productId, Object.keys(line.mods).filter(id => line.mods[id] > 0).sort().map(id => `${id}:${line.mods[id]}`).join(','), line.notes.trim(), line.withPackaging ? 'p' : '', line.weight.trim()].join('|');

let counter = 0;
export const newLineId = () => { counter += 1; return `l${Date.now().toString(36)}${counter}`; };

// Adding the same product with the same choices raises the quantity of the existing line instead of creating a twin.
export function addLine(lines: CartLine[], product: StoreProduct, draft: LineDraft): CartLine[] {
  const key = configKey(draft);
  const existing = lines.find(line => configKey(line) === key);
  const add = lineQuantity(product, draft) ?? 1;
  if (existing && !product.soldByWeight) {
    const merged = Math.min(maxFor(product), Math.round(((lineQuantity(product, existing) ?? 0) + add) * 1000) / 1000);
    return lines.map(line => (line.id === existing.id ? { ...line, quantity: merged } : line));
  }
  return [...lines, { ...draft, id: newLineId(), quantity: Math.min(maxFor(product), add) }];
}

export function setQuantity(lines: CartLine[], product: StoreProduct, id: string, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter(line => line.id !== id);
  const clamped = Math.min(maxFor(product), isFractional(product) ? Math.round(quantity * 1000) / 1000 : Math.round(quantity));
  return lines.map(line => (line.id === id ? { ...line, quantity: clamped } : line));
}

export const cartCount = (lines: CartLine[]) => lines.length;
export const unitsCount = (lines: CartLine[], byId: Record<string, StoreProduct>) => lines.reduce((sum, line) => sum + (byId[line.productId] ? Math.ceil(lineQuantity(byId[line.productId], line) ?? 0) : 0), 0);
export const cartSubtotal = (lines: CartLine[], byId: Record<string, StoreProduct>) => round2(lines.reduce((sum, line) => sum + (byId[line.productId] ? lineTotal(byId[line.productId], line) : 0), 0));

// The lines as the API wants them (POST /public/store/:slug/quote and /orders).
export function cartItems(lines: CartLine[], byId: Record<string, StoreProduct>) {
  return lines.filter(line => byId[line.productId]).map(line => {
    const product = byId[line.productId]; const mods = modifiersPayload(line.mods);
    return { productId: product.id, quantity: lineQuantity(product, line) ?? 1, weightKg: product.soldByWeight ? parseWeight(line.weight) : undefined, withPackaging: line.withPackaging || undefined, notes: line.notes.trim() || undefined, modifiers: mods.length ? mods : undefined };
  });
}

// What a line still needs before it can be ordered (add-on rules, weight, valid quantity), as a sentence for the customer; null = ready.
export function lineProblem(product: StoreProduct, line: CartLine): string | null {
  if (soldOut(product)) return `${product.name} esgotou.`;
  if (lineQuantity(product, line) === null) return `${product.name}: informe uma quantidade válida, com até três casas decimais.`;
  const choice = selectionError(product.modifierGroups ?? [], line.mods);
  if (choice) return `${product.name}: ${choice}`;
  if (product.soldByWeight && !validWeight(line.weight)) return `${product.name}: informe o peso em kg (ex.: 0,350).`;
  return null;
}

// The cart that was saved on this device may be older than the menu: lines of products that disappeared or sold out are dropped, quantities are cut to the stock.
export function reconcile(lines: CartLine[], byId: Record<string, StoreProduct>): { lines: CartLine[]; dropped: string[] } {
  const dropped: string[] = [];
  const kept: CartLine[] = [];
  lines.forEach(line => {
    const product = byId[line.productId];
    if (!product || soldOut(product)) { dropped.push(product?.name ?? 'Um item'); return; }
    const quantity = lineQuantity(product, line);
    kept.push(quantity !== null && quantity > maxFor(product) ? { ...line, quantity: maxFor(product) } : line);
  });
  return { lines: kept, dropped };
}

export const cartStorageKey = (scope: string) => `rm-store-cart:${scope}`;
export function readLines(raw: string | null): CartLine[] {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => item && typeof item.id === 'string' && typeof item.productId === 'string' && (typeof item.quantity === 'number' || typeof item.quantity === 'string')).slice(0, 60).map(item => ({
      id: item.id, productId: item.productId, quantity: item.quantity, weight: typeof item.weight === 'string' ? item.weight : '', notes: typeof item.notes === 'string' ? item.notes.slice(0, 200) : '',
      mods: item.mods && typeof item.mods === 'object' ? Object.keys(item.mods).reduce<Mods>((acc, key) => (Number.isInteger(item.mods[key]) && item.mods[key] > 0 ? { ...acc, [key]: item.mods[key] } : acc), {}) : {}, withPackaging: item.withPackaging === true,
    }));
  } catch { return []; }
}

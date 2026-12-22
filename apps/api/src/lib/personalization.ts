import { normalizeText } from './whatsapp-text';

// Advanced per-product personalization (scope §7). The customer may ask the attendant to REMOVE or SWAP ingredients of a
// product's recipe when the product allows it (Product.allowIngredientRemoval / allowIngredientSubstitution). Everything is
// validated HERE, server-side, against the recipe as registered — nothing is invented and no price is touched (removals and
// swaps are neutral; anything that costs money must be a priced modifier option, which the engine already prices).
//
// The result is a canonical note per item ("Sem Cebola", "Trocar Cheddar por Brie"): OrderItem.notes already travels to the
// kitchen, the ticket printer and the order screens, so no new order table is created and old orders stay untouched. Stock
// honesty: the recipe is consumed as registered (identical to today's free-text notes); the kitchen adapts production.
export type IngredientChange = { kind: 'REMOVE'; ingredient: string } | { kind: 'SUBSTITUTE'; ingredient: string; substitute: string };

export type PersonalizationRules = { allowIngredientRemoval: boolean; allowIngredientSubstitution: boolean };

export type PersonalizationFailureCode = 'REMOVAL_NOT_ALLOWED' | 'SUBSTITUTION_NOT_ALLOWED' | 'INGREDIENT_NOT_IN_RECIPE' | 'SUBSTITUTE_REQUIRED' | 'SUBSTITUTE_NOT_FOUND' | 'CONFLICTING_CHANGE';

// Pure and deterministic: match by id is exact and by name is accent/case-insensitive. One canonical note per change.
export function planIngredientChanges(args: {
  rules: PersonalizationRules;
  recipeIngredients: string[];
  // Tenant's active ingredient names; when provided, a substitute must exist there (the kitchen knows how to buy/produce it).
  catalogIngredientNames?: string[];
  changes: IngredientChange[];
}): { ok: true; notes: string[] } | { ok: false; code: PersonalizationFailureCode; message: string } {
  const { rules, recipeIngredients, changes } = args;
  const catalog = args.catalogIngredientNames ?? null;
  const byName = (list: string[], wanted: string) => {
    const wantedNorm = normalizeText(wanted);
    if (!wantedNorm) return null;
    return list.find(name => normalizeText(name) === wantedNorm) ?? null;
  };
  const removals = new Set<string>();
  const substitutions = new Set<string>();
  const notes: string[] = [];
  for (const change of changes) {
    if (change.kind === 'REMOVE' && !rules.allowIngredientRemoval) return { ok: false, code: 'REMOVAL_NOT_ALLOWED', message: 'Este produto não permite retirar ingredientes; o pedido vai como a receita define. Se precisar, ofereça chamar um atendente.' };
    if (change.kind === 'SUBSTITUTE' && !rules.allowIngredientSubstitution) return { ok: false, code: 'SUBSTITUTION_NOT_ALLOWED', message: 'Este produto não permite substituir ingredientes; o pedido vai como a receita define. Se precisar, ofereça chamar um atendente.' };
    if (change.kind === 'SUBSTITUTE' && !(change.substitute ?? '').trim()) return { ok: false, code: 'SUBSTITUTE_REQUIRED', message: 'Para substituir um ingrediente é preciso informar por qual ingrediente ele sai.' };
    const source = byName(recipeIngredients, change.ingredient);
    if (!source) return { ok: false, code: 'INGREDIENT_NOT_IN_RECIPE', message: `"${change.ingredient}" não faz parte da receita deste produto, então não dá para retirar nem substituir.` };
    const substitute = change.kind === 'SUBSTITUTE' ? (catalog ? byName(catalog, change.substitute) : (change.substitute ?? '').trim() || null) : null;
    if (change.kind === 'SUBSTITUTE' && !substitute) return { ok: false, code: 'SUBSTITUTE_NOT_FOUND', message: `Não encontrei o ingrediente "${change.substitute}" no catálogo deste restaurante para substituir.` };
    if (change.kind === 'REMOVE') {
      if (substitutions.has(normalizeText(source))) continue; // a later substitution wins over an earlier removal of the same ingredient
      if (removals.has(normalizeText(source))) continue; // identical change repeated: idempotent
      removals.add(normalizeText(source));
      notes.push(`Sem ${source}`);
    } else {
      const target = substitute!;
      if (removals.has(normalizeText(source))) return { ok: false, code: 'CONFLICTING_CHANGE', message: `O ingrediente "${source}" foi pedido para retirar E substituir na mesma conversa; confirme com o cliente o que ele quer.` };
      const key = `${normalizeText(source)}=>${normalizeText(target)}`;
      if (substitutions.has(key)) continue;
      substitutions.add(key);
      notes.push(`Trocar ${source} por ${target}`);
    }
  }
  return { ok: true, notes };
}

// Merge the customer's own free notes with the canonical personalization notes, preserving the free text first.
export function mergeNotes(existing: string | null | undefined, extra: string[], max = 200): string | undefined {
  const merged = [existing?.trim(), ...extra.map(note => note.trim())].filter(part => part).join('; ');
  return merged ? merged.slice(0, max) : undefined;
}

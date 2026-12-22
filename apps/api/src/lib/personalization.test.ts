import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeNotes, planIngredientChanges } from './personalization';

// Pure rules of per-product personalization (§7): removal/substitution only when the product allows, always against the
// RECIPE as registered, canonical kitchen notes, and nothing invented for the customer.
const rules = { allowIngredientRemoval: true, allowIngredientSubstitution: true };
const recipe = ['Pão brioche', 'Hambúrguer 180g', 'Cheddar', 'Cebola caramelizada'];

test('remoção válida vira nota canônica, sem acento/caixa importar', () => {
  const plan = planIngredientChanges({ rules, recipeIngredients: recipe, changes: [{ kind: 'REMOVE', ingredient: 'cebola caramelizada' }] });
  assert.deepEqual(plan, { ok: true, notes: ['Sem Cebola caramelizada'] });
});

test('remoção sem permissão no produto é recusada com motivo claro', () => {
  const plan = planIngredientChanges({ rules: { allowIngredientRemoval: false, allowIngredientSubstitution: true }, recipeIngredients: recipe, changes: [{ kind: 'REMOVE', ingredient: 'Cheddar' }] });
  assert.equal(plan.ok, false);
  assert.equal(plan.ok ? null : plan.code, 'REMOVAL_NOT_ALLOWED');
});

test('ingrediente que não está na receita não pode ser retirado nem substituído', () => {
  const out = planIngredientChanges({ rules, recipeIngredients: recipe, changes: [{ kind: 'REMOVE', ingredient: 'Bacon' }] });
  assert.equal(out.ok, false);
  assert.equal(out.ok ? null : out.code, 'INGREDIENT_NOT_IN_RECIPE');
  const swap = planIngredientChanges({ rules, recipeIngredients: recipe, changes: [{ kind: 'SUBSTITUTE', ingredient: 'Bacon', substitute: 'Alface' }] });
  assert.equal(swap.ok, false);
  assert.equal(swap.ok ? null : swap.code, 'INGREDIENT_NOT_IN_RECIPE');
});

test('substituição valida o substituto no catálogo do restaurante', () => {
  const ok = planIngredientChanges({ rules, recipeIngredients: recipe, catalogIngredientNames: ['Brie', 'Molho especial'], changes: [{ kind: 'SUBSTITUTE', ingredient: 'cheddar', substitute: 'Brie' }] });
  assert.deepEqual(ok, { ok: true, notes: ['Trocar Cheddar por Brie'] });
  const unknown = planIngredientChanges({ rules, recipeIngredients: recipe, catalogIngredientNames: ['Brie'], changes: [{ kind: 'SUBSTITUTE', ingredient: 'Cheddar', substitute: 'Ingrediente fantasma' }] });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.ok ? null : unknown.code, 'SUBSTITUTE_NOT_FOUND');
});

test('substituição sem o ingrediente de destino e conflito retirar+substituir', () => {
  const missing = planIngredientChanges({ rules, recipeIngredients: recipe, changes: [{ kind: 'SUBSTITUTE', ingredient: 'Cheddar', substitute: '' }] });
  assert.equal(missing.ok, false);
  assert.equal(missing.ok ? null : missing.code, 'SUBSTITUTE_REQUIRED');
  const conflict = planIngredientChanges({ rules, recipeIngredients: recipe, changes: [{ kind: 'REMOVE', ingredient: 'Cheddar' }, { kind: 'SUBSTITUTE', ingredient: 'Cheddar', substitute: 'Brie' }] });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.ok ? null : conflict.code, 'CONFLICTING_CHANGE');
});

test('mudanças repetidas são idempotentes; notas são canonizadas', () => {
  const plan = planIngredientChanges({ rules, recipeIngredients: recipe, changes: [{ kind: 'REMOVE', ingredient: 'Cebola caramelizada' }, { kind: 'REMOVE', ingredient: 'cebola caramelizada' }] });
  assert.deepEqual(plan, { ok: true, notes: ['Sem Cebola caramelizada'] });
});

test('mergeNotes preserva a observação livre do cliente e junta as canônicas', () => {
  assert.equal(mergeNotes('ponto da carne ao ponto', ['Sem Cebola caramelizada', 'Trocar Cheddar por Brie']), 'ponto da carne ao ponto; Sem Cebola caramelizada; Trocar Cheddar por Brie');
  assert.equal(mergeNotes(undefined, ['Sem Pão brioche']), 'Sem Pão brioche');
  assert.equal(mergeNotes(null, []), undefined);
});

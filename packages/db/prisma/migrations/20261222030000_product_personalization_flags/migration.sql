-- Personalização avançada por produto (§7 do escopo): switches por produto para permitir que o cliente
-- (pelo Vendedor IA no WhatsApp) retire ou substitua ingredientes da receita do produto. Aditivo e reversível:
-- colunas BOOLEAN NOT NULL DEFAULT false — nenhum dado existente é alterado e produtos antigos continuam iguais.
-- A validação de cada mudança (ingrediente pertence à receita, substituto existe no catálogo) fica em
-- apps/api/src/lib/personalization.ts; a mudança vira nota canônica no item (visível na cozinha/impressão).
ALTER TABLE "Product" ADD COLUMN "allowIngredientRemoval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Product" ADD COLUMN "allowIngredientSubstitution" BOOLEAN NOT NULL DEFAULT false;

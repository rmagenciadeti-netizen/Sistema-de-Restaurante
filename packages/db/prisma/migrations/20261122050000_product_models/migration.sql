-- Product models (pastel, açaí, ...): which model a product came from and its model-specific data. Additive and nullable, existing products are untouched.
-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "modelConfig" JSONB,
ADD COLUMN     "modelKey" TEXT;

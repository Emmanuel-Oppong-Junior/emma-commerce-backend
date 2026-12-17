-- P10-C.5 (UAT-016): staff-curated related products and accessories on a product page.

-- CreateEnum
CREATE TYPE "ProductRelationKind" AS ENUM ('RELATED', 'ACCESSORY');

-- CreateTable
CREATE TABLE "ProductRelation" (
    "productId" TEXT NOT NULL,
    "kind" "ProductRelationKind" NOT NULL,
    "relatedProductId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductRelation_pkey" PRIMARY KEY ("productId","kind","relatedProductId"),
    CONSTRAINT "ProductRelation_not_self" CHECK ("productId" <> "relatedProductId"),
    CONSTRAINT "ProductRelation_position_non_negative" CHECK ("position" >= 0)
);

-- CreateIndex
CREATE INDEX "ProductRelation_relatedProductId_idx" ON "ProductRelation"("relatedProductId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRelation_productId_kind_position_key" ON "ProductRelation"("productId", "kind", "position");

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_relatedProductId_fkey" FOREIGN KEY ("relatedProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CDN purge (P9-C): a changed list changes its product's page. A related product's own changes purge it by its key.
CREATE TRIGGER "ProductRelation_catalogue_insert" AFTER INSERT ON "ProductRelation" REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION "catalogue_rows_changed"('product', 'productId');
CREATE TRIGGER "ProductRelation_catalogue_update" AFTER UPDATE ON "ProductRelation"
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION "catalogue_rows_changed"('product', 'productId');
CREATE TRIGGER "ProductRelation_catalogue_delete" AFTER DELETE ON "ProductRelation" REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION "catalogue_rows_changed"('product', 'productId');

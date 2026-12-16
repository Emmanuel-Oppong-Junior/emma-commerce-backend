-- UAT-050: deleting a brand set its products' brandId to null. A brand in use now blocks the delete.
ALTER TABLE "Product" DROP CONSTRAINT "Product_brandId_fkey";
ALTER TABLE "Product" ADD CONSTRAINT "Product_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- P11-C.1 (UAT-095): staff find a variant by SKU ignoring case (ILIKE) in the product search and variantByCode.
CREATE INDEX IF NOT EXISTS "Variant_sku_trgm_idx" ON "Variant" USING GIN ("sku" gin_trgm_ops);

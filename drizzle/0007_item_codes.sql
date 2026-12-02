-- product_variants is empty right now, so this is a clean column add rather
-- than a backfill. vendorId is denormalized from products so a vendor's
-- codes can be looked up/validated without a join, and the uniqueness
-- constraint moves from global to per-vendor (two vendors can now reuse the
-- same code text).

ALTER TABLE "product_variants" DROP CONSTRAINT IF EXISTS "product_variants_sku_unique";
ALTER TABLE "product_variants" ADD COLUMN "vendor_id" integer NOT NULL;
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_vendor_id_vendors_id_fk"
  FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_vendor_id_sku_unique" UNIQUE("vendor_id", "sku");

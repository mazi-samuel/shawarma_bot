-- Catalog redesign: replace the food-only menu_items table with a generic
-- products + product_variants model (see src/lib/db/schema.ts), and add
-- vendors.business_type to drive it. Tables involved hold no real data at
-- this point (test vendors were wiped separately), so this is a clean swap
-- rather than a data migration.

ALTER TABLE "vendors" ADD COLUMN "business_type" varchar(20) DEFAULT 'food' NOT NULL;

CREATE TABLE "products" (
  "id" serial PRIMARY KEY NOT NULL,
  "vendor_id" integer NOT NULL,
  "name" varchar(120) NOT NULL,
  "category" varchar(60) NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "image_url" text,
  "is_available" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "product_variants" (
  "id" serial PRIMARY KEY NOT NULL,
  "product_id" integer NOT NULL,
  "sku" varchar(40) NOT NULL,
  "attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "price_kobo" integer NOT NULL,
  "prep_minutes" integer NOT NULL,
  "stock_quantity" integer,
  "is_available" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_variants_sku_unique" UNIQUE("sku")
);

ALTER TABLE "products" ADD CONSTRAINT "products_vendor_id_vendors_id_fk"
  FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk"
  FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;

-- order_items: menu_item_id -> product_variant_id (table is empty)
ALTER TABLE "order_items" DROP COLUMN IF EXISTS "menu_item_id" CASCADE;
ALTER TABLE "order_items" ADD COLUMN "product_variant_id" integer NOT NULL;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_variant_id_product_variants_id_fk"
  FOREIGN KEY ("product_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;

DROP TABLE IF EXISTS "menu_items" CASCADE;

ALTER TABLE "vendors" ADD COLUMN "offers_delivery" boolean DEFAULT false NOT NULL;
ALTER TABLE "vendors" ADD COLUMN "delivery_fee_kobo" integer;

ALTER TABLE "orders" ADD COLUMN "fulfillment_type" varchar(10) DEFAULT 'pickup' NOT NULL;
ALTER TABLE "orders" ADD COLUMN "delivery_address" text;
ALTER TABLE "orders" ADD COLUMN "delivery_fee_kobo" integer DEFAULT 0 NOT NULL;

ALTER TABLE "vendors" ADD COLUMN "pickup_lat" double precision;
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "pickup_lng" double precision;
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "delivery_base_kobo" integer;
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "delivery_per_km_kobo" integer;
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "subscription_credit_kobo" integer DEFAULT 0 NOT NULL;

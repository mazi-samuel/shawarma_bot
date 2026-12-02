CREATE TABLE "coupon_redemptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"coupon_code" varchar(30) NOT NULL,
	"vendor_id" integer NOT NULL,
	"redeemed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupon_redemptions_coupon_code_vendor_id_unique" UNIQUE("coupon_code","vendor_id")
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"code" varchar(30) PRIMARY KEY NOT NULL,
	"free_months" integer DEFAULT 2 NOT NULL,
	"max_redemptions" integer DEFAULT 1 NOT NULL,
	"redemption_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "paystack_subaccount_code" varchar(60);--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "settlement_bank_code" varchar(10);--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "settlement_bank_name" varchar(120);--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "settlement_account_number" varchar(20);--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "settlement_account_name" varchar(120);--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "subscription_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_coupon_code_coupons_code_fk" FOREIGN KEY ("coupon_code") REFERENCES "public"."coupons"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;
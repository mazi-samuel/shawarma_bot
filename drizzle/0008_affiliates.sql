ALTER TABLE "vendors" ADD COLUMN "referral_code" varchar(30);

CREATE TABLE "affiliates" (
  "code" varchar(30) PRIMARY KEY NOT NULL,
  "name" varchar(120) NOT NULL,
  "phone" varchar(20),
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "affiliate_credits" (
  "id" serial PRIMARY KEY NOT NULL,
  "affiliate_code" varchar(30) NOT NULL,
  "vendor_id" integer NOT NULL,
  "amount_kobo" integer NOT NULL,
  "status" varchar(10) DEFAULT 'pending' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "paid_at" timestamp with time zone,
  CONSTRAINT "affiliate_credits_vendor_id_unique" UNIQUE("vendor_id")
);

ALTER TABLE "affiliate_credits" ADD CONSTRAINT "affiliate_credits_affiliate_code_affiliates_code_fk"
  FOREIGN KEY ("affiliate_code") REFERENCES "public"."affiliates"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "affiliate_credits" ADD CONSTRAINT "affiliate_credits_vendor_id_vendors_id_fk"
  FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;

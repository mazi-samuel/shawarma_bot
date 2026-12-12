CREATE TABLE "rider_applications" (
	"id" serial PRIMARY KEY NOT NULL,
	"phone" varchar(20) NOT NULL,
	"full_name" varchar(120) NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"nin_encrypted" text,
	"nin_last4" varchar(4),
	"nin_hash" varchar(64),
	"address" text,
	"area" varchar(150),
	"vehicle" varchar(12),
	"plate_number" varchar(20),
	"guarantor_name" varchar(120),
	"guarantor_phone" varchar(20),
	"consented_at" timestamp with time zone NOT NULL,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rider_applications_active_phone" ON "rider_applications" USING btree ("phone") WHERE "rider_applications"."status" in ('pending', 'approved');
--> statement-breakpoint
CREATE UNIQUE INDEX "rider_applications_active_nin" ON "rider_applications" USING btree ("nin_hash") WHERE "rider_applications"."status" in ('pending', 'approved');

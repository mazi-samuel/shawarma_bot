ALTER TABLE "riders" ADD COLUMN "balance_kobo" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE "rider_transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"rider_phone" varchar(20) NOT NULL,
	"kind" varchar(12) NOT NULL,
	"amount_kobo" integer NOT NULL,
	"balance_after_kobo" integer NOT NULL,
	"reference" varchar(100),
	"job_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rider_transactions_reference_unique" UNIQUE("reference"),
	CONSTRAINT "rider_transactions_job_id_kind_unique" UNIQUE("job_id","kind")
);
--> statement-breakpoint
ALTER TABLE "rider_transactions" ADD CONSTRAINT "rider_transactions_rider_phone_riders_phone_fk" FOREIGN KEY ("rider_phone") REFERENCES "public"."riders"("phone") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rider_transactions" ADD CONSTRAINT "rider_transactions_job_id_delivery_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."delivery_jobs"("id") ON DELETE set null ON UPDATE no action;

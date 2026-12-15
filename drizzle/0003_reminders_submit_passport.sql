ALTER TABLE "customers" ADD COLUMN "passport_expiry" date;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "submit_by" timestamp with time zone;
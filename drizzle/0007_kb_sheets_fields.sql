ALTER TYPE "public"."escalation_kind" ADD VALUE 'sensitive';--> statement-breakpoint
CREATE TABLE "kb_sheets" (
	"sheet" text PRIMARY KEY NOT NULL,
	"header" jsonb NOT NULL,
	"rows" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "age" smallint;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "age_noted_on" date;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "application_no" text;
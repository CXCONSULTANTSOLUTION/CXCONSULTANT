CREATE TABLE "job_runs" (
	"name" varchar(50) PRIMARY KEY NOT NULL,
	"last_run_on" date,
	"last_run_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "qa" ADD COLUMN "has_price" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "qa" ADD COLUMN "replaces_qa_id" integer;
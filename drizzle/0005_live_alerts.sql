CREATE TABLE "alert_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(120) NOT NULL,
	"user_id" integer NOT NULL,
	"text" text NOT NULL,
	"url" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resend_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "alert_prefs" jsonb DEFAULT '{"submit":true,"collect":true,"follow":true,"paid":true,"quietStart":"22:00","quietEnd":"08:00"}'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_log_key_user_uq" ON "alert_log" USING btree ("key","user_id");--> statement-breakpoint
CREATE INDEX "alert_log_resend_idx" ON "alert_log" USING btree ("resend_at");
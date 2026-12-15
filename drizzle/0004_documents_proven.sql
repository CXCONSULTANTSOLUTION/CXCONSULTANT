ALTER TABLE "messages" ADD COLUMN "qa_ids" integer[];--> statement-breakpoint
ALTER TABLE "order_documents" ADD COLUMN "received_by" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "order_documents_name_uq" ON "order_documents" USING btree ("order_id","name");
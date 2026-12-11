-- Order numbers: CXO-YYMM-nnnn, nnnn from this sequence (unique, never reused).
CREATE SEQUENCE IF NOT EXISTS order_no_seq START 1 MINVALUE 1 NO CYCLE;
--> statement-breakpoint
-- Receipt numbers: single-row counter, incremented inside the payment transaction (gap-free).
INSERT INTO receipt_counter (id, last_no) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
ALTER TABLE settings ADD CONSTRAINT settings_singleton CHECK (id = 1);
--> statement-breakpoint
ALTER TABLE receipt_counter ADD CONSTRAINT receipt_counter_singleton CHECK (id = 1);
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payments_amount_positive CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE orders ADD CONSTRAINT orders_stage_range CHECK (stage BETWEEN 0 AND 11);
--> statement-breakpoint
ALTER TABLE customers ADD CONSTRAINT customers_last4_format CHECK (passport_last4 IS NULL OR passport_last4 ~ '^[A-Z0-9]{4}$');
--> statement-breakpoint
-- audit_log is append-only: block UPDATE, DELETE and TRUNCATE for everyone using the app connection.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
--> statement-breakpoint
-- Payments are never edited or deleted. Only the reversal link may be set once.
CREATE OR REPLACE FUNCTION payments_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payments cannot be deleted';
  END IF;
  IF OLD.reversed_by_payment_id IS NULL AND NEW.reversed_by_payment_id IS NOT NULL
     AND (to_jsonb(OLD) - 'reversed_by_payment_id') = (to_jsonb(NEW) - 'reversed_by_payment_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'payments cannot be edited; record a reversal instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payments_no_edit BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_immutable();
--> statement-breakpoint
ALTER TABLE payouts ADD CONSTRAINT payouts_amount_positive CHECK (amount > 0);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION payouts_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payouts cannot be deleted';
  END IF;
  IF OLD.reversed_by_payout_id IS NULL AND NEW.reversed_by_payout_id IS NOT NULL
     AND (to_jsonb(OLD) - 'reversed_by_payout_id') = (to_jsonb(NEW) - 'reversed_by_payout_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'payouts cannot be edited; record a reversal instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payouts_no_edit BEFORE UPDATE OR DELETE ON payouts
  FOR EACH ROW EXECUTE FUNCTION payouts_immutable();

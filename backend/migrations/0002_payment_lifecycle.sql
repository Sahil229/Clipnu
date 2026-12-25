-- Clipki Monetization Payment Lifecycle Migration (Milestone 3A)
-- Safe, additive migration for local/staging D1 databases.

ALTER TABLE entitlements ADD COLUMN cancel_at_cycle_end INTEGER NOT NULL DEFAULT 0;
ALTER TABLE entitlements ADD COLUMN last_payment_id TEXT;

ALTER TABLE payments ADD COLUMN plan_type TEXT CHECK (plan_type IN ('monthly', 'lifetime'));

CREATE INDEX IF NOT EXISTS idx_checkout_sessions_provider_ref
  ON checkout_sessions(provider_reference);

CREATE INDEX IF NOT EXISTS idx_payments_order_or_sub_id
  ON payments(provider_order_or_subscription_id);

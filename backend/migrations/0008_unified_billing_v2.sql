-- Clipki Unified Billing & Regional Pricing V2 (Phase 2 Foundation)
-- Strictly additive / preserving migration. Zero destructive cleanup of existing
-- users, payments, or Lifetime entitlements.

-- 1. Provider-neutral billing customer mapping & country verification metadata
CREATE TABLE IF NOT EXISTS billing_customers (
  user_id TEXT PRIMARY KEY,
  declared_country TEXT,
  verified_country TEXT,
  razorpay_customer_id TEXT UNIQUE,
  dodo_customer_id TEXT UNIQUE,
  country_mismatch_flag INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 2. Provider-neutral recurring subscription lifecycle records
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('razorpay', 'dodo')),
  provider_subscription_id TEXT NOT NULL UNIQUE,
  plan_type TEXT NOT NULL CHECK (plan_type IN ('monthly', 'yearly')),
  market TEXT NOT NULL CHECK (market IN ('IN', 'INTL')),
  currency TEXT NOT NULL CHECK (currency IN ('INR', 'USD')),
  amount_minor INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'on_hold', 'paused', 'cancelled', 'expired')),
  cancel_at_cycle_end INTEGER NOT NULL DEFAULT 0,
  current_period_start TEXT,
  current_period_end TEXT,
  last_payment_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_sub ON subscriptions(provider, provider_subscription_id);

-- 3. Extend checkout_sessions with provider, market, billing country, mismatch flag, and idempotency key
CREATE TABLE checkout_sessions_v2 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_type TEXT NOT NULL CHECK (plan_type IN ('monthly', 'yearly', 'lifetime')),
  provider TEXT NOT NULL DEFAULT 'razorpay' CHECK (provider IN ('razorpay', 'dodo')),
  market TEXT NOT NULL DEFAULT 'INTL' CHECK (market IN ('IN', 'INTL')),
  provider_reference TEXT NOT NULL UNIQUE,
  provider_price_id TEXT,
  expected_amount INTEGER NOT NULL,
  expected_currency TEXT NOT NULL,
  billing_country TEXT,
  ip_country TEXT,
  country_mismatch INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('created', 'completed', 'failed')),
  expires_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO checkout_sessions_v2 (
  id, user_id, plan_type, provider, market, provider_reference, provider_price_id,
  expected_amount, expected_currency, billing_country, ip_country, country_mismatch,
  idempotency_key, status, expires_at, created_at
)
SELECT
  id, user_id, plan_type, 'razorpay',
  CASE WHEN expected_currency = 'INR' THEN 'IN' ELSE 'INTL' END,
  provider_reference, NULL,
  expected_amount, expected_currency, NULL, NULL, 0,
  NULL, status, expires_at, created_at
FROM checkout_sessions;

DROP TABLE checkout_sessions;
ALTER TABLE checkout_sessions_v2 RENAME TO checkout_sessions;
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_user_id ON checkout_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_provider_ref ON checkout_sessions(provider_reference);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_provider_market ON checkout_sessions(provider, market);

-- 4. Extend payments with regional/audit metadata (nullable, preserves all existing rows)
ALTER TABLE payments ADD COLUMN market TEXT;
ALTER TABLE payments ADD COLUMN billing_country TEXT;
ALTER TABLE payments ADD COLUMN payment_method_country TEXT;
ALTER TABLE payments ADD COLUMN dispute_id TEXT;
ALTER TABLE payments ADD COLUMN failure_code TEXT;

-- 5. Extend webhook_events for provider attribution and durable retry tracking
ALTER TABLE webhook_events ADD COLUMN provider TEXT NOT NULL DEFAULT 'razorpay';
ALTER TABLE webhook_events ADD COLUMN status TEXT NOT NULL DEFAULT 'processed';
ALTER TABLE webhook_events ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE webhook_events ADD COLUMN last_error TEXT;
ALTER TABLE webhook_events ADD COLUMN received_at TEXT;

CREATE INDEX IF NOT EXISTS idx_webhook_events_provider_status ON webhook_events(provider, status);

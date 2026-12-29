-- Clipki Monetization: Pro Yearly Support, Checkout Session Expiry, and Server-Authoritative Pricing Config
-- Safe SQLite table-recreation migration preserving all existing rows and indexes.

-- 1. Recreate entitlements with 'yearly' in licence_type CHECK constraint
CREATE TABLE entitlements_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL CHECK (plan IN ('free', 'pro')),
  licence_type TEXT NOT NULL CHECK (licence_type IN ('none', 'monthly', 'yearly', 'lifetime')),
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'past_due', 'cancelled', 'expired')),
  starts_at TEXT NOT NULL,
  expires_at TEXT,
  provider TEXT,
  provider_reference TEXT,
  updated_at TEXT NOT NULL,
  cancel_at_cycle_end INTEGER NOT NULL DEFAULT 0,
  last_payment_id TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO entitlements_new (
  id, user_id, plan, licence_type, status, starts_at, expires_at,
  provider, provider_reference, updated_at, cancel_at_cycle_end, last_payment_id
)
SELECT
  id, user_id, plan, licence_type, status, starts_at, expires_at,
  provider, provider_reference, updated_at, cancel_at_cycle_end, last_payment_id
FROM entitlements;

DROP TABLE entitlements;
ALTER TABLE entitlements_new RENAME TO entitlements;
CREATE INDEX IF NOT EXISTS idx_entitlements_user_id ON entitlements(user_id);

-- 2. Recreate checkout_sessions with 'yearly' in plan_type CHECK constraint and expires_at column
CREATE TABLE checkout_sessions_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_type TEXT NOT NULL CHECK (plan_type IN ('monthly', 'yearly', 'lifetime')),
  provider_reference TEXT NOT NULL UNIQUE,
  expected_amount INTEGER NOT NULL,
  expected_currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created', 'completed', 'failed')),
  expires_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO checkout_sessions_new (
  id, user_id, plan_type, provider_reference, expected_amount, expected_currency,
  status, expires_at, created_at
)
SELECT
  id, user_id, plan_type, provider_reference, expected_amount, expected_currency,
  status, NULL, created_at
FROM checkout_sessions;

DROP TABLE checkout_sessions;
ALTER TABLE checkout_sessions_new RENAME TO checkout_sessions;
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_user_id ON checkout_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_provider_ref ON checkout_sessions(provider_reference);

-- 3. Recreate payments with 'yearly' in plan_type CHECK constraint
CREATE TABLE payments_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_payment_id TEXT NOT NULL UNIQUE,
  provider_order_or_subscription_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  event_reference TEXT,
  created_at TEXT NOT NULL,
  plan_type TEXT CHECK (plan_type IN ('monthly', 'yearly', 'lifetime')),
  refunded_amount INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO payments_new (
  id, user_id, provider, provider_payment_id, provider_order_or_subscription_id,
  amount, currency, status, event_reference, created_at, plan_type, refunded_amount
)
SELECT
  id, user_id, provider, provider_payment_id, provider_order_or_subscription_id,
  amount, currency, status, event_reference, created_at, plan_type, refunded_amount
FROM payments;

DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;
CREATE INDEX IF NOT EXISTS idx_payments_user_id ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_or_sub_id ON payments(provider_order_or_subscription_id);

-- 4. Server-authoritative pricing configuration table
CREATE TABLE IF NOT EXISTS pricing_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO pricing_config (key, value, updated_at)
VALUES ('lifetime_intro_active', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

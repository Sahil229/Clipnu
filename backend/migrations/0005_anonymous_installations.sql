-- Clipki Anonymous Installation Identity & Free Export Quotas (Milestone 2)

CREATE TABLE IF NOT EXISTS anonymous_installations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  extension_id TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_anonymous_installations_token_hash
  ON anonymous_installations(token_hash);

CREATE TABLE IF NOT EXISTS anonymous_usage (
  id TEXT PRIMARY KEY,
  install_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  successful_export_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(install_id, period_key),
  FOREIGN KEY (install_id) REFERENCES anonymous_installations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS anonymous_export_reservations (
  reservation_id TEXT PRIMARY KEY,
  install_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'committed', 'released')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (install_id) REFERENCES anonymous_installations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_anonymous_export_reservations_lookup
  ON anonymous_export_reservations(install_id, period_key, status, expires_at);

-- Clipki Phase 3: Pro Single-Device Binding
-- Safe, additive migration preserving existing sessions and Free multi-device behaviour.

ALTER TABLE extension_sessions ADD COLUMN device_id TEXT;
ALTER TABLE extension_sessions ADD COLUMN device_label TEXT;

CREATE TABLE IF NOT EXISTS pro_device_bindings (
  user_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_label TEXT,
  active_session_id TEXT NOT NULL,
  transfer_count INTEGER NOT NULL DEFAULT 0,
  last_transferred_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_extension_sessions_user_device
  ON extension_sessions(user_id, device_id, revoked_at);

-- Track cumulative partial refunds per payment (Milestone 3A hardening)
ALTER TABLE payments ADD COLUMN refunded_amount INTEGER NOT NULL DEFAULT 0;

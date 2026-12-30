-- When a member is removed but has a personal login email, the account moves out of the company instead of being deleted.
-- Sessions and reset links issued before the move are refused. Safe to run again.
ALTER TABLE users ADD COLUMN IF NOT EXISTS moved_at TIMESTAMPTZ;

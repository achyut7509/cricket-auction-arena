-- Upgrade an existing sessions table without deleting its current records.
-- The older schema used an `id` column; the current auth code identifies
-- sessions by a SHA-256 token hash instead.
ALTER TABLE sessions ADD COLUMN token_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_unique_idx
  ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx
  ON sessions(expires_at);

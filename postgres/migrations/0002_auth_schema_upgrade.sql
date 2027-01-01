ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS salt TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at BIGINT;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS token_hash TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS expires_at BIGINT;

UPDATE users
SET username = lower(email)
WHERE username IS NULL OR trim(username) = '';

UPDATE users
SET role = 'GLOBAL_SUPER_ADMIN'
WHERE lower(username) = 'host@123';

CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique_idx
  ON users(username) WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx
  ON users(email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_unique_idx
  ON sessions(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

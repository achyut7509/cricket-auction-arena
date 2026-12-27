-- Backfill usernames on databases where the username column already exists.
-- This does not drop tables or remove existing accounts.
UPDATE users
SET username = lower(email)
WHERE username IS NULL OR trim(username) = '';

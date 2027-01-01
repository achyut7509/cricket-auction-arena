-- PostgreSQL schema for application data. This is kept outside Wrangler's D1 migration directory.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT,
  email TEXT,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  password_hash TEXT,
  salt TEXT,
  created_at BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique_idx ON users(username) WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx ON users(email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT,
  user_id TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_unique_idx ON sessions(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS entity_auctionbid (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctiondeletionaudit (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionevent (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionparticipant (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionplayerpool (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionplayersnapshot (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionpursetransaction (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionresult (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionroom (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_auctionsetting (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_importhistory (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_match (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_matchdelivery (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_matchplayerperformance (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_platformconfig (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_playermaster (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_playertournamentstats (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_pointstable (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_scoringconfiguration (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_teamsquad (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_tournamentleaderboardsnapshot (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entity_user (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, created_date TEXT NOT NULL, updated_date TEXT NOT NULL);

CREATE INDEX IF NOT EXISTS entity_auctionbid_created_idx ON entity_auctionbid(created_date);
CREATE INDEX IF NOT EXISTS entity_auctiondeletionaudit_created_idx ON entity_auctiondeletionaudit(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionevent_created_idx ON entity_auctionevent(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionparticipant_created_idx ON entity_auctionparticipant(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionplayerpool_created_idx ON entity_auctionplayerpool(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionplayersnapshot_created_idx ON entity_auctionplayersnapshot(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionpursetransaction_created_idx ON entity_auctionpursetransaction(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionresult_created_idx ON entity_auctionresult(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionroom_created_idx ON entity_auctionroom(created_date);
CREATE INDEX IF NOT EXISTS entity_auctionsetting_created_idx ON entity_auctionsetting(created_date);
CREATE INDEX IF NOT EXISTS entity_importhistory_created_idx ON entity_importhistory(created_date);
CREATE INDEX IF NOT EXISTS entity_match_created_idx ON entity_match(created_date);
CREATE INDEX IF NOT EXISTS entity_matchdelivery_created_idx ON entity_matchdelivery(created_date);
CREATE INDEX IF NOT EXISTS entity_matchplayerperformance_created_idx ON entity_matchplayerperformance(created_date);
CREATE INDEX IF NOT EXISTS entity_platformconfig_created_idx ON entity_platformconfig(created_date);
CREATE INDEX IF NOT EXISTS entity_playermaster_created_idx ON entity_playermaster(created_date);
CREATE INDEX IF NOT EXISTS entity_playertournamentstats_created_idx ON entity_playertournamentstats(created_date);
CREATE INDEX IF NOT EXISTS entity_pointstable_created_idx ON entity_pointstable(created_date);
CREATE INDEX IF NOT EXISTS entity_scoringconfiguration_created_idx ON entity_scoringconfiguration(created_date);
CREATE INDEX IF NOT EXISTS entity_teamsquad_created_idx ON entity_teamsquad(created_date);
CREATE INDEX IF NOT EXISTS entity_tournamentleaderboardsnapshot_created_idx ON entity_tournamentleaderboardsnapshot(created_date);
CREATE INDEX IF NOT EXISTS entity_user_created_idx ON entity_user(created_date);

CREATE UNIQUE INDEX IF NOT EXISTS entity_auctionbid_idempotency_unique_idx ON entity_auctionbid ((data->>'room_id'), (data->>'idempotency_key')) WHERE data->>'idempotency_key' IS NOT NULL AND data->>'idempotency_key' <> '';
CREATE UNIQUE INDEX IF NOT EXISTS entity_match_fixture_unique_idx ON entity_match ((data->>'room_id'), (data->>'fixture_key')) WHERE data->>'fixture_key' IS NOT NULL AND data->>'fixture_key' <> '';
CREATE UNIQUE INDEX IF NOT EXISTS entity_tournament_leaderboard_snapshot_unique_idx ON entity_tournamentleaderboardsnapshot ((data->>'room_id'), (data->>'completed_matches')) WHERE data->>'room_id' IS NOT NULL AND data->>'completed_matches' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS entity_scoring_configuration_version_unique_idx ON entity_scoringconfiguration ((data->>'format'), (data->>'version')) WHERE data->>'format' IS NOT NULL AND data->>'version' IS NOT NULL;

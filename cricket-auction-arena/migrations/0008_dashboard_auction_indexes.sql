-- Safe indexes for per-user participation, live room lookup and accepted bid history.
-- Auction configuration/timer/hold state remains in the existing JSON payload;
-- no production rows are rewritten or recreated by this migration.
CREATE INDEX IF NOT EXISTS entity_auctionparticipant_user_room_idx
  ON entity_auctionparticipant(json_extract(data, '$.user_id'), json_extract(data, '$.room_id'));
CREATE INDEX IF NOT EXISTS entity_auctionroom_status_idx
  ON entity_auctionroom(json_extract(data, '$.status'), json_extract(data, '$.host_user_id'));
CREATE INDEX IF NOT EXISTS entity_auctionbid_room_player_status_idx
  ON entity_auctionbid(json_extract(data, '$.room_id'), json_extract(data, '$.player_key'), json_extract(data, '$.status'));

-- Supports per-auction live dashboard purse aggregation without mixing rooms.
CREATE INDEX IF NOT EXISTS entity_auctionpursetransaction_room_participant_type_idx
ON entity_auctionpursetransaction(json_extract(data, '$.room_id'), json_extract(data, '$.participant_id'), json_extract(data, '$.transaction_type'));

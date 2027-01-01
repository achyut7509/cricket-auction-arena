import test from "node:test";
import assert from "node:assert/strict";
import { toPostgresSql } from "../src/lib/postgres.server.js";

test("translates D1 JSON access, integer casts, and bound parameters", () => {
  const sql = toPostgresSql(
    "UPDATE rooms SET data=?, updated_date=? WHERE id=? AND COALESCE(CAST(json_extract(data, '$.lot_seq') AS INTEGER),0)=? AND json_extract(data, '$.status')='live'",
  );

  assert.equal(
    sql,
    "UPDATE rooms SET data=$1, updated_date=$2 WHERE id=$3 AND COALESCE(CAST((data ->> 'lot_seq') AS BIGINT),0)=$4 AND (data ->> 'status')='live'",
  );
});

test("translates SQLite JSON updates while leaving quoted question marks unchanged", () => {
  const sql = toPostgresSql(
    "UPDATE bids SET data=json_set(data, '$.status', 'outbid') WHERE json_extract(b.data, '$.room_id')=? AND data->>'note'='why?'",
  );

  assert.equal(
    sql,
    "UPDATE bids SET data=jsonb_set(data, '{status}', '\"outbid\"'::jsonb) WHERE (b.data ->> 'room_id')=$1 AND data->>'note'='why?'",
  );
});

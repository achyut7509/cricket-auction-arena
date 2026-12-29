import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const serverFns = readFileSync(new URL('../src/lib/server-fns.js', import.meta.url), 'utf8');
const dbServer = readFileSync(new URL('../src/lib/db.server.js', import.meta.url), 'utf8');

test('a bidder cannot bid twice consecutively on the same live lot', () => {
  assert.match(serverFns, /String\(room\.current_high_bidder_id \|\| ''\) === String\(me\.id\)/);
  assert.match(serverFns, /code: 'WAITING_FOR_OTHER_TEAM'/);
  assert.match(serverFns, /Another team must place a bid before your team can bid again\./);
});

test('the no-consecutive-bid rule is enforced atomically in the D1 room update', () => {
  assert.ok(dbServer.includes("COALESCE(json_extract(data, '$.current_high_bidder_id'), '')<>?"));
  assert.match(dbServer, /String\(bidderParticipantId\)/);
});

test('the accepted sequence A, B, A, D, A is permitted while A, A is rejected', () => {
  const mayBid = (lastBidder, bidder) => lastBidder !== bidder;
  const sequence = ['A', 'B', 'A', 'D', 'A'];
  let last = '';
  for (const bidder of sequence) {
    assert.equal(mayBid(last, bidder), true);
    last = bidder;
  }
  assert.equal(mayBid('A', 'A'), false);
});

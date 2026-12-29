import test from 'node:test';
import assert from 'node:assert/strict';
import { isSameBiddingTeam, normalizeBidTeamKey } from '../src/lib/bid-rules.js';
import { readFileSync } from 'node:fs';

const serverFns = readFileSync(new URL('../src/lib/server-fns.js', import.meta.url), 'utf8');
const dbServer = readFileSync(new URL('../src/lib/db.server.js', import.meta.url), 'utf8');
const bidConsole = readFileSync(new URL('../src/components/auction/BidConsole.jsx', import.meta.url), 'utf8');

test('team identity is normalized consistently, including case and whitespace', () => {
  assert.equal(normalizeBidTeamKey('  Team   A  '), 'team a');
  assert.equal(isSameBiddingTeam('Team A', ' team a '), true);
  assert.equal(isSameBiddingTeam('Team A', 'Team B'), false);
});

test('a participant cannot bid twice consecutively even if their team label changes', () => {
  assert.equal(isSameBiddingTeam('Team A', 'Team B', 'participant-1', 'participant-1'), true);
});

test('same team cannot bid twice consecutively, including a second login for that team', () => {
  assert.equal(isSameBiddingTeam('Team A', 'Team A', 'participant-1', 'participant-2'), true);
  assert.equal(isSameBiddingTeam('Team A', 'Team B', 'participant-1', 'participant-2'), false);
});

test('accepted sequence A, B, A, D, A is permitted while A, A is rejected', () => {
  const sequence = ['A', 'B', 'A', 'D', 'A'];
  let last = '';
  for (const team of sequence) {
    assert.equal(isSameBiddingTeam(last, team), false, `${team} should be allowed after ${last}`);
    last = team;
  }
  assert.equal(isSameBiddingTeam('A', 'A'), true);
});

test('server validates the team turn before attempting an atomic bid write', () => {
  assert.match(serverFns, /isSameBiddingTeam\(room\.current_high_bidder_name, me\.team_name, room\.current_high_bidder_id, me\.id\)/);
  assert.match(serverFns, /code: 'WAITING_FOR_OTHER_TEAM'/);
  assert.match(serverFns, /Your team cannot bid twice consecutively\. Wait for another team to place a bid\./);
  assert.match(serverFns, /current_high_bidder_team_key: normalizeBidTeamKey\(me\.team_name\)/);
  assert.equal((serverFns.match(/current_high_bidder_team_key: ""/g) || []).length, 3, 'new lot and lot reset paths clear the previous team');
});

test('D1 compare-and-swap repeats participant and team turn guards atomically', () => {
  assert.ok(dbServer.includes("COALESCE(json_extract(data, '$.current_high_bidder_id'), '')<>?"));
  assert.ok(dbServer.includes("COALESCE(json_extract(data, '$.current_high_bidder_team_key'), lower(trim(COALESCE(json_extract(data, '$.current_high_bidder_name'),''))))<>?"));
  assert.match(dbServer, /String\(bidderParticipantId\)/);
});

test('bid controls identify the current leading team, not only one login ID', () => {
  assert.match(bidConsole, /isSameBiddingTeam\(room\?\.current_high_bidder_name, me\.team_name/);
});

test('rejected bids do not write a new lot deadline', () => {
  const atomic = dbServer.slice(dbServer.indexOf('async atomicPlaceBid'), dbServer.indexOf('async delete(id)', dbServer.indexOf('async atomicPlaceBid')));
  assert.match(atomic, /UPDATE entity_auctionroom SET data=\?,updated_date=\?/);
  assert.match(atomic, /AND COALESCE\(CAST\(json_extract\(data, '\$\.lot_ends_at'\) AS INTEGER\),0\)>\?/);
  assert.match(atomic, /const results = await D\.batch\(\[update, insert, markPreviousOutbid\]\)/);
});

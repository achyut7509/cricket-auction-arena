import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canDeleteAuction } from '../src/lib/auction-calculations.js';

const states = [
  'WAITING', 'READY', 'SCHEDULED', 'UPCOMING', 'AUCTION_LIVE',
  'AUCTION_PAUSED', 'AUCTION_HELD', 'AUCTION_COMPLETED', 'COMPLETED',
  'MATCH_SIMULATION', 'CANCELLED', 'ABANDONED',
];

test('Global Super Admin deletion policy covers every visibility and lifecycle state', () => {
  for (const visibility of ['public', 'private']) {
    for (const status of states) {
      assert.equal(canDeleteAuction({ id: 'room-1', created_by: 'creator-2', visibility, status }, {
        id: 'super-admin-id', role: 'GLOBAL_SUPER_ADMIN',
      }), true, `${visibility} ${status}`);
    }
  }
});

test('ordinary users and assigned hosts cannot delete another creator auction', () => {
  for (const role of ['user', 'host', 'admin', 'spectator']) {
    assert.equal(canDeleteAuction({ created_by: 'creator-2', status: 'COMPLETED' }, {
      id: 'different-user', role,
    }), false, role);
  }
});

test('backend re-verifies the reserved Super Admin identity in D1 before deletion', async () => {
  const [server, database] = await Promise.all([
    readFile(new URL('../src/lib/server-fns.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/db.server.js', import.meta.url), 'utf8'),
  ]);
  assert.match(database, /export async function isGlobalSuperAdminAccount\(userId\)/);
  assert.match(database, /lower\(username\)=\? AND role=\?/);
  assert.match(server, /const isSuperAdmin = await isGlobalSuperAdminAccount\(context\.user\.id\)/);
  assert.match(server, /const deletionActor = \{/);
  assert.match(server, /if \(!canDeleteAuction\(room, deletionActor\)\)/);
});

test('rooms UI does not apply creator/status checks to Global Super Admin', async () => {
  const route = await readFile(new URL('../src/routes/_authed/rooms.jsx', import.meta.url), 'utf8');
  assert.match(route, /user\?\.role === "GLOBAL_SUPER_ADMIN" \|\|/);
  assert.match(route, /if \(!isSuperAdmin && !isCompleted\)/);
  assert.match(route, /if \(!isSuperAdmin && String\(room\.created_by/);
  assert.doesNotMatch(route, /Only the original auction host can delete this auction/);
});


test('reserved Host@123 role remains effective if the account email changes', async () => {
  const database = await readFile(new URL('../src/lib/db.server.js', import.meta.url), 'utf8');
  assert.match(database, /lower\(username\)=\? AND role=\?/);
  assert.match(database, /String\(row\.username \|\| ''\)\.toLowerCase\(\) === HOST_USERNAME/);
  assert.doesNotMatch(database, /SELECT id FROM users WHERE id=\? AND username=\? AND email=\? AND role=\?/);
});

test('Global Super Admin deletion endpoint does not apply owner or lifecycle checks', async () => {
  const server = await readFile(new URL('../src/lib/server-fns.js', import.meta.url), 'utf8');
  const start = server.indexOf('export const deleteAuction');
  const end = server.indexOf('export const getOperationalMetrics', start);
  const handler = server.slice(start, end);
  assert.match(handler, /const isSuperAdmin = await isGlobalSuperAdminAccount\(context\.user\.id\)/);
  assert.match(handler, /if \(!canDeleteAuction\(room, deletionActor\)\)/);
  assert.doesNotMatch(handler, /if \(room\.status/);
  assert.doesNotMatch(handler, /room\.created_by !== context\.user\.id/);
});


test('reserved Super Admin bootstrap and login are keyed to Host@123, not a mutable contact email', async () => {
  const database = await readFile(new URL('../src/lib/db.server.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../postgres/migrations/0002_auth_schema_upgrade.sql', import.meta.url), 'utf8');
  assert.match(migration, /UPDATE users\s+SET role = 'GLOBAL_SUPER_ADMIN'\s+WHERE lower\(username\) = 'host@123'/);
  assert.match(database, /String\(u\.username \|\| ''\)\.toLowerCase\(\)===HOST_USERNAME/);
  assert.doesNotMatch(database, /u\.email!==HOST_EMAIL/);
});


test('Super Admin force-end is available before start while normal host completion remains live/paused only', async () => {
  const server = await readFile(new URL('../src/lib/server-fns.js', import.meta.url), 'utf8');
  assert.match(server, /const forceEndStateEligible = \["WAITING", "READY", "SCHEDULED", "UPCOMING", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"\]\.includes\(roomStatus\)/);
  assert.match(server, /isSuperAdmin \? !forceEndEligibleStatuses\.includes\(currentStatus\) : !\["AUCTION_LIVE", "AUCTION_PAUSED"\]\.includes\(currentStatus\)/);
});

test('Super Admin finalization always loads the player pool before preserving unsold eligibility', async () => {
  const server = await readFile(new URL('../src/lib/server-fns.js', import.meta.url), 'utf8');
  const start = server.indexOf('export const finalizeAuction');
  const end = server.indexOf('export const setLineup', start);
  const handler = server.slice(start, end);
  assert.match(handler, /let poolPage;/);
  assert.match(handler, /if \(!poolPage\)\s*\{\s*poolPage = await db\.entities\.AuctionPlayerPool\.filter/);
  assert.match(handler, /const unsoldRows = \(poolPage\.items \|\| poolPage\)\.filter/);
});

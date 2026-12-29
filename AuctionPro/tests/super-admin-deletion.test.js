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
  assert.match(database, /username=\? AND email=\? AND role=\?/);
  assert.match(server, /const isSuperAdmin = await isGlobalSuperAdminAccount\(context\.user\.id\)/);
  assert.match(server, /if \(!isSuperAdmin && !canDeleteAuction/);
});

test('rooms UI does not apply creator/status checks to Global Super Admin', async () => {
  const route = await readFile(new URL('../src/routes/_authed/rooms.jsx', import.meta.url), 'utf8');
  assert.match(route, /user\?\.role === "GLOBAL_SUPER_ADMIN" \|\|/);
  assert.match(route, /if \(!isSuperAdmin && !isCompleted\)/);
  assert.match(route, /if \(!isSuperAdmin && String\(room\.created_by/);
  assert.doesNotMatch(route, /Only the original auction host can delete this auction/);
});

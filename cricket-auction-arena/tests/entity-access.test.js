import test from "node:test";
import assert from "node:assert/strict";
import { canUseGenericEntityApi } from "../src/lib/entity-access.js";

test("generic entity API keeps player master reads available", () => {
  assert.equal(canUseGenericEntityApi(null, "PlayerMaster", "list"), true);
  assert.equal(canUseGenericEntityApi({ role: "user" }, "PlayerMaster", "filter"), true);
});

test("raw private auction entities cannot be read by ordinary users or platform admins", () => {
  for (const role of ["user", "admin", "host"]) {
    for (const entity of ["AuctionRoom", "AuctionParticipant", "AuctionBid", "AuctionPlayerPool", "TeamSquad"]) {
      assert.equal(canUseGenericEntityApi({ role }, entity, "list"), false);
      assert.equal(canUseGenericEntityApi({ role }, entity, "get"), false);
    }
  }
});

test("only Global Super Admin can use raw auction room aggregate count", () => {
  assert.equal(canUseGenericEntityApi({ role: "admin" }, "AuctionRoom", "count"), false);
  assert.equal(canUseGenericEntityApi({ role: "GLOBAL_SUPER_ADMIN" }, "AuctionRoom", "count"), true);
});

test("generic writes are restricted to player master maintenance by authorized roles", () => {
  assert.equal(canUseGenericEntityApi({ role: "user" }, "PlayerMaster", "update"), false);
  assert.equal(canUseGenericEntityApi({ role: "admin" }, "PlayerMaster", "update"), true);
  assert.equal(canUseGenericEntityApi({ role: "GLOBAL_SUPER_ADMIN" }, "PlayerMaster", "update"), true);
  assert.equal(canUseGenericEntityApi({ role: "GLOBAL_SUPER_ADMIN" }, "AuctionRoom", "delete"), false);
});

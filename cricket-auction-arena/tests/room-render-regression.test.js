import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/components/auction/BidConsole.jsx", import.meta.url), "utf8");

test("BidConsole derives holdActive before reading it in the closed-state calculation", () => {
    const declaration = source.indexOf("const holdActive =");
    const use = source.indexOf("const closed =");
    assert.notEqual(declaration, -1, "holdActive declaration must exist");
    assert.notEqual(use, -1, "closed-state calculation must exist");
    assert.ok(declaration < use, "holdActive must be initialized before closed reads it");
});

test("BidConsole uses configured maximum squad size when deciding whether a bidder is full", () => {
    assert.match(source, /const squadLimit = Number\(room\?\.max_squad_size \|\| room\?\.squad_size \|\| 0\)/);
    assert.match(source, /Number\(me\.players_count \|\| 0\) >= squadLimit/);
});

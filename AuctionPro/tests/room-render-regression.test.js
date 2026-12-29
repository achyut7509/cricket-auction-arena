import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("BidConsole initializes holdActive before deriving the closed state", () => {
    const source = readFileSync(new URL("../src/components/auction/BidConsole.jsx", import.meta.url), "utf8");
    const holdDeclaration = source.indexOf("const holdActive =");
    const closedDeclaration = source.indexOf("const closed =");
    assert.notEqual(holdDeclaration, -1, "holdActive declaration must exist");
    assert.notEqual(closedDeclaration, -1, "closed declaration must exist");
    assert.ok(
        holdDeclaration < closedDeclaration,
        "holdActive must be initialized before closed reads it (prevents temporal-dead-zone crash)",
    );
});

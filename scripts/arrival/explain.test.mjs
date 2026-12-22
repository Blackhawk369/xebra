import assert from "node:assert/strict";
import test from "node:test";
import { explain } from "./explain.mjs";

const errors = { 1: "This is not a CCTP V2 burn message." };
// What testnet answered on 21 Dec 2026 to a deposit asking for more shares than the vault gives.
const error = "HostError: Error(Contract, #1)";

test("an adapter's error is not read as the arrival contract's", () => {
  const out = explain(error, ["deposit"], errors);
  assert.match(out, /^The deposit failed/);
  assert.doesNotMatch(out, /not a CCTP V2 burn message/);
});

test("the arrival contract's own error is still named", () => {
  assert.equal(explain(error, [], errors), `${errors[1]} ${error}`);
});

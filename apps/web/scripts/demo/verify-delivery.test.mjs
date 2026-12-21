import assert from "node:assert/strict";
import { xdr } from "@stellar/stellar-sdk";
import { test } from "vitest";
import { extractDeliveryFromOps } from "./verify-delivery.mjs";

const RECIPIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

function makeMessage() {
  const hookBody = Buffer.from(RECIPIENT, "utf8");
  const hook = Buffer.alloc(32 + hookBody.length);
  hook.writeUInt32BE(hookBody.length, 28);
  hookBody.copy(hook, 32);

  const buf = Buffer.alloc(148 + 228 + hook.length);
  buf.writeUInt32BE(1, 0);
  buf.writeUInt32BE(6, 4); // Base
  buf.writeUInt32BE(27, 8); // Stellar
  buf[43] = 0x42; // nonce low byte
  const body = buf.subarray(148);
  body.writeUInt32BE(1, 0);
  body.writeBigUInt64BE(25_000_000n, 92); // 25.00 USDC
  body.writeBigUInt64BE(50_000n, 220); // 0.05 USDC fee
  hook.copy(body, 228);
  return buf;
}

test("extractDeliveryFromOps parses a CCTP mint operation", () => {
  const op = {
    type: "invoke_host_function",
    transaction_successful: true,
    parameters: [
      { type: "Address", value: "" },
      { type: "Sym", value: xdr.ScVal.scvSymbol("mint_and_forward").toXDR("base64") },
      { type: "Bytes", value: xdr.ScVal.scvBytes(makeMessage()).toXDR("base64") },
    ],
  };
  const d = extractDeliveryFromOps([op]);
  assert.ok(d);
  assert.equal(d.sourceChain, "base");
  assert.equal(d.amountUsdc, "25.00");
  assert.equal(d.circleFeeUsdc, "0.05");
  assert.equal(d.recipient, RECIPIENT);
  assert.ok(d.nonce.endsWith("42"));
});

test("extractDeliveryFromOps returns null when the transaction is not a CCTP mint", () => {
  assert.equal(extractDeliveryFromOps([{ type: "payment", transaction_successful: true }]), null);
});

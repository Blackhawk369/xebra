// The burn that arrives through contracts/stellar-arrival, and the hook bytes it carries. The hook
// layout is documented in that contract's src/parse.rs.
//
// A burn whose mintRecipient is the arrival contract can only be completed by it, and CCTP has no
// refund: an address this function refuses is one that would have left the USDC stuck for good.
// It does not check that the beneficiary can receive USDC (account and trustline): do that before
// burning.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const { StrKey } = createRequire(join(ROOT, "packages/sdk/package.json"))("@stellar/stellar-sdk");

const DOMAIN_STELLAR = 27;
const STANDARD_FINALITY = 2000;
const DELIVER = 0;
const DEPOSIT = 1;
const I128_MAX = (1n << 127n) - 1n;

export function contractBytes32(contractId) {
  return Buffer.from(StrKey.decodeContract(contractId));
}

function requireContract(name, id) {
  if (!StrKey.isValidContract(id ?? "") || contractBytes32(id).every((b) => b === 0)) {
    throw new Error(`${name} must be the id of a deployed contract (C...)`);
  }
}

function u32(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
}

function i128(name, value) {
  if (typeof value !== "bigint" || value < 0n || value > I128_MAX) {
    throw new Error(`${name} must be a whole, non-negative BigInt`);
  }
  return Buffer.from(value.toString(16).padStart(32, "0"), "hex");
}

/**
 * @param {object} p
 * @param {string} p.arrival The arrival contract id.
 * @param {string} p.usdc The Stellar USDC contract id.
 * @param {string} p.beneficiary G, C or M address.
 * @param {bigint} p.fee USDC with 7 decimals. The contract takes none if it is over a tenth of
 *   what is minted.
 * @param {{ adapter: string, minShares: bigint }} [p.deposit] Omit to deliver plain USDC.
 */
export function buildArrivalHook({ arrival, usdc, beneficiary, fee, deposit }) {
  requireContract("arrival", arrival);
  requireContract("usdc", usdc);
  if (beneficiary === arrival || beneficiary === usdc) {
    throw new Error(
      "beneficiary cannot be the arrival or USDC contract: the burn could never be completed",
    );
  }
  const known =
    StrKey.isValidEd25519PublicKey(beneficiary) ||
    StrKey.isValidContract(beneficiary) ||
    StrKey.isValidMed25519PublicKey(beneficiary);
  if (!known) throw new Error("beneficiary must be a Stellar G, C or M address");
  const strkey = Buffer.from(beneficiary, "ascii");
  return Buffer.concat([
    Buffer.alloc(24), // reserved: zero keeps Circle's forwarding service out
    u32(0), // version
    u32(strkey.length),
    strkey,
    u32(deposit ? DEPOSIT : DELIVER),
    deposit ? contractBytes32(deposit.adapter) : Buffer.alloc(32),
    i128("minShares", deposit ? deposit.minShares : 0n),
    i128("fee", fee),
  ]);
}

/**
 * The arguments for Circle's `depositForBurnWithHook`, in order. `mintRecipient` and
 * `destinationCaller` are both the arrival contract and cannot be set: with no `destinationCaller`
 * anyone could mint into the contract directly, and that USDC could never be moved again.
 *
 * @param {object} p Everything `buildArrivalHook` takes, and:
 * @param {bigint} p.amount USDC to burn, in the source chain's units.
 * @param {string} p.burnToken USDC on the source chain (EVM address).
 * @param {bigint} [p.maxFee] Circle's fee limit; 0 for a Standard transfer.
 * @param {number} [p.minFinality] 2000 is Standard.
 */
export function buildArrivalBurn({
  amount,
  burnToken,
  maxFee = 0n,
  minFinality = STANDARD_FINALITY,
  ...rest
}) {
  for (const name of ["mintRecipient", "destinationCaller"]) {
    if (name in rest) throw new Error(`${name} is always the arrival contract: do not pass it`);
  }
  const hook = buildArrivalHook(rest);
  const contract = `0x${contractBytes32(rest.arrival).toString("hex")}`;
  return [
    amount,
    DOMAIN_STELLAR,
    contract,
    burnToken,
    contract,
    maxFee,
    minFinality,
    `0x${hook.toString("hex")}`,
  ];
}

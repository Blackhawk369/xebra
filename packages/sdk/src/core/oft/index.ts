import { XebraError } from "../../errors.js";
import {
  OFT_DEPLOYMENTS,
  OFT_SHARED_DECIMALS,
  type OftChain,
  type OftCoin,
  type OftDeployment,
} from "./registry.js";

export * from "./registry.js";
export * from "./status.js";

/**
 * Why a LayerZero send stops before anything leaves the wallet:
 *
 * - `no_route`: that coin does not go between those two chains.
 * - `bad_amount`: not a positive number, or finer than 6 decimals.
 * - `bad_recipient`: not an address that can be paid on the destination.
 * - `recipient_cannot_receive`: a Stellar account without the coin's trustline, or a contract
 *   that does not exist.
 * - `paused`: the issuer has paused the coin's contract.
 * - `send_limit`: more, or less, than the contract takes right now.
 * - `insufficient_balance`: the wallet holds less than the amount.
 * - `insufficient_fee`: the wallet cannot pay LayerZero's fee, in the source chain's gas coin.
 * - `quote_failed`: the contract refused to price the send.
 */
export type OftErrorCode =
  | "no_route"
  | "bad_amount"
  | "bad_recipient"
  | "recipient_cannot_receive"
  | "paused"
  | "send_limit"
  | "insufficient_balance"
  | "insufficient_fee"
  | "quote_failed";

/** Thrown before any transaction is handed out: nothing has left the wallet. */
export class OftError extends XebraError {
  constructor(code: OftErrorCode, message: string, opts?: { cause?: unknown }) {
    super(code, message, opts);
    this.name = "OftError";
  }
}

/** Both ends of a route, or an `OftError` naming what is missing. */
export function oftRoute(
  coin: OftCoin,
  from: OftChain,
  to: OftChain,
): { source: OftDeployment; destination: OftDeployment } {
  const source = OFT_DEPLOYMENTS[coin]?.[from];
  const destination = OFT_DEPLOYMENTS[coin]?.[to];
  // PYUSD and USDe on Stellar are peered with Ethereum; EVM to EVM was not checked, so not offered.
  if (!source || !destination || from === to || (from !== "stellar" && to !== "stellar")) {
    throw new OftError("no_route", `${coin} is not offered from ${from} to ${to}.`);
  }
  return { source, destination };
}

/** The coins a route takes, for a picker to show only those. */
export function oftCoins(from: OftChain, to: OftChain): OftCoin[] {
  return (Object.keys(OFT_DEPLOYMENTS) as OftCoin[]).filter((coin) => {
    try {
      oftRoute(coin, from, to);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * The typed amount in a chain's own units. Refuses more than 6 decimals rather than rounding:
 * the contract would leave the remainder behind, and rounding up would send more than was typed.
 */
export function parseOftAmount(input: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(input.trim());
  const fraction = (match?.[2] ?? "").replace(/0+$/, "");
  if (!match || fraction.length > Math.min(decimals, OFT_SHARED_DECIMALS)) {
    throw new OftError("bad_amount", "Enter an amount with at most 6 decimal places.");
  }
  const units =
    BigInt(match[1] as string) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0") || "0");
  if (units <= 0n) throw new OftError("bad_amount", "Enter an amount above zero.");
  return units;
}

/** The same value in another chain's decimals, rounded down to what 6 shared decimals carry. */
export function convertOftUnits(units: bigint, from: number, to: number): bigint {
  if (units < 0n) throw new OftError("bad_amount", "An amount cannot be negative.");
  const shared = units / 10n ** BigInt(from - OFT_SHARED_DECIMALS);
  return shared * 10n ** BigInt(to - OFT_SHARED_DECIMALS);
}

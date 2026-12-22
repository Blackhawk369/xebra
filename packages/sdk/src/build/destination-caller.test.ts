import {
  FINALITY,
  ZERO_BYTES32,
  encodeDepositForBurnWithHook,
  recipientAndHook,
} from "@xebra/cctp-evm";
import { decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { burnDestinationCaller, stellarBurnRecipient } from "../core/cctp/sui-stellar.js";
import { EVM_CHAINS } from "../core/chains/evm.js";
import { aptosBurnArgs } from "./aptos.js";
import { evmBurnCall } from "./evm.js";
import { forwardBurnArgs } from "./sui.js";

const TOKEN_MESSENGER_ABI = parseAbi([
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
  "function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)",
]);

const EVM_RECIPIENT = "0x1111111111111111111111111111111111111111";
const SOLANA_ATA = `0x${"ab".repeat(32)}` as const;
const SOLANA_OWNER = `0x${"cd".repeat(32)}` as const;
const SUI_RECIPIENT = `0x${"22".repeat(32)}` as const;
const STELLAR_RECIPIENT = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const FORWARDER_CALLER = burnDestinationCaller().toLowerCase();

describe("destinationCaller across SDK burn builders (#383)", () => {
  it("sets destinationCaller to zero for EVM -> EVM, Solana, and Sui routes", () => {
    const cases = [
      { destinationDomain: 6, recipient: EVM_RECIPIENT, maxFee: 50_000n },
      {
        destinationDomain: 5,
        recipient: { kind: "solana" as const, tokenAccount: SOLANA_ATA },
        maxFee: 50_000n,
      },
      {
        destinationDomain: 5,
        recipient: {
          kind: "solana" as const,
          tokenAccount: SOLANA_ATA,
          createAccountFor: SOLANA_OWNER,
        },
        maxFee: 50_000n,
      },
      {
        destinationDomain: 8,
        recipient: { kind: "sui" as const, address: SUI_RECIPIENT },
        maxFee: 0n,
      },
    ];

    for (const c of cases) {
      const encoded = encodeDepositForBurnWithHook({
        amount: 10_000_000n,
        destinationDomain: c.destinationDomain,
        recipient: c.recipient,
        burnToken: EVM_CHAINS.base.usdcAddress,
        maxFee: c.maxFee,
        minFinalityThreshold: FINALITY.standard,
      });
      const call = evmBurnCall(
        {
          source: EVM_CHAINS.base,
          destination: { cctpDomainId: c.destinationDomain },
          recipient: c.recipient,
          amount: 10_000_000n,
          maxFee: c.maxFee,
          finality: FINALITY.standard,
          via: null,
        },
        1_800_001_800n,
      );
      expect(call.data.startsWith(encoded)).toBe(true);
      const decoded = decodeFunctionData({ abi: TOKEN_MESSENGER_ABI, data: encoded });
      expect(decoded.args[4]).toBe(ZERO_BYTES32);
    }
  });

  it("sets destinationCaller to Circle's permissionless CctpForwarder for EVM -> Stellar", () => {
    const recipient = stellarBurnRecipient(STELLAR_RECIPIENT);
    const encoded = encodeDepositForBurnWithHook({
      amount: 10_000_000n,
      destinationDomain: 27,
      recipient,
      burnToken: EVM_CHAINS.base.usdcAddress,
      maxFee: 0n,
      minFinalityThreshold: FINALITY.standard,
    });
    const call = evmBurnCall(
      {
        source: EVM_CHAINS.base,
        destination: { cctpDomainId: 27 },
        recipient,
        amount: 10_000_000n,
        maxFee: 0n,
        finality: FINALITY.standard,
        via: null,
      },
      1_800_001_800n,
    );
    expect(call.data.startsWith(encoded)).toBe(true);
    const decoded = decodeFunctionData({ abi: TOKEN_MESSENGER_ABI, data: encoded });
    expect((decoded.args[4] as string).toLowerCase()).toBe(FORWARDER_CALLER);
  });

  it("sets destinationCaller to zero for Sui -> EVM and Sui -> Solana", () => {
    expect(forwardBurnArgs(EVM_RECIPIENT, 6).destinationCaller).toBe(ZERO_BYTES32);
    expect(forwardBurnArgs({ kind: "solana", tokenAccount: SOLANA_ATA }, 5).destinationCaller).toBe(
      ZERO_BYTES32,
    );
  });

  it("sets destinationCaller to zero for Aptos -> EVM/Solana and to CctpForwarder for Aptos -> Stellar", () => {
    const toBase = aptosBurnArgs({
      amount: 10_000_000n,
      destinationDomain: 6,
      recipient: EVM_RECIPIENT,
      maxFee: 50_000n,
    });
    expect(toBase.destinationCaller).toBe(ZERO_BYTES32);

    const toSolana = aptosBurnArgs({
      amount: 10_000_000n,
      destinationDomain: 5,
      recipient: { kind: "solana", tokenAccount: SOLANA_ATA, createAccountFor: SOLANA_OWNER },
      maxFee: 50_000n,
    });
    expect(toSolana.destinationCaller).toBe(ZERO_BYTES32);

    const toStellar = aptosBurnArgs({
      amount: 10_000_000n,
      destinationDomain: 27,
      recipient: stellarBurnRecipient(STELLAR_RECIPIENT),
      maxFee: 0n,
    });
    expect(toStellar.destinationCaller.toLowerCase()).toBe(FORWARDER_CALLER);
  });

  it("never restricts recipientAndHook to a private caller", () => {
    expect(recipientAndHook(EVM_RECIPIENT, 6).destinationCaller).toBe(ZERO_BYTES32);
    expect(recipientAndHook({ kind: "sui", address: SUI_RECIPIENT }, 8).destinationCaller).toBe(
      ZERO_BYTES32,
    );
    expect(
      recipientAndHook(stellarBurnRecipient(STELLAR_RECIPIENT), 27).destinationCaller.toLowerCase(),
    ).toBe(FORWARDER_CALLER);
  });
});

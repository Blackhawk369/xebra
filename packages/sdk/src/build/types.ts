import type { ChainId } from "../core/chains/ids.js";

/** A transaction for the user's wallet to sign. Never signed, never sent, by Xebra. */
export type UnsignedTx =
  | { kind: "stellar"; xdr: string; networkPassphrase: string }
  /** `value` is wei: "0", except on a LayerZero send, which carries LayerZero's delivery fee. */
  | { kind: "evm"; chainId: number; to: `0x${string}`; data: `0x${string}`; value: string }
  | { kind: "sui"; json: string }
  /**
   * An Aptos Move script: Circle's precompiled burn and its arguments after the signer, in order
   * (`@xebra/sdk/build`'s `aptosBurnPayload` turns them into what a wallet takes).
   */
  | {
      kind: "aptos";
      chainId: number;
      bytecode: `0x${string}`;
      arguments: {
        amount: string;
        destinationDomain: number;
        mintRecipient: `0x${string}`;
        destinationCaller: `0x${string}`;
        burnToken: `0x${string}`;
        maxFee: string;
        minFinalityThreshold: number;
        hookData: `0x${string}`;
      };
    }
  /**
   * A legacy Solana transaction, serialized, base64. A claim carries no signatures; a burn from
   * Solana already carries one, its one-time message account's, and needs only the sender's.
   */
  | { kind: "solana"; transaction: string }
  /**
   * An Aptos entry-function call, for wallets' `signAndSubmitTransaction({ data })`: the function,
   * its type arguments and its arguments after the signer, as strings.
   */
  | {
      kind: "aptos_call";
      chainId: number;
      function: string;
      typeArguments: string[];
      functionArguments: string[];
    }
  /**
   * A Hyperliquid action, signed as EIP-712 typed data and never sent as a transaction: the wallet
   * signs `typedData` (`eth_signTypedData_v4`, on the chain `typedData.domain.chainId` names), and
   * `{ action, nonce, signature: { r, s, v } }` is POSTed to `exchangeUrl`
   * (`@xebra/sdk/build`'s `hyperliquidExchangeBody` makes it). No gas.
   */
  | {
      kind: "hyperliquid";
      /** Hyperliquid's own endpoint, and only that: a client posts the signed action here. */
      exchangeUrl: "https://api.hyperliquid.xyz/exchange";
      /** The action's nonce, in milliseconds: the body's `nonce`. */
      nonce: number;
      /** The action as Hyperliquid takes it, `type` and `signatureChainId` included. */
      action: Record<string, string | number>;
      typedData: {
        domain: {
          name: "HyperliquidSignTransaction";
          version: "1";
          chainId: number;
          verifyingContract: "0x0000000000000000000000000000000000000000";
        };
        types: Record<string, Array<{ name: string; type: string }>>;
        primaryType: string;
        message: Record<string, string | number>;
      };
    };

/** One signature in a transfer, in the order the wallet should be asked. */
export interface TransferStep {
  /**
   * What this signature does. `fee`: Xebra's flat fee, a USDC transfer to Xebra's fee address on
   * the source chain.
   */
  id: "approve" | "burn" | "send" | "fee" | "open_account" | "claim";
  /** The chain the transaction is for. */
  chain: ChainId;
  /** One sentence a person can read before signing. */
  description: string;
  /**
   * The transaction, by `kind`: `stellar` (`xdr`, `networkPassphrase`), `evm` (`chainId`, `to`,
   * `data`, `value: "0"`), `sui` (`json`), `solana` (`transaction`, base64, unsigned), `aptos`,
   * `aptos_call` and `hyperliquid` (typed data to sign, and the action to post).
   */
  tx: UnsignedTx;
  /** When the transaction stops being valid (ISO 8601), or null when it does not expire. */
  expiresAt: string | null;
}

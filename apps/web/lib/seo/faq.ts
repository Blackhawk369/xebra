import { FEES } from "./facts";

export interface Faq {
  q: string;
  /** Markdown. */
  a: string;
}

/**
 * The questions people ask before moving money, answered as the bridge actually behaves.
 * `arcViaWrapper`: whether transfers out of Arc go through Xebra's contract (and pay its fee).
 */
export function faqFor(arcViaWrapper: boolean): Faq[] {
  const arcFeeSentence = arcViaWrapper
    ? `From Arc the same rule applies, through Xebra's contract on Arc, plus a fraction of a cent of Arc gas, which Arc charges in USDC.`
    : `From Arc, and from every chain without a Xebra contract, Xebra takes 0.01 USDC plus 0.01% of the amount, paid beside the burn, plus Circle's delivery fee, usually a few cents. Arc charges gas in USDC, a fraction of a cent.`;

  return [
    {
      q: "Is the USDC I receive wrapped or bridged?",
      a: "No. Xebra uses Circle's Cross-Chain Transfer Protocol (CCTP): Circle burns your USDC on the chain you send from and mints the same amount of native USDC, issued by Circle, on the chain you send to. There is no wrapped token, no liquidity pool and no IOU.",
    },
    {
      q: "What does a transfer cost?",
      a: `From Stellar, Xebra's fee is ${FEES.bps / 100}% of the amount, at least ${FEES.minFeeUsdc} USDC, and Circle's delivery fee is paid out of it rather than added on top. The Stellar network fee is a fraction of a cent in XLM. ${arcFeeSentence} The bridge shows exactly what the recipient will get before you sign. See [fees](/fees).`,
    },
    {
      q: "How long does a transfer take?",
      a: "Usually a few minutes. Circle attests the burn once the chain you send from has finalised it. On most chains Circle's Forwarding Service then mints on the destination and pays the gas there. Into Stellar and Sui, Circle does not deliver: Xebra's relayer finishes the mint, or the receiver can at [claim](/claim).",
    },
    {
      q: "What happens if my transfer does not arrive?",
      a: "It is not lost. Every burn is attested by Circle and can be minted on the destination by anyone. On most chains Circle delivers it; into Stellar and Sui, Xebra's relayer finishes it, or the receiver can. To finish it yourself, open [claim](/claim), paste the burn's transaction hash, and submit the mint from your own wallet. You pay that chain's gas, a cent or so. Into Stellar, the receiver needs USDC added to their wallet first.",
    },
    {
      q: "Does Xebra hold my funds?",
      a: arcViaWrapper
        ? "Not between transactions. From Stellar your USDC moves from your wallet to Circle inside the one transaction you sign. From Arc, Circle's contract burns from whoever calls it, so Xebra's contract holds the USDC for the length of that one transaction and the transaction fails unless it burns exactly what it should. Either way, once signed, nobody can stop or redirect the transfer, and anyone can complete it."
        : "No. From Stellar your USDC moves from your wallet to Circle inside the one transaction you sign; from Arc your wallet calls Circle directly. Once signed, nobody can stop or redirect the transfer, and anyone can complete it.",
    },
    {
      q: "Which wallets can I use?",
      a: "To send from Stellar, Freighter or the LOBSTR browser extension. From Arc and other EVM chains, any browser EVM wallet such as MetaMask or Rabby. From Sui, a Sui wallet such as Slush; from Solana, Phantom, Solflare or Backpack; from Aptos, Petra or Nightly. To receive, you only need an address on the destination chain; connecting a wallet there just fills it in.",
    },
    {
      q: "Is there a minimum or maximum amount?",
      a: `From Stellar, ${FEES.minTransferUsdc} to ${FEES.stellarMaxTransferUsdc} USDC per transfer (as of ${FEES.asOf}); from Arc, ${FEES.minTransferUsdc} to ${FEES.arcMaxTransferUsdc} USDC per transfer (as of ${FEES.asOf}). The contracts have had no external audit. On every route Circle's fee may be at most a tenth of what is burned, so the smallest transfer depends on the route; the bridge tells you if an amount is too small.`,
    },
    {
      q: "Which chains does Xebra support?",
      a: "Stellar, Sui, Solana, Aptos, Arc and more than twenty EVM chains, including Ethereum, Base, Arbitrum, OP Mainnet, Polygon, Avalanche and Monad. Not every pair is offered in both directions; [routes](/routes) lists exactly what is live.",
    },
    {
      q: "Why does sending to a new Solana wallet cost more?",
      a: "USDC on Solana lives in a token account. If the recipient does not have one yet, Circle opens it as part of the delivery, which costs more in Solana rent and so raises the delivery fee. The bridge checks and tells you before you sign.",
    },
    {
      q: "Has Xebra been audited?",
      a: "Not externally yet. The contracts are open source, transfers are capped, and the contracts can be paused instantly while any other change waits 48 hours. See [security](/security) for the details and how to report a problem.",
    },
    {
      q: "Can I bridge USDC to Stellar or Sui from an EVM chain?",
      a: "Yes, from Ethereum, Base, Arbitrum, Monad and the other EVM chains Xebra lists. Circle does not deliver into Stellar or Sui, so Xebra's relayer completes the mint after Circle attests the burn. A Stellar recipient needs a USDC trustline; a Sui recipient needs nothing. See [routes](/routes).",
    },
    {
      q: "Can an AI agent or my own app use Xebra?",
      a: "Yes. There is a public API at https://api.xebra.exchange/v1, the @xebra/sdk package on npm, and an MCP server at https://xebra.exchange/mcp. They return quotes and unsigned transactions: the owner of the wallet signs, and no key is ever given to Xebra.",
    },
    {
      q: "What is CCTP?",
      a: "Circle's Cross-Chain Transfer Protocol: Circle's own way of moving USDC between chains by burning it on one and minting it on another, with an attestation from Circle in between. Xebra is an interface and a fee wrapper on top of it.",
    },
  ];
}

/**
 * Extracted UI copy for `/claim` and `/recover`, ready for localization.
 */
export const CLAIM_MESSAGES = {
  intro: {
    heading: "Claim a transfer yourself",
    body: "Circle’s attestation for a burn is public, so anyone holding it can complete the mint — including you, and including transfers that are not yours. Use this when Circle’s automatic delivery failed.",
  },
  howItWorks: {
    heading: "How claiming works",
    steps: [
      "Choose the chain the burn was made on and paste its transaction hash.",
      "The page asks Circle for the burn’s attestation, which is public.",
      "Connect a wallet on the destination chain and submit the mint. You pay that chain’s gas; the USDC goes to whoever the burn named.",
    ],
    solanaNote:
      "On Solana that is the transaction fee plus about 0.0007 SOL of permanent rent, and about 0.0015 SOL more if the recipient’s USDC account has to be opened first. If the page says “already minted”, Circle delivered it and there is nothing to claim.",
  },
  footer: {
    contractLabel: "Stellar contract",
  },
} as const;

export const RECOVER_MESSAGES = {
  heading: "Recover a stranded Solana mint",
  connectWallet: "Connect Phantom",
  signAndSubmit: "Sign and submit",
  signing: "Signing…",
  confirming: "Confirming…",
  payloadLabel: "Base64 recovery transaction",
} as const;

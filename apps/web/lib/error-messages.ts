/**
 * Centralized English error copy for wallet and user-facing error classifiers.
 * Regexes that inspect raw wallet/RPC errors intentionally stay in English in their classifiers.
 */
export const ERROR_MESSAGES = {
  supportLabel: "message us on X",
  askForHelp: "If it keeps happening, copy the technical details below and message us.",
  wallet: {
    declined: "You cancelled in your wallet. Nothing was sent.",
    pending: "Your wallet already has a request open. Finish or dismiss it there, then try again.",
    wrongNetwork:
      "Your wallet is on the wrong network. Switch networks in your wallet and try again.",
    disconnected:
      "Your wallet disconnected from the network. Check your wallet's activity before retrying.",
    unauthorized: "Your wallet has not authorized this account. Check permissions in your wallet.",
    timeout: "The request timed out. Check your wallet's activity before retrying.",
    network:
      "A network error occurred while communicating with the network. Check your wallet's activity before retrying.",
    funds: "Your wallet does not have enough funds or gas to complete this transfer.",
    onchain: "The transaction failed on-chain. Nothing was sent.",
    unknown: "An unexpected wallet error occurred. Please try again.",
  },
} as const;

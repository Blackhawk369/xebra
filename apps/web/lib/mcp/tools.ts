import { SUI_ADDRESS } from "@xebra/sdk/build";
import {
  EVM_CHAINS,
  type EvmChainId,
  buildDeepLink,
  checkAddressOn,
  checkSolanaAddress,
  formatUsdc,
  formatUsdc6,
  isEvmChainId,
  parseUsdc6,
} from "@xebra/sdk/core";
import type { Deps } from "../api/deps";
import { ApiError } from "../api/errors";
import { type DestId, type QuoteOption, createService } from "../api/service";
import { STELLAR_RECIPIENT_FORMAT, readStellarRecipient } from "../stellar-recipient";
import { readSuiName } from "../suins";
import { type Tool, type ToolResult, toolError, toolOk } from "./protocol";

export type { Deps, StellarRoutes } from "../api/deps";

/**
 * The four tools. They find a route, price it, hand a person a link to sign it, and report how a
 * transfer is getting on. None of them moves money or holds a key: the link opens the bridge page
 * prefilled, and the person approves in their own wallet (`packages/sdk/src/core/deep-link.ts`).
 *
 * Everything that touches the network comes in through `Deps`, so the logic here is tested with
 * fakes and the real wiring (`lib/mcp/server.ts`) is one small file.
 */

type SourceId = "stellar" | EvmChainId;

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const SOURCE_NAME = (id: SourceId): string => (id === "stellar" ? "Stellar" : EVM_CHAINS[id].name);
const DEST_NAME = (id: DestId): string =>
  id === "stellar"
    ? "Stellar"
    : id === "sui"
      ? "Sui"
      : id === "solana"
        ? "Solana"
        : EVM_CHAINS[id].name;

function readChain(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

const asSource = (raw: unknown): SourceId | null => {
  const v = readChain(raw);
  return v === "stellar" || isEvmChainId(v) ? v : null;
};
const asDest = (raw: unknown): DestId | null => {
  const v = readChain(raw);
  return v === "stellar" || v === "sui" || v === "solana" || isEvmChainId(v) ? v : null;
};

const ROUTE_ARGS = {
  from: {
    type: "string",
    description:
      "Source chain id: 'stellar', or an EVM chain id such as 'arc'. Call list_routes for the ids.",
  },
  to: {
    type: "string",
    description:
      "Destination chain id, for example 'stellar', 'sui', 'solana', 'base' or 'arbitrum'. Call list_routes for what each source reaches.",
  },
  amount: {
    type: "string",
    description:
      "Amount of USDC to send, as a decimal string with at most 6 places, for example '25.50'.",
  },
} as const;

function parseAmount(raw: unknown): bigint | string {
  if (typeof raw !== "string") return "amount must be a string such as '25.50'.";
  try {
    const units = parseUsdc6(raw);
    return units > 0n ? units : "amount must be greater than zero.";
  } catch (err) {
    return err instanceof Error ? err.message : "amount is not a valid USDC amount.";
  }
}

async function routeProblem(
  service: ReturnType<typeof createService>,
  fromRaw: unknown,
  toRaw: unknown,
): Promise<{ from: SourceId; to: DestId } | ToolResult> {
  const from = asSource(fromRaw);
  const to = asDest(toRaw);
  if (!from || !to) {
    return toolError(
      "from and to must be chain ids from list_routes (for example from 'stellar' to 'base').",
    );
  }
  try {
    await service.checkRoute(from, to);
  } catch (err) {
    if (err instanceof ApiError)
      return toolError(`${err.detail} Call list_routes for what is live.`);
    throw err;
  }
  return { from, to };
}

const isResult = (v: unknown): v is ToolResult =>
  typeof v === "object" && v !== null && "content" in v;

export function buildTools(deps: Deps): Tool[] {
  const service = createService(deps);
  const listRoutes: Tool = {
    name: "list_routes",
    title: "List Xebra routes",
    description:
      "List every route Xebra can send native USDC on right now: each source chain and the destination chains it reaches. Xebra is a non-custodial bridge built on Circle CCTP: USDC is burned on the source chain and minted as native USDC on the destination, with no wrapped token. Call this first to learn the chain ids the other tools take.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
    async run() {
      const { routes: groups, stellarContractRead } = await service.routes();
      // These tools hand out links to the bridge page for Stellar and the EVM chains only. Sui has a
      // page of its own and a link cannot preselect Aptos. A link can preselect Solana, but these
      // tools do not price or check a Solana send yet, so it is not offered here either.
      const routes = groups
        .filter((g) => g.from !== "sui" && g.from !== "solana" && g.from !== "aptos")
        .map((g) => ({ from: g.from, to: g.to.map((d) => ({ id: d.id, name: d.name })) }));
      const lines = routes
        .filter((r) => r.to.length > 0)
        .map(
          (r) =>
            `From ${service.SOURCE_NAME(r.from)} (${r.from}) to: ${r.to.map((d) => `${d.name} (${d.id})`).join(", ")}`,
        );
      const note = stellarContractRead
        ? ""
        : "\nNote: the Stellar contract could not be read just now, so the Stellar list shows only Solana and Arc. More chains may be live; try again shortly.";
      return toolOk(
        `Xebra routes (native USDC, Circle CCTP):\n${lines.join("\n")}${note}\nTo send, use create_transfer_link and have the person open it and sign in their own wallet.`,
        { routes: routes.filter((r) => r.to.length > 0) },
      );
    },
  };

  const quoteTransfer: Tool = {
    name: "quote_transfer",
    title: "Quote a transfer",
    description:
      "Price a USDC transfer on a route: the fee, what the recipient receives, and whether Circle is healthy. Read-only, nothing is sent. Fees come out of the amount, so the recipient gets amount minus fee.",
    inputSchema: {
      type: "object",
      properties: ROUTE_ARGS,
      required: ["from", "to", "amount"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(args) {
      const route = await routeProblem(service, args.from, args.to);
      if (isResult(route)) return route;
      const units = parseAmount(args.amount);
      if (typeof units === "string") return toolError(units);

      let priced: Awaited<ReturnType<typeof service.quoteOptions>>;
      try {
        priced = await service.quoteOptions({ from: route.from, to: route.to, amount: units });
      } catch (err) {
        if (err instanceof ApiError) return toolError(err.detail);
        throw err;
      }
      const { health, options } = priced;
      const status = {
        circle: health?.status ?? "ok",
        ...(health && health.reasons.length > 0 ? { circleReasons: health.reasons } : {}),
      };
      if (route.from === "stellar") return stellarAnswer(route.to, options[0], status);
      return evmAnswer(route.from, route.to, units, options, status);
    },
  };

  const createTransferLink: Tool = {
    name: "create_transfer_link",
    title: "Create a link to sign a transfer",
    description:
      "Return a xebra.exchange link that opens the bridge with the route, amount and recipient already filled in. The person opens it, checks the details and approves in their own wallet; Xebra never holds keys and the link cannot send anything by itself. Give the link to the user and tell them to check the recipient address. The recipient must be an address on the destination chain.",
    inputSchema: {
      type: "object",
      properties: {
        ...ROUTE_ARGS,
        recipient: {
          type: "string",
          description:
            "Address that receives the USDC on the destination chain: a 0x address for EVM chains, a wallet address for Solana, a G... account or an M... exchange deposit address for Stellar, a Sui address (0x and 64 hex characters) or a SuiNS name for Sui. Optional; the person can fill it in on the page.",
        },
      },
      required: ["from", "to", "amount"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(args) {
      const route = await routeProblem(service, args.from, args.to);
      if (isResult(route)) return route;
      const units = parseAmount(args.amount);
      if (typeof units === "string") return toolError(units);

      let recipient: string | undefined;
      if (args.recipient !== undefined && args.recipient !== "") {
        if (typeof args.recipient !== "string") return toolError("recipient must be a string.");
        recipient = args.recipient.trim();
        const check = checkRecipient(route.to, recipient);
        if (!check.ok) {
          return toolError(
            `That is not a valid ${DEST_NAME(route.to)} address${check.error ? `: ${check.error}` : "."}`,
          );
        }
      }

      const amount = formatUsdc6(units).replace(/,/g, "");
      // A SuiNS name is looked up by the page, which shows the address it points to; nothing here
      // can resolve it, so say who does.
      const suiName = route.to === "sui" && recipient && !SUI_ADDRESS.test(recipient);
      const url = buildDeepLink(deps.siteUrl, {
        from: route.from,
        to: route.to,
        amount,
        ...(recipient ? { recipient } : {}),
      });
      return toolOk(
        `Open this link to review and sign the transfer in your own wallet: ${url}\nIt sends ${amount} USDC from ${SOURCE_NAME(route.from)} to ${DEST_NAME(route.to)}${recipient ? ` for ${recipient}` : ""}. Check the amount and recipient on the page before approving.${suiName ? " The page looks the SuiNS name up and shows the address it points to; check that address." : ""} A transfer cannot be reversed once signed.`,
        { url, from: route.from, to: route.to, amount, ...(recipient ? { recipient } : {}) },
      );
    },
  };

  const getTransferStatus: Tool = {
    name: "get_transfer_status",
    title: "Check a transfer's status",
    description:
      "Report how a transfer is getting on, from Circle, given the transaction hash of the burn on the source chain. States include waiting, forwarding, delivered and claimable (delivery failed and the recipient can claim it at xebra.exchange/claim).",
    inputSchema: {
      type: "object",
      properties: {
        tx: {
          type: "string",
          description:
            "Transaction hash of the transfer on the source chain: 64 hex characters for Stellar, 0x plus 64 hex for EVM/Aptos, or a case-sensitive base58 digest/signature for Sui or Solana.",
        },
        from: {
          type: "string",
          description:
            "Source chain id the transaction was sent on (e.g. 'stellar', 'base', 'solana', 'sui', 'aptos'). Defaults to 'stellar'.",
        },
      },
      required: ["tx"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(args) {
      const rawFrom = args.from === undefined ? "stellar" : args.from;
      const statusSource =
        rawFrom === "solana" || rawFrom === "sui" || rawFrom === "aptos"
          ? rawFrom
          : asSource(rawFrom);
      if (!statusSource) return toolError("from must be a chain id from list_routes.");
      const rawTx = typeof args.tx === "string" ? args.tx.trim() : "";
      const isBase58 = statusSource === "sui" || statusSource === "solana";
      const tx = isBase58 ? rawTx : rawTx.toLowerCase();
      const valid =
        statusSource === "stellar"
          ? /^[0-9a-f]{64}$/.test(tx)
          : statusSource === "sui"
            ? /^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(tx)
            : statusSource === "solana"
              ? /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(tx)
              : statusSource === "aptos"
                ? /^0x[0-9a-f]{64}$/.test(tx)
                : /^0x[0-9a-f]{64}$/.test(tx);
      if (!valid) {
        return toolError(
          statusSource === "stellar"
            ? "tx must be 64 hex characters, without 0x."
            : statusSource === "sui"
              ? "tx must be a base58 Sui transaction digest."
              : statusSource === "solana"
                ? "tx must be a base58 Solana transaction signature."
                : "tx must be 0x followed by 64 hex characters.",
        );
      }
      let status: Awaited<ReturnType<typeof service.transferStatus>>;
      try {
        status = await service.transferStatus({ chain: statusSource, tx });
      } catch (err) {
        if (err instanceof ApiError) return toolError(err.detail);
        throw err;
      }
      const { circleState: state, deliveryTx: forwardTxHash, reason, claimUrl } = status;
      const fromName =
        statusSource === "solana"
          ? "Solana"
          : statusSource === "sui"
            ? "Sui"
            : statusSource === "aptos"
              ? "Aptos"
              : SOURCE_NAME(statusSource);
      return toolOk(
        `Transfer ${tx} from ${fromName}: ${state}${forwardTxHash ? `, delivered in ${forwardTxHash}` : ""}.${claimUrl ? ` Delivery did not complete on its own; the recipient can claim it at ${claimUrl}.` : ""}`,
        { from: statusSource, tx, state, forwardTxHash, reason },
      );
    },
  };

  return [listRoutes, quoteTransfer, createTransferLink, getTransferStatus];
}

type Checked = { ok: boolean; error?: string | undefined };

/**
 * The recipient, checked the way the bridge page checks it before it lets a person sign:
 * Stellar takes a G... account or an M... deposit address, Sui a full address that is not all zeros
 * or a SuiNS name, Solana a wallet, an EVM chain its own address form. Whether a Stellar account
 * exists and holds a USDC trustline is read on the page, not here.
 */
function checkRecipient(to: DestId, address: string): Checked {
  if (to === "solana") return checkSolanaAddress(address);
  if (to === "stellar") {
    return readStellarRecipient(address)
      ? { ok: true }
      : { ok: false, error: STELLAR_RECIPIENT_FORMAT };
  }
  if (to === "sui") return checkSuiRecipient(address);
  return checkAddressOn(EVM_CHAINS[to], address);
}

function checkSuiRecipient(address: string): Checked {
  if (SUI_ADDRESS.test(address)) {
    return /^0x0+$/.test(address)
      ? { ok: false, error: "the all-zero address is not a wallet." }
      : { ok: true };
  }
  if (readSuiName(address)) return { ok: true };
  return {
    ok: false,
    error:
      "use a Sui address (0x followed by 64 hex characters) or a SuiNS name such as alice.sui.",
  };
}

type Status = { circle: string; circleReasons?: string[] };

function stellarAnswer(to: DestId, option: QuoteOption | undefined, status: Status): ToolResult {
  if (!option)
    return toolError("Circle's delivery fee could not be read just now. Try again shortly.");
  if (!option.ok) return toolError(option.error.detail);
  const figures = option.priced.stellar;
  if (!figures) throw new Error("a Stellar quote without the contract's figures");
  const { amount, fee, deliveryFee: m, received } = figures;
  const name = DEST_NAME(to);
  const note =
    to === "solana"
      ? " If the recipient wallet has no USDC account yet, opening one costs Circle roughly twice as much more and the page shows that fee before signing."
      : "";
  return toolOk(
    `Sending ${formatUsdc(amount)} USDC from Stellar to ${name}: total fee ${formatUsdc(fee)} USDC (Circle's delivery ${formatUsdc(m)}, Xebra ${formatUsdc(fee - m)}). The recipient receives about ${formatUsdc(received)} USDC. Circle status: ${status.circle}.${note} Fees can move before signing; the page shows the final figure.`,
    {
      from: "stellar",
      to,
      sent: formatUsdc(amount),
      fee: formatUsdc(fee),
      circleDeliveryFee: formatUsdc(m),
      xebraFee: formatUsdc(fee - m),
      recipientReceives: formatUsdc(received),
      speed: "standard",
      ...status,
    },
  );
}

function evmAnswer(
  from: EvmChainId,
  to: DestId,
  units: bigint,
  options: QuoteOption[],
  status: Status,
): ToolResult {
  const out: Array<{ speed: string; fee: string; received: string }> = [];
  const lines: string[] = [];
  for (const option of options) {
    if (!option.ok) {
      lines.push(`${option.speed}: ${option.error.detail}`);
      continue;
    }
    // Into Stellar or Sui Circle delivers nothing and charges nothing: Xebra's relayer completes
    // it, so there is no Circle fee plan, only the quote's own totals.
    const plan = option.priced.evm;
    const relayed = to === "stellar" || to === "sui";
    if (!plan && !relayed) throw new Error("an EVM quote without its fee plan");
    const fee = plan ? plan.fee : option.priced.quote.fees.total;
    const received = plan ? plan.received : option.priced.quote.recipientGets;
    out.push({ speed: option.speed, fee: formatUsdc6(fee), received: formatUsdc6(received) });
    lines.push(
      `${option.speed}: fee ${formatUsdc6(fee)} USDC, recipient receives about ${formatUsdc6(received)} USDC`,
    );
  }
  if (lines.length === 0) {
    return toolError("Circle's delivery fee could not be read just now. Try again shortly.");
  }
  return toolOk(
    `Sending ${formatUsdc6(units)} USDC from ${EVM_CHAINS[from].name} to ${DEST_NAME(to)}:\n${lines.join("\n")}\nCircle status: ${status.circle}.${to === "stellar" || to === "sui" ? ` Circle does not deliver into ${DEST_NAME(to)}: Xebra's relayer finishes the transfer, and the recipient can claim it at xebra.exchange/claim if it does not arrive.` : ""} Fees can move before signing; the page shows the final figure.`,
    { from, to, sent: formatUsdc6(units), options: out, ...status },
  );
}

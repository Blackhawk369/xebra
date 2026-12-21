<p align="center">
  <img src="apps/web/public/icon.svg" alt="Xebra" width="96" height="96">
</p>

<h1 align="center">Xebra</h1>

<p align="center">
  <a href="https://xebra.exchange">App</a> ·
  <a href="https://docs.xebra.exchange">Docs</a> ·
  <a href="https://docs.xebra.exchange/docs/api">API</a> ·
  <a href="https://www.npmjs.com/package/@xebra/sdk">SDK</a> ·
  <a href="https://x.com/xebra_exchange">X</a>
</p>

<img src="film/xebra-film.webp" alt="The Xebra film: a user signs once on Stellar, Circle attests the burn, the relay pays the SOL, and USDC lands on Solana." width="100%">

<sub>The 67-second film, looping. [Full quality, 1080p](film/xebra-film.mp4). It shows the first
version, where a relay paid for the mint; Circle's Forwarding Service does that now.</sub>

**Bridge native USDC between Stellar, Sui, Solana, Aptos, Arc and EVM chains** (Ethereum, Base,
Arbitrum, OP Mainnet, Polygon, Avalanche, Monad and more) over Circle's CCTP. One asset, no wrapped
token, no pool, **mainnet only**. Live routes: [xebra.exchange/routes](https://xebra.exchange/routes).

For developers and AI agents: [API](https://api.xebra.exchange/v1/openapi.json),
[`@xebra/sdk`](https://www.npmjs.com/package/@xebra/sdk), an [MCP server](https://xebra.exchange/mcp)
and [`llms.txt`](https://xebra.exchange/llms.txt). They return unsigned transactions; Xebra never
holds a key of yours.

A user connects a Stellar wallet, enters an amount and an address on the destination chain, and signs once. A
Soroban wrapper contract takes the fee and hands the burn to Circle, with Circle's forwarding hook,
in the same transaction. Circle attests the burn and its Forwarding Service mints on the far side,
paying the gas and taking its delivery fee out of ours. If a forward fails, the transfer is still
claimable by anyone — including the user, from `/claim`.

From Arc, the user approves Xebra's EVM fee wrapper and it takes the fee and burns through Circle in
one transaction; a few Arc destinations call Circle directly instead ([below](#routes-around-arc)).

The Stellar wrapper never holds a user's principal. Either the fee is taken and the burn happens in
the same transaction, or the whole transaction reverts and the user keeps every stroop. (The EVM
wrapper does hold it, within one transaction, because Circle's EVM messenger burns from the caller;
see [`SECURITY.md`](./SECURITY.md).)

## How to run

Requires Node.js >= 22 and pnpm 9. Copy and run from the repository root:

```bash
pnpm install && cp .env.production.example .env.production && pnpm --filter "./packages/*" build && pnpm --filter @xebra/web dev
```

Opens at **http://localhost:3000**.

> **Mainnet warning:** `pnpm dev` points the UI at real money on mainnet. Browsing is safe — quotes are read-only and nothing moves until a signature — but a signed transaction spends real USDC.

## Into NEAR Intents

Xebra can carry the USDC leg of a NEAR Intents swap from chains that 1Click does not quote, such as
Stellar and Arc: Circle's CCTP mints native USDC into the deposit address 1Click issues, and NEAR
Intents takes it from there. One signature on the source chain; nothing changes on the NEAR Intents side.

- [`/near-intents`](https://xebra.exchange/near-intents) prices both paths side by side and follows
  each leg to delivery.
- [`@xebra/sdk/intents`](packages/sdk/src/intents/index.ts): `createIntentsRouter` (`isRouteAvailable`,
  `buildDeposit`), `intentsAccountFor`, and `createRebalancer` for market makers.
- [Integration guide](https://docs.xebra.exchange/docs/guides/near-intents) and
  [the numbers behind it](apps/docs/content/docs/concepts/evidence.mdx).

First mainnet runs: Stellar to NEAR on 2026-11-12, 36 seconds
([burn](https://stellar.expert/explorer/public/tx/95efc874f62ed85b928c4886cdc943a0083594881e02c2916026b7bb4ced842b),
[delivery](https://nearblocks.io/txns/Hv1xrVs5PLQvLPBm2CwR3kzbPirW1hK4Xd9KuoVzVAg7)); Arc to NEAR on
2026-11-13, 30 seconds
([burn](https://explorer.arc.io/tx/0x1b5498defbccd39bf8aeafa44bd4b6906e2e3e89f3b3fbc25bb1791794a55d95),
[delivery](https://nearblocks.io/txns/F1kAhHaHeLHKh7QBGJ77zvAfLrKohkRcR9XLrhGN3WQY)).

## Status

*Checked against [`/v1/routes`](https://api.xebra.exchange/v1/routes), `deployments/mainnet.json`, `.env.production.example`, and `.github/workflows/ci.yml` on **2026-12-18**.*

| | |
|---|---|
| Live routes | **706 routes** across **29 source chains** and **28 destination chains** ([`/v1/routes`](https://api.xebra.exchange/v1/routes)) |
| Wrapper contract | **v2 live on Stellar mainnet** — `CCPVTWII2TW6VVSVA4JQ2KFHICGBG4QVAHPIGUPSIW3E4VNPUI4Y2WQR` ([`deployments/mainnet.json`](./deployments/mainnet.json), `cctpWrapperV2`). v1 (`CCNWLGFM…`) is retired |
| Stellar corridors | **8 destinations out of Stellar** (`arbitrum`, `arc`, `base`, `monad`, `optimism`, `polygon`, `solana`, `sui`) and **28 source chains into Stellar** (including `sui`, `solana`, `aptos`, `arc`, and 24 EVM chains). One early v1 burn is unrecoverable forever — see [`writeups/01-the-lost-dollar.md`](./writeups/01-the-lost-dollar.md) |
| Delivery | Circle's Forwarding Service delivers to supported EVM chains and Solana. Because Circle does not forward into Stellar or Sui, Xebra runs relayers to finish transfers into Stellar and Sui; any unforwarded or failed delivery can also be finished at `/claim` |
| Sui corridors | **Live** — **24 destinations from Sui** (including `sui → stellar` and `sui → arc`) and **26 sources into Sui** in `/v1/routes`. Historical mainnet pilot notes remain in [`docs/sui.md`](./docs/sui.md#first-real-transfer-2026-11-06-finished-by-hand) |
| Routes around Arc | **27 destinations from Arc** (`solana`, `stellar`, `sui`, and 24 EVM chains) and **4 sources into Arc** (`aptos`, `solana`, `stellar`, `sui`) are live in `/v1/routes`. EVM chains → Arc are built (`NEXT_PUBLIC_ARC_RECEIVES_FROM`) and currently switched off |
| Arc fee wrapper | **Deployed on Arc mainnet** — `0x11b30470DAE40B2Fc27b7AA90dc58e6B4fE9f4c3` ([`deployments/mainnet.json`](./deployments/mainnet.json), `arcWrapper`, 15 domains configured in `deployments/mainnet.json`). Arc → Ethereum, Linea, Plume, EDGE, Cronos, Plasma and X Layer are listed but not on the wrapper's allowlist and are refused today ([`docs/go-live.md`](./docs/go-live.md#turning-on-the-arc-wrapper)); Injective, Morph and Pharos skip the wrapper as claim-only routes, as do Arc → Stellar and Arc → Sui |
| Frontend | **Live** — [xebra.exchange](https://xebra.exchange/) |
| CI | `biome` lint, `typecheck`, `vitest`, `apps/web` build, docs build + link check + Playwright mobile/axe checks, `cargo test`, and `forge test` on every push |

For the historical October 2026 launch checklist, see [`docs/go-live.md`](./docs/go-live.md).

## How a transfer works

```mermaid
flowchart LR
  subgraph stellar["Stellar"]
    direction TB
    user["User signs once"]
    wrapper["XebraCctpWrapper.bridge()"]
    fees["Fee accrual<br/>reachable only by withdraw_fees"]
    burn["TokenMessengerMinter<br/>deposit_for_burn"]
  end

  subgraph circle["Circle"]
    iris["Iris attestation"]
    forwarder["Forwarding Service"]
  end

  subgraph solana["Solana"]
    direction TB
    receive["receiveMessage"]
    minted["USDC minted to<br/>the named address"]
  end

  claim["/claim, from the user's own wallet"]

  user --> wrapper
  wrapper -- "fee" --> fees
  wrapper -- "net" --> burn
  burn --> iris
  iris --> forwarder
  forwarder -- "pays the gas" --> receive
  receive --> minted
  claim -. "if the forward fails" .-> receive
```

Two properties do the load-bearing work when anything goes wrong:

- **`destination_caller` is zero**, so every message is permissionlessly mintable. If this project
  disappears mid-transfer, the burned USDC is still claimable forever by whoever holds Circle's
  attestation. `/claim` is that path, in the browser, from the user's own wallet.
- **The user is `caller` on the burn**, not the wrapper. USDC moves from the user directly to
  Circle, argument-bound by the user's own signature — a fully compromised admin
  cannot redirect anyone's burn, and `withdraw_fees` structurally cannot reach user money.

Both are explained in [`contracts/stellar-cctp-wrapper/README.md`](./contracts/stellar-cctp-wrapper/README.md).

## Routes around Arc

As of **2026-12-18** ([`/v1/routes`](https://api.xebra.exchange/v1/routes)), Arc sends to **27 destinations** (24 EVM chains, Solana, Stellar, and Sui) and receives from **4 sources** (`aptos`, `solana`, `stellar`, and `sui`).

For the 15 domains configured on the Arc fee wrapper (`contracts/arc-evm/src/XebraCctpWrapper.sol`, deployed on Arc mainnet at `0x11b30470DAE40B2Fc27b7AA90dc58e6B4fE9f4c3`, pinned in `XEBRA_WRAPPERS`, and switched on by `NEXT_PUBLIC_ARC_USE_WRAPPER=1`), the wallet approves the wrapper and calls `bridge`: Xebra's fee, per-destination caps, and 48-hour governance are enforced on chain, and the wrapper burns through Circle with the forwarding hook so Circle mints on the destination. The page applies its own bounds before signing too (`packages/sdk/src/core/fees/evm.ts`), and every constant is pinned in `packages/network-config/src/evm-chains.ts` and re-read from the chains by `pnpm check:evm`. Other source chains, and builds without that flag, call Circle's `TokenMessengerV2` directly.

Ethereum, Linea, Plume, EDGE, Cronos, Plasma and X Layer are listed from Arc in `/v1/routes` but are not on the wrapper's allowlist yet, so a transfer there from Arc is refused today ([`docs/go-live.md`](./docs/go-live.md#turning-on-the-arc-wrapper)). Injective, Morph and Pharos (not forwarded by Circle) skip the wrapper as claim-only routes, while Arc → Stellar and Arc → Sui skip the wrapper and are finished by Xebra's relayers or at `/claim`.

Two build-time lists control the EVM directions around Arc: `NEXT_PUBLIC_ARC_SENDS_TO` (chain names, `solana`, or `all`) and `NEXT_PUBLIC_ARC_RECEIVES_FROM` (EVM chains that may send into Arc). EVM chains → Arc are built behind `NEXT_PUBLIC_ARC_RECEIVES_FROM` and currently switched off in `/v1/routes`.

## Stellar to the EVM chains

The same twenty-one chains can be reached from Stellar through wrapper v2, which needs no code change
for them: each chain's CCTP domain is proposed in `/admin`, and committed 48 hours later. The
wrapper holds one pending domain at a time, so they are added one by one. The page reads the
wrapper's committed domains and offers a chain only when it is committed *and* named in
`NEXT_PUBLIC_STELLAR_SENDS_TO` (chain names, or `all`), so a chain appears by itself when its commit
lands. Today it has Solana and Arc; Base is proposed (committable 2026-10-17) and Monad is next.
`pnpm check:evm` reads back, for each chain, that
Circle's contracts know Stellar both ways and that Iris prices forwarding under the cap.

## For search engines and assistants

Every page explains itself in plain HTML, with a Markdown copy at `<page>.md`, an index at
[`/llms.txt`](https://xebra.exchange/llms.txt) and everything in one file at
[`/llms-full.txt`](https://xebra.exchange/llms-full.txt). How it is built and kept true:
[`docs/deploying.md`](./docs/deploying.md#search-engines-and-assistants).

## Repo layout

The corridor — everything on the deployment path:

```
apps/web/                    Next.js frontend (Vercel) and its server routes
  app/                         / bridge · /claim · /admin · /recover
  app/api/                     Circle pre-flight, delivery status, attestation, re-attestation, Solana RPC, recipient, Arc wrapper settings
  convex/                      the shared Iris rate counter (irisBudget)
contracts/stellar-cctp-wrapper-v2/  XebraCctpWrapper v2, live: Circle mints on the destination (84 tests)
contracts/stellar-cctp-wrapper/  v1, retired — fee-taking front door to CCTP V2 (41 tests)
contracts/arc-evm/           XebraCctpWrapper.sol, the Arc fee wrapper, on Arc mainnet (44 Foundry tests);
                               also XebraEscrow.sol, which is not on the deployment path
packages/
  cctp-solana/                 receiveMessage instruction, for /claim
  cctp-evm/                    EVM calldata: receiveMessage for /claim; approve, depositForBurnWithHook and the wrapper's bridge for the Arc routes
  network-config/              pinned mainnet constants + a validator that refuses an incoherent mix; the EVM chain table
  cctp-client/                 Iris client, rate budget, Circle pre-flight, delivery state
  observability/               OTel traces/metrics, wired in through apps/web's instrumentation.ts
scripts/
  deploy-cctp-wrapper-v2.sh    gated v2 deploy (interface check, tests, release build, typed confirm)
  deploy-arc-wrapper.sh        gated Arc wrapper deploy (chain, Circle's messenger, tests, balance, typed confirm)
  arc-wrapper-admin.sh         the Arc wrapper's state, and its governance calls behind a typed yes
  test-arc-wrapper-testnet.sh  one real transfer out of Arc testnet through the wrapper, checked at the recipient
  smoke-prod.sh                read-only check of a deployed app
  check-cctp-interface.sh      our trait vs. the live mainnet Circle contract
  check-arc-cctp.sh            every Arc corridor constant vs. the live chains (read-only)
  check-evm-cctp.sh            every constant the Arc <-> EVM routes rest on vs. the live chains (read-only)
  check-stellar-evm-cctp.sh    what Stellar -> each EVM chain rests on, before its domain is committed (read-only)
  preflight-bridge.mjs         v1-era checks before a Stellar -> Solana burn (still reads the old relayer key)
  recover-stranded-mint.mjs    operator recovery for a v1 burn that named a wallet, not a token account
  cctp-mint-solana.mjs         manual mint, used for the first live transfer
```

Not on the deployment path — the Arc↔Stellar intent/escrow corridor and the self-hosted container
stack. They stay in the repo, and build and test in CI, for anyone who wants to run the container
version; nothing Vercel or Convex serves depends on them being up:

```
apps/            api · solver · arbiter-service · projector · indexer-{arc,stellar,solana}
packages/        intent-schema · router-core · chain-adapters · arbiter-signer · db · event-bus
contracts/       arc-evm (XebraEscrow.sol, 17 tests) · stellar-soroban (14 tests)
infra/terraform  ECS Fargate, RDS, ElastiCache, Redpanda, KMS
docker-compose.yml  anvil, Stellar quickstart, solana-test-validator, Postgres, Redis, Redpanda
```

Nothing in `apps/web` reaches the container stack: the `/intent/[hash]` status page and its tRPC
client were removed because they called an `apps/api` that production never ran. `lib/open-intent.ts` and `lib/build-open-intent-params.ts` are escrow-rail leftovers no page
imports since the bridge screen was rebuilt around amount and destination alone.

## Getting started

For the fastest start, run the one-command setup in [How to run](#how-to-run) (opens at `http://localhost:3000`):

```bash
pnpm install && cp .env.production.example .env.production && pnpm --filter "./packages/*" build && pnpm --filter @xebra/web dev
```

`.env.production.example` holds public mainnet constants only (never secrets). `pnpm dev` points the UI at real money: browsing is safe — quotes are Soroban simulations and nothing moves until a signature — but a signed transaction spends real USDC.

Without Convex the app still runs, and counts its calls to Circle's Iris API per instance. To use
the shared counter, give it a Convex deployment of your own. Convex bundles `@xebra/cctp-client`
from its `dist/`, so build it first:

```bash
pnpm --filter @xebra/cctp-client build
cd apps/web && npx convex dev
```

### Commands

| | |
|---|---|
| `pnpm lint` / `pnpm lint:fix` | Biome over the whole repo |
| `pnpm typecheck` | every workspace package |
| `pnpm test` | vitest, plus the Rust and Foundry suites |
| `pnpm test:contracts` | `cargo test` and `forge test` only |
| `pnpm check:env` | no secrets in env files, correct tracking, coherent config, client-bundle hygiene |
| `pnpm check:cctp` | our CCTP trait against the live mainnet Circle contract |
| `pnpm check:arc` / `pnpm check:evm` | the Arc, Arc <-> EVM and Stellar -> EVM route constants against the live chains |
| `pnpm build` | `apps/web` writes to `.next-build`, so a build cannot wipe what `next dev` is serving |

`contracts/*/lib/` is git-ignored and holds no submodules, so Foundry dependencies are installed
per checkout — CI pins them itself. `convex/_generated/` is committed, which is what lets the repo
typecheck before anyone has run `npx convex dev`.

## Deployment

Two services, both with free tiers: **Vercel** serves the UI and its server routes, **Convex**
holds one counter that keeps our calls to Circle's Iris API under its rate limit. No AWS, no
Docker, no Redis, no Kafka, no Postgres.

There is no relay and no hot wallet. Before anyone signs, the page asks `/api/circle-health` and
will not start a transfer while Circle's fee quote or attestation keys look unhealthy; after the
burn, the receipt reads Circle's forward state from `/api/delivery` and sends the owner to `/claim`
if it failed.
`scripts/smoke-prod.sh` checks a deployed app, read-only. Mechanics, environment variables and
costs are in [`docs/deploying.md`](./docs/deploying.md).

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | task-graph caching across small TS packages and non-JS contract packages |
| Contract | Rust + `soroban-sdk` | native `require_auth`, no bespoke signature scheme |
| Frontend | Next.js App Router on Vercel | server routes host what the browser must not do itself |
| Wallet | one modal: Stellar Wallets Kit (Freighter), EIP-6963 for EVM, Wallet Standard for Solana | no wagmi; the EVM routes talk to the wallet's EIP-1193 provider directly |
| Rate counter | Convex | one counter shared by every serverless instance |
| Config | `@xebra/network-config` | one pinned mainnet preset, cross-validated; every address read from the live chain |
| Lint/format | Biome | single fast binary, replaces ESLint + Prettier |
| Tests | vitest · `cargo test` · `forge test` | one CI job per toolchain |

## Docs

| | |
|---|---|
| [`docs/go-live.md`](./docs/go-live.md) | What had to happen before launch, split by who can do it, and what is still open |
| [`docs/deploying.md`](./docs/deploying.md) | Vercel + Convex mechanics, environment variables, costs |
| [`docs/environments.md`](./docs/environments.md) | Mainnet-only config, what is enforced, secrets handling |
| [`docs/forwarding-wrapper.md`](./docs/forwarding-wrapper.md) | The v2 wrapper: Circle mints on the destination, so nobody holds destination gas. Live on mainnet |
| [`docs/admin-panel.md`](./docs/admin-panel.md) | `/admin`: reading and changing the v2 wrapper from a browser wallet |
| [`docs/roadmap.md`](./docs/roadmap.md) | What comes after the USDC corridor: compliance-preserving RWA bridging |
| [`docs/GOVERNANCE.md`](./docs/GOVERNANCE.md) | Admin/pauser roles, the 48h timelock, why pausing skips it |
| [`SECURITY.md`](./SECURITY.md) | Scope, what's worth reporting, how to report it privately |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Setup, checks to run before a PR, what's on the deployment path |
| [`contracts/stellar-cctp-wrapper/README.md`](./contracts/stellar-cctp-wrapper/README.md) | Fee model, decimals, the no-custody invariant, residual risks |
| [`docs/architecture.md`](./docs/architecture.md) | The original two-rail v2 design. Written before the build; the Postgres/Kafka/ECS stack it describes is the self-host path, not what deploys |
| [`xebra-spec_051150 (1).md`](<./xebra-spec_051150 (1).md>) | Corridor 1 (Arc → Stellar), spec frozen |

## Reach us

| For | Where |
|---|---|
| News and quick questions | [@xebra_exchange on X](https://x.com/xebra_exchange) |
| Partnerships, integrations, press | [partners@xebra.exchange](mailto:partners@xebra.exchange) |
| Bugs and feature requests | [GitHub issues](https://github.com/xebra-org/xebra/issues) |
| Anything that could put funds at risk | Privately, as [`SECURITY.md`](./SECURITY.md) describes |

## License

[Apache 2.0](./LICENSE).

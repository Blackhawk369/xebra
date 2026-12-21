# AGENTS.md

Instructions for coding agents and contributors working in this repository.

## Start the app

Requires Node.js >= 22 and pnpm 9 (`corepack enable`).

```bash
pnpm install && cp .env.production.example .env.production && pnpm --filter @xebra/web dev
```

The web app starts on `http://localhost:3000`.

> **Mainnet warning:** the app points at mainnet: never sign with money you are not willing to move. Browsing and quoting are read-only, but any signed transaction moves real USDC.

## Where things live

- `apps/web` (`@xebra/web`) — Next.js App Router frontend, `/api/*` server routes, and `convex/` Iris rate counter. See `apps/web/AGENTS.md`.
- `apps/docs` (`docs`) — Fumadocs documentation site (port `3200`). See `apps/docs/AGENTS.md`.
- `packages/sdk` (`@xebra/sdk`) — Public TypeScript SDK (`core`, `build`, `intents`, OpenAPI).
- `packages/network-config`, `packages/cctp-client`, `packages/cctp-evm`, `packages/cctp-solana` — Pinned mainnet chain constants and CCTP helpers used by `@xebra/web` and `@xebra/sdk`.
- `contracts/stellar-cctp-wrapper-v2`, `contracts/arc-evm`, `contracts/sui-wrapper`, `contracts/stellar-batch-router` — On-chain contracts (v1 `contracts/stellar-cctp-wrapper` is retired).
- `apps/api`, `apps/solver`, `apps/arbiter-service`, `apps/projector`, `apps/indexer-*`, `packages/intent-schema`, `packages/router-core`, `packages/chain-adapters`, `packages/arbiter-signer`, `packages/db`, `packages/event-bus`, `packages/observability`, `contracts/stellar-soroban` — Self-hosted container/intent stack (not on the Vercel/Convex deployment path).

## Checks to run before opening a PR

Run these four checks from the repository root:

```bash
pnpm lint        # Biome lint and format check
pnpm typecheck   # TypeScript typecheck across workspace packages
pnpm test        # Vitest, cargo test, and forge test
pnpm check:env   # Env file hygiene and mainnet config validation
```

## Pull requests

- Open all PRs against the **`dev`** branch (PRs to `dev`, not `main`).
- Keep changes focused on one issue and link it in the PR description.
- Never commit secrets, API keys, private keys, or internal notes. `.env.production.example` holds public mainnet constants only.
- Call out any changes touching fee math, CCTP message construction, pinned chain constants, or live contracts explicitly in the PR description.

# AGENTS.md — `apps/docs`

Documentation site for Xebra, built with Next.js and Fumadocs. See the root `AGENTS.md` for monorepo rules and PR guidelines (PRs target `dev`).

## Run locally

From the repository root:

```bash
pnpm --filter docs dev
```

Serves the docs site at `http://localhost:3200` (configured via `next dev -p 3200`).

## Build and checks

Both the link checker and the Playwright suite run against the production build, so build `apps/docs` first:

```bash
pnpm --filter docs build
pnpm --filter docs check:links
pnpm --filter docs test:e2e
```

- `pnpm --filter docs check:links` runs `scripts/check-links.mjs` against `.next/server/app` and fails if any built page links to a missing internal route or anchor.
- `pnpm --filter docs test:e2e` runs the Playwright mobile-width (`375x812`) and `@axe-core/playwright` accessibility checks in `apps/docs/e2e` against `next start` (default port `3210`, override with `DOCS_E2E_PORT`).
- `pnpm --filter docs typecheck` runs `next typegen && tsc --noEmit`.
- `pnpm --filter docs test` runs Vitest unit tests.

## Notes

- Content pages live in `apps/docs/content/docs/`.
- Do not include secrets, API keys, or private internal notes in documentation files.

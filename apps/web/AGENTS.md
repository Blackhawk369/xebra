<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

## Web app (`@xebra/web`)

See the root `AGENTS.md` for repository layout, PR target (`dev`), and root checks.

- Start locally: `pnpm --filter @xebra/web dev` (requires `.env.production` copied from `.env.production.example`; serves on `http://localhost:3000`).
- Mainnet warning: the app points at mainnet — never sign with money you are not willing to move.
- Package checks: `pnpm --filter @xebra/web typecheck` and `pnpm --filter @xebra/web test`.
- Build: `pnpm --filter @xebra/web build` writes to `.next-build` so it does not collide with `next dev`.

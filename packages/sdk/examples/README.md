# @xebra/sdk examples

Runnable, read-only examples. None of them builds, signs or sends a transfer.

| File        | What it does                                                   |
| ----------- | -------------------------------------------------------------- |
| `routes.ts` | Prints every source and destination Xebra sends on right now.  |
| `quote.ts`  | Prices a transfer: `from`, `to` and `amount`.                  |
| `track.ts`  | Shows where a transfer is from its burn transaction.           |

Run one from `packages/sdk` after `pnpm build`:

```sh
npx tsx examples/routes.ts
npx tsx examples/quote.ts stellar base 25
npx tsx examples/track.ts base 0x... --wait
```

They are typechecked against the package source in CI (`pnpm typecheck`).

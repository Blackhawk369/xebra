# xebra-arrival (Soroban)

USDC burned on another chain arrives on Stellar **and does something**: in the same transaction that
mints it, it is deposited into a vault for the person it was sent to. **The deposit happens or nothing
does:** if it fails, the whole transaction is cancelled and the burn waits to be submitted again.
**Testnet only. Not deployed on mainnet, not audited.**

## How it works

1. The sender burns USDC with Circle CCTP V2 and names this contract as **both** `mintRecipient` and
   `destinationCaller`, with a hook saying who it is for and what to do with it.
2. Anyone calls `arrive(message, attestation)` on Stellar. Nobody else can mint the message.
3. The contract calls Circle's `MessageTransmitter` itself, pays the fee named in the hook, and has
   the adapter named in the hook deposit the rest. A hook asking for no deposit gets plain USDC.
4. A deposit leaves vault shares in the beneficiary's account.

An arrival leaves nothing in the contract. It has no upgrade, no pause and no list of allowed users.

## A failed deposit cancels the transfer

There is no `try` around the deposit. If the adapter or vault fails, gives fewer than `min_shares`,
takes less than the whole amount or gives some back, or answers with no share count, the transaction
rolls back, the mint included, and the CCTP message stays unused. Then either:

- submit `arrive` again later, or
- **the beneficiary** signs `arrive_plain` and takes plain USDC.

**One cause does not clear with time.** `min_shares` is fixed when the burn is signed, and a yield
vault's share price rises, so a transfer submitted late can ask for more shares than the vault will
ever give again. Whoever builds the burn must set `min_shares` with a margin below today's quote.

Nobody else can choose plain USDC. **A contract beneficiary that cannot sign has no plain exit: if its
deposit keeps failing, the transfer is stuck.** So is the transfer of an account holder who has lost
their key.

Plain USDC is delivered without a signature only where the signed message or the fixed configuration
says so: no deposit in the hook, an amount over `max_action`, deposits switched off, or an `M`
beneficiary. The submitter decides none of these, and cannot skip the fee.

An earlier version caught the failure and delivered plain USDC instead. `try_invoke` also catches the
host's call-depth limit, so a stranger calling through a chain of contracts could force that. Shown on
testnet against the old contract (`eb73c0cd3c45c27499d276b76ef07868005e5e0ea1d5f592081e08790c9118e5`);
the same attack against this one is in the proof table.

## Interface

```rust
__constructor(env, fee_recipient: Address, usdc: Address,
              message_transmitter: Address, token_messenger_minter: Address, max_action: i128)

arrive(env, message: Bytes, attestation: Bytes) -> Result<Receipt, Error>
arrive_plain(env, message: Bytes, attestation: Bytes) -> Result<Receipt, Error>  // beneficiary signs
config(env) -> Config
```

`Receipt { outcome: Symbol, amount: i128, fee: i128, shares: i128 }`, amounts in Stellar's 7 decimals.

| `outcome` | Meaning |
|---|---|
| `deposited` | The vault took the USDC and the beneficiary holds the shares. |
| `delivered` | No deposit was asked for. Plain USDC. |
| `fallback` | A deposit was asked for; plain USDC was delivered because the beneficiary signed `arrive_plain`, or the cap, the switch or an `M` address rules a deposit out. |

Event `Arrived`: topics `("arrived", beneficiary: Address, nonce: BytesN<32>)`, data
`{ adapter: Option<Address>, amount: i128, fee: i128, outcome: Symbol, shares: i128, source_domain: u32 }`.
`amount` is what was minted, before the fee.

Errors: `BadMessage` 1, `WrongVersion` 2, `WrongRecipient` 3, `WrongMintRecipient` 4,
`WrongDestinationCaller` 5, `WrongDestinationDomain` 6, `BadHook` 7, `BadBeneficiary` 8,
`CannotReceive` 9, `BadConfig` 10, `NothingMinted` 11 (the message added no USDC; it stays unused),
`DepositFailed` 12 (the adapter did not take the amount or report enough shares).

**A failing adapter or vault usually surfaces its own error code, not `DepositFailed`**, and the number
can collide with the list above: the DeFindex adapter's `MinShares` is `#1`. Read which contract raised
it from the diagnostic events, or treat any failed `arrive` carrying a deposit hook as a failed
deposit.

`max_action` is fixed at deploy: a larger arrival is delivered as plain USDC (never refused). `0`
turns the deposit off. The fee must be at most a tenth of the minted amount, otherwise none is taken.

Adapter interface (`adapter/` is the DeFindex one):

```rust
deposit(env, from: Address, beneficiary: Address, amount: i128, min_shares: i128) -> i128
```

The arrival contract authorises one transfer for it, of exactly this arrival's amount. **The adapter
is named by whoever signs the burn, and there is no allowlist**: a hostile adapter named in your own
hook can keep your own transfer. An app building the burn must fix the adapter address and show it.
It cannot reach anyone else's money.

## Hook

Circle delivers these bytes untouched (`depositForBurnWithHook`). `scripts/arrival/hook.mjs` builds
them (`buildArrivalHook`), and builds the whole burn (`buildArrivalBurn`). Use the latter: it always
sets `destinationCaller`, and refuses the arrival and USDC contracts as beneficiary, which the
contract could never pay.

| Bytes | Field |
|---|---|
| 0..24 | zero |
| 24..28 | hook version, `0` |
| 28..32 | `L`, length of the address: 56 (`G`, `C`) or 69 (`M`) |
| 32..32+L | beneficiary strkey, as text |
| +0..4 | action: `0` deliver, `1` deposit |
| +4..36 | adapter contract id |
| +36..52 | `min_shares`, i128 |
| +52..68 | fee, i128, 7 decimals |

An action block this contract cannot read (another version, another length, unknown code, a negative
number) means plain delivery with no fee. It never strands the money.

## No admin, and burns made by hand

No address has any power over the contract. There is no function to move what it holds.

A burn that names this contract as `mintRecipient` but leaves `destinationCaller` zero can be
completed by anyone, directly at the `MessageTransmitter`. That mints into this contract without
running `arrive`, and **the USDC is stuck for good**. The same goes for anything sent here by
mistake. The only guard is the burn builder: `buildArrivalBurn` always names the arrival contract as
`destinationCaller`. A burn built any other way has no such protection.

## Submitting `arrive`

Stock simulate, assemble and send works, with no resource padding. (The earlier version needed extra
write bytes because of the rolled-back `try`.) Two writes are still in a `try`: the fee
transfer, where a failure drops the fee (checked too), and the final USDC delivery, where a failure
reverts everything. A submitter who under-declares footprint or CPU, or calls through a
chain of contracts, gets a failed transaction, never a different outcome.

A failing deposit fails at simulation, so a submitter sends nothing and pays nothing.

## Proof on testnet (21 December 2026)

Every row is a real CCTP burn on **Arc testnet** (domain 26) completed on Stellar testnet. Stellar
hashes open at `https://stellar.expert/explorer/testnet/tx/<hash>`.

| | Address |
|---|---|
| Arrival contract | `CDYMC2SRSPGUFITWC2GSQUG7YXYJDKX2NPCXRZPWUV7VJHTLUATKJMPS` |
| DeFindex adapter | `CCGIXSJ73CAYYSQLOROVU3G4EPERCMACIDFD5XPLSIOD7QYG4H674QNE` |
| DeFindex vault (their testnet factory, Circle's USDC, no strategy) | `CAHHGFL6LRPT3D5NKY4NOZNSPQWZERTMYR4IYHMSHRTFGATXMKTRTE6J` |
| Mock vault (`mock-vault/`, used by the tests) | `CAO7M4EOUEYC5YIEQLA5MZW7DPYEP2RU5AZGCOLUPPYPIMC6YT7BCNAU` |
| Adapter for the mock vault | `CDITZZHLO5GPNBHR3ZFFJSYMLYGIXQH4QOXT3X34ERPARVQRC77P53RE` |

The arrival contract was built from commit `b9e10a0`. Wasm sha256: arrival
`e4d2a807f50cc36627a3f3beef80c69e3ac868a78b128d5c5fafd7cb9af831bf`, adapter
`2837b7eb0f639ac5fa3619d876cb9b44cf0dff991db7cf183935994e9ed4084c`.

| What it shows | Arc burn | Stellar transaction |
|---|---|---|
| Stranger calls `MessageTransmitter.receive_message`: refused, #6906 | `0x34d03cc7e591d05e0bb5eb47c8d94ec268fb60d1498cb8c9fc5e43323894ffe8` | `bf5b179856fb50fe9de065b0a8d131ce8a00fb7d9d4729444777e9773d0b3a3a` |
| Stranger calls Circle's forwarder: refused, #7301 | same | `3784ccd1221bcdff332791f3ca722d5aa600009dca52985a7dd9965c70f810ba` |
| Deposit into the **DeFindex** vault, sent by a stranger | same | `9a4c41b04e0dc889b6d2004c6c25307fbac7058f30280d438f9459c536763556` |
| Replay: refused, #6908 | same | `3fa4bf13df5360f8bd66034eb132248c654e312cf6a9639fb5fbfed58e17245e` |
| Impossible `min_shares`: whole transfer cancelled | `0x8ef125d33b9f9c993bee445071937fda9af6f4f82902d70af7a8cf08b075a250` | `b135bbc36d76ddb70ec271b789578d23ed39dc46ad771db50ace5199d603a7b2` |
| A stranger tries `arrive_plain` on it: refused | same | `ad3324bff72da47945ba0a9fd2934c12b00694c86f6cd95f7dcd3671e3609c44` |
| The beneficiary takes plain USDC | same | `475be638e88b3fda168a7ea8e265b9180f67da59b6c0acafb2896a3de5d5f419` |
| No USDC trustline: refused, nothing minted (trustline removed after simulation to get this on chain) | `0x6428acf195488b4c571965563146e6b79f4b40c7447676618bd6f41b72aef9f4` | `2616712b94eda3202d2d2c0d02b57bfdaf5041a104c43c554aa8fae9a3b12de9` |
| Same message after adding it, with the stock `stellar` CLI: delivered | same | `db28e25d96cc39453b9528e1660d4563b469d21a9e5f72a3a907fe3d4454eea3` |
| No deposit asked for: plain USDC | `0x0fbef3ca238a760ceca560671fde2b76cf558d93fd5aacd43586930324dc2b0c` | `b3fbdedd1006b319c639260b837e13c3fbe34633db68664c46f852bc8220154b` |
| A 5 USDC fee signed on a 1 USDC burn: fee not taken | `0x173a38c78fa9f7991be9e884d35c6d5dd2d1c3ca59655d37ddfb91e2aec2344d` | `b75c03fb7f72cadefdbdb8eb29232343d86d6e6748dab7f1f496571d94ea61b3` |
| Unreadable action bytes (one byte too long): plain USDC, no fee | `0x2d0c0ef6c407e1ec8cb12e797ab68ed9f23e44e393d5847d6c7a0bac17f73a8c` | `c6d75a171e76b4ca4ae48dcff650bfbdb71463ba037e9c0784b23271f993d305` |
| Vault left out of the footprint: whole transaction fails | `0xdee276e370eeb74b6ee2ae5d5d9ff3550eb7b607654e6d1f0c48a3776285ee0c` | `77be3d4949ae089d42500d266dd2730e1505f9156ce988394edeb381fa425dde` |
| CPU budget capped: whole transaction fails | same | `2b620dcb9cf89c2b74dce2199bb8d3d09a7fc8077d3f94c8ed4c9a6bfc82097f` |
| Then submitted honestly: deposited | same | `c0dc411e7c70e24d650db864246560d3a541289cf02216e912ee6876dcc116fa` |
| **Depth attack:** 100 forwarding contracts, deep vault: whole transaction fails | `0xafd8daf3fa9893c05598ea3ac73a7fea8e2595dad2fa64bb4923122aed4b8f3b` | `c027fe6354e0016943a3f2ae53a7dc5171e97311f754a5a2923513f4dbca1cf5` |
| Same message through 90 of them: deposited, fee paid | same | `1d2ad1bab14d569d1ad4f2ea64e43d809b71e0da07c19913d67b4d0ed45b0598` |
| A second instance whose fee recipient cannot receive: fee dropped, deposited, stock submit | `0xfef8dbf5169c2d90ed1a4f99f182120f393a460ed1b47962f4bd998952487f34` | `0368725425aac86127cbcce0327966dd27ff7e3ef562d62d26f9cc404c142836` |

The deep vault is a test contract that moves the USDC through two more contracts, as a vault with a
strategy over a pool does (`src/test.rs` has the same one). The second instance in the last row is
`CBGUYATAFXLHZPCBPRMNFTZRPM3C6MPDZHX676YWEUW2UWQFMYETKND6`.

**Shown by tests only, not on chain:** an amount over `max_action` or with deposits switched off, a
muxed (`M`) beneficiary, a burn completed without `arrive`, a message that mints nothing, a contract
beneficiary that cannot sign, and the hostile adapters.

The arrival contract's USDC and share balances were read back as zero after the runs.

## Run it again

Needs `pnpm install`, the `stellar` CLI and these testnet identities (`stellar keys generate <name>
--network testnet --fund`): `arrival-testnet-deployer`, `arrival-testnet-saver`,
`arrival-testnet-stranger`. The saver needs a USDC trustline. No faucet is needed.

```sh
node scripts/arrival/testnet.mjs fund 20                       # once: USDC on Arc testnet
node scripts/arrival/testnet.mjs burn $(stellar keys address arrival-testnet-saver) 5 --deposit
node scripts/arrival/testnet.mjs try-take <arc tx>             # a stranger is refused (simulated)
node scripts/arrival/testnet.mjs arrive <arc tx>               # anyone can complete it
node scripts/arrival/testnet.mjs arrive <arc tx>               # replay: refused
```

## Build and test

```sh
cargo test --manifest-path contracts/stellar-arrival/Cargo.toml --workspace
cargo build --manifest-path contracts/stellar-arrival/Cargo.toml --workspace --release --target wasm32v1-none
node --test scripts/arrival/hook.test.mjs
```

Covered: each failure case, hostile adapters (panics, pulls then panics, takes too much or too
little, gives back, reports no shares, answers nonsense, re-enters, burns the budget), a sweep of the
depth attack over 0 to 109 forwarding contracts, and property tests for "the hook parser never panics"
and "an arrival completes in full or uses up nothing".

## Not proven, and before mainnet

- No mainnet deploy, no audit, no web app, SDK or relayer support. An app needs a way for the
  beneficiary to sign `arrive_plain`.
- The DeFindex vault above has no strategy, so it earns nothing. A vault with a live strategy, its
  cost and its failure modes have not been tried. A deposit too expensive to fit in one transaction
  makes `arrive` fail; the beneficiary then uses `arrive_plain`. A vault that catches its own errors
  internally could still be steered by call depth; this contract cannot see that.
- Only Arc testnet was used as the source, with Standard finality.
- TTL is never extended by a user call. Whoever deploys must extend the instance and code of the
  arrival contract, adapter and vault (`stellar contract extend`).
- Measured testnet cost: upload arrival 18.9 XLM, upload adapter 8.4 XLM, deploys and vault creation
  under 0.4 XLM in total. A deposit cost from 0.015 to 1.06 XLM, the high end being the first into a
  new vault or account.
- To deploy: choose a `fee_recipient` that already has a USDC trustline, and `max_action`;
  take the USDC, `MessageTransmitter` and `TokenMessengerMinter` ids from Circle's page and check
  them on chain.

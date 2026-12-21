# xebra-arrival (Soroban)

USDC burned on another chain arrives on Stellar **and does something**: in the same transaction that
mints it, it is deposited into a vault for the person it was sent to. If that cannot happen, they get
plain USDC instead. **Testnet only. Not deployed on mainnet, not audited.** It has an
[open hole](#open-a-stranger-can-force-the-fallback).

## How it works

1. The sender burns USDC with Circle CCTP V2 and names this contract as **both** `mintRecipient` and
   `destinationCaller`, with a hook saying who it is for and what to do with it.
2. Anyone calls `arrive(message, attestation)` on Stellar. Nobody else can mint the message.
3. The contract calls Circle's `MessageTransmitter` itself, pays the fee named in the hook, and tries
   the deposit through the adapter named in the hook, inside `try_invoke`.
4. A deposit leaves vault shares in the beneficiary's account. Anything that goes wrong leaves them
   plain USDC.

An arrival leaves nothing in the contract. It has no upgrade, no pause and no list of allowed users.
After the mint, the only reason it reverts is that the beneficiary cannot receive USDC, and then
nothing is minted, so the same message can be submitted again.

## Open: a stranger can force the fallback

**Not fixed.** `try_invoke` catches the host's call-depth limit (`Context`, `ExceededLimit`). Anyone
who calls `arrive` through a chain of forwarding contracts can use up the depth so that the deposit
fails inside the `try` while the mint still works. The beneficiary gets plain USDC, the message is
used up, and `min_shares` does not protect them. No money is lost or taken; the deposit they signed
for does not happen.

It needs a deposit path deeper than the mint path (5 frames), such as a vault that goes on to a
strategy and a pool. Proven on testnet, with a test vault built that deep:
`eb73c0cd3c45c27499d276b76ef07868005e5e0ea1d5f592081e08790c9118e5` (outcome `fallback`). The fix is
a design choice that is still to be made: deposit or revert, with plain delivery only when the
beneficiary signs for it, is one option.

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
| `fallback` | A deposit was asked for and did not happen. Plain USDC. |

Event `Arrived`: topics `("arrived", beneficiary: Address, nonce: BytesN<32>)`, data
`{ adapter: Option<Address>, amount: i128, fee: i128, outcome: Symbol, shares: i128, source_domain: u32 }`.
`amount` is what was minted, before the fee.

Errors: `BadMessage` 1, `WrongVersion` 2, `WrongRecipient` 3, `WrongMintRecipient` 4,
`WrongDestinationCaller` 5, `WrongDestinationDomain` 6, `BadHook` 7, `BadBeneficiary` 8,
`CannotReceive` 9, `BadConfig` 10, `NothingMinted` 11 (the message added no USDC; it stays unused).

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

## Submitting `arrive`: add write bytes

**Stock simulate-then-send fails every fallback.** When the adapter fails inside `try_invoke`,
simulation leaves the adapter's and vault's entries out of the write-byte count, but the network
charges for them and rejects the transaction (`scecExceededLimit`, "operation byte-write resources
exceeds amount specified"). Measured: 1,108 bytes declared; the error reports 1,116, which is where
the host stopped counting, so at least that was needed. The same message sent again with enough
budget wrote 1,924. So **every submitter** of this contract (relayer, web app, script) must add the
current size of each read-write footprint entry to the simulated write bytes and raise the resource
fee to match. See `withHeadroom` in `scripts/arrival/testnet.mjs`. A change of design might remove
the need; none has been tried.

Nothing is lost when a submitter gets this wrong: the message stays unused. A beneficiary with only
stock tools can call `arrive_plain`, which never touches the adapter (proven below with the plain
`stellar` CLI).

Under-declaring footprint or CPU does not turn a deposit into a fallback: the whole transaction
fails. Call depth does, see [above](#open-a-stranger-can-force-the-fallback).

## Proof on testnet (21 December 2026)

Every row is a real CCTP burn on **Arc testnet** (domain 26) completed on Stellar testnet. Stellar
hashes open at `https://stellar.expert/explorer/testnet/tx/<hash>`.

| | Address |
|---|---|
| Arrival contract | `CDFOFE36XO4MM6KFTPO45M5TFLYG7ISPZ5TG5XOFI4WQGYOYAMKBLHV3` |
| DeFindex adapter | `CCGIXSJ73CAYYSQLOROVU3G4EPERCMACIDFD5XPLSIOD7QYG4H674QNE` |
| DeFindex vault (their testnet factory, Circle's USDC, no strategy) | `CAHHGFL6LRPT3D5NKY4NOZNSPQWZERTMYR4IYHMSHRTFGATXMKTRTE6J` |
| Mock vault (`mock-vault/`) | `CAO7M4EOUEYC5YIEQLA5MZW7DPYEP2RU5AZGCOLUPPYPIMC6YT7BCNAU` |
| Adapter for the mock vault | `CDITZZHLO5GPNBHR3ZFFJSYMLYGIXQH4QOXT3X34ERPARVQRC77P53RE` |

**The deployed arrival contract is older than this directory.** It was built from commit `648e3ab`;
since then `rescue` and the `admin` constructor argument were removed, and `NothingMinted` was added.
The deployed one therefore **still has `rescue` and an admin**. It has not been redeployed,
because the design question above will change the contract again. The adapter and mock vault are
unchanged. Wasm sha256 of what is deployed: arrival
`7630a16e7670b8199c781d0546f1f770418c7159e2ec0111aebe7e837fa71ee9`, adapter
`2837b7eb0f639ac5fa3619d876cb9b44cf0dff991db7cf183935994e9ed4084c`.

| What it shows | Arc burn | Stellar transaction |
|---|---|---|
| 10 USDC deposited into the **DeFindex** vault, 99889000 shares to the saver | `0xeccbd5fb93798b83a779d4351a55cc33e87ff05b791dd9248a18123fa344de19` | `7a94299bc0d014c4f723a5afce8af58b745eeaa127451e5def33ddaabc58eb77` |
| DeFindex vault, impossible `min_shares`: plain USDC | `0xaa0d6ea6d215f88f3974f1055670aaa3e605d098d9c760bb82a17aa884f501a2` | `e1953d2f27f82c9bd14b69019dd3413b6d608c0becc70f3a19005ad389b41084` |
| 10 USDC deposited (mock vault), sent by a stranger | `0x851402e8bcbb5d5f4f60a16980e67c27eae06eb05188c55df8a12d03fee62cfb` | `9086b3141e3a024a635379ea0b947a3bfb4dd896fdef3522cfc733041f22473d` |
| Mock vault, impossible `min_shares`: plain USDC | `0x15a5c0363ed546d4b07456cb3b80f6e62a6834c836eaa5ea7e8aa8bd771f1efe` | `8a04afb8b8ec5f2bb0c150d173ba56e940b616d625706822524a4eb4f1a6fe1d` |
| No USDC trustline: refused, nothing minted (the trustline was removed after simulation to get this on chain) | `0xda0cd658884a8fcba92ced133d5fb3aa0f7cab2120b42b5a2b4b0a108f05fd7d` | `e0383c0a2266e28b19dcaeff931dbbb5d31b8d351c429012493058780c7def3a` |
| Same message after adding the trustline: delivered | same | `ec857333a4cc892cc8a685c41c57e61a1b4c8844cead1a5cfe07c18a5ce0580a` |
| Stranger calls `MessageTransmitter.receive_message`: refused, #6906 | `0x6eb8e0fa29060b778d95d7e59224161a19aa4cbffab6061178d09b2a01e0770f` | `ef838d43f8b59c6661a8339162716c21c6b1959f2be7aa39b0f02f7fbbe9a38c` |
| Stranger calls Circle's forwarder: refused, #7301 | same | `9dd547b15243eeada9bdcac84568ba6380b87a5bdd3da4e77a75fa2754af507c` |
| The same message through `arrive`: succeeds | same | `14620de476686a4691e2cf963c15fd4a57374f704a5a26c4c015c5dcc609976b` |
| And again: replay refused, #6908 | same | `422ae69081077bbedced986131f248d730fee2559da194f70beac6a7648ac831` |
| Stock `stellar` CLI `arrive` on a failing deposit: rejected, write bytes | `0x4819e8cfa82477d2371a5359063f1e7b3ddbc6f9f72b7989ea0e62faedbc1b24` | `6498077d7496e02637dad5136ad31f89bba3d89bc9033a6425aea90a62483da6` |
| Stock CLI `arrive_plain` by the beneficiary on that message: delivered | same | `f34dbd2cef34379d297dececd01ef4aad46079e5f4cbafb4c88a299a8e54f9cb` |
| Vault left out of the footprint: whole transaction fails, no fallback | `0x6164698385adb6b048e14c733a8c8c038ac3a9e55c9815adf27c3f01412f65fb` | `9323997b1b0d22d2887a9496f9dc2ce49731831640b4147e8ba8bb8ccbb11dc7` |
| CPU budget capped: whole transaction fails, no fallback | same | `e6922a27ba1c77de19f0dbc454a06da70b1eb2e12b6809409fbbe6aff155ab99` |
| Then submitted honestly: deposited | same | `b508e50573d6e66a59845065f258f20f50144c1a2368fe60fea336b10171f1cd` |
| **Open hole:** `arrive` through a chain of contracts, deep vault: forced fallback | | `eb73c0cd3c45c27499d276b76ef07868005e5e0ea1d5f592081e08790c9118e5` |

| Unreadable action bytes (one byte too long): plain USDC, no fee | `0xe37739ca0cba123f9f1f09c3520f2a56d313ea62c9beaed7c3ee682c521cf230` | `7f34c1d4b74c29d58b7030b0e932e29f3bcf9f206ba592fa4a119cfb0634c62f` |
| A 5 USDC fee signed on a 1 USDC burn: fee not taken, plain USDC | `0x5fe990b551b9b320a5d605bb08ffb0264ac7720b70a046ec58f0db34361a79e9` | `9cbd4de9565fd259ddc484b00c06e975e7c61596094094a5edc11f4bf0a3e251` |

**Shown by tests only, not on chain:** an amount over `max_action` or with the deposit switched off, a
fee transfer that fails, a muxed (`M`) beneficiary, a burn completed without `arrive`, a message that mints nothing, and the
hostile adapters.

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
little, sends elsewhere, re-enters, burns the budget), and property tests for "the hook parser never
panics" and "never reverts after the mint".

## Not proven, and before mainnet

- No mainnet deploy, no audit, no web app, SDK or relayer support. The forced fallback above is open.
- The DeFindex vault above has no strategy, so it earns nothing. A vault with a live strategy, its
  cost and its failure modes have not been tried. A deposit too expensive to fit in one transaction
  makes `arrive` fail; the beneficiary then uses `arrive_plain`.
- Only Arc testnet was used as the source, with Standard finality.
- TTL is never extended by a user call. Whoever deploys must extend the instance and code of the
  arrival contract, adapter and vault (`stellar contract extend`).
- Measured testnet cost: upload arrival 18.9 XLM, upload adapter 8.4 XLM, deploys and vault creation
  under 0.4 XLM in total. A deposit cost from 0.015 to 1.06 XLM, the high end being the first into a
  new vault or account.
- To deploy: choose a `fee_recipient` that already has a USDC trustline, and `max_action`;
  take the USDC, `MessageTransmitter` and `TokenMessengerMinter` ids from Circle's page and check
  them on chain.

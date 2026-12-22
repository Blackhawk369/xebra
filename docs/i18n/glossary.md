# Glossary and translator guide

Xebra moves real USDC between blockchains. Earlier copy drifted between words like "dollars",
"USDC", and "digital dollar", or "receiver" and "recipient". Translations multiply drift: if two
translators render "network", "fee", or "claim" differently across screens, a person moving real
money cannot tell whether two screens mean the same thing.

Use this glossary as the single source of truth for English UI copy and every future translation.
**No translations ship in the repo yet**; this guide sets the rules before any locale is added.

---

## Naming rules: USDC vs. dollars

- **Use `USDC` for every amount, balance, fee, cap, and asset label** (`25 USDC`, `Your USDC hasn't
  moved.`, `Can receive USDC`, `Plain USDC arrives in their wallet.`). Never translate `USDC`.
- **Never write "digital dollar"** (or a translated equivalent) anywhere in the UI.
- **"dollars"** appears only in plain-English prose referring to US-dollar value (such as the home
  heading `"Send dollars to a friend"` or a rough cost comparison like `"more than a dollar"`),
  never in place of `USDC` on an amount, balance, or fee. Translate "dollars" naturally as US
  dollars only where the English source says "dollars".

---

## Core English glossary

Pick one translation per English term in your language and use it on every screen.

| English term | Meaning in Xebra | Translation and usage notes |
|---|---|---|
| **Send** | Start a USDC transfer from one network to another (`Send`, `You send`, `Send again`). | Use the everyday verb for sending money. Do not drift between "send", "bridge", and "transfer" on action buttons where English says `Send`. |
| **Transfer** | Noun for one movement of USDC from source to destination (`Transfers`, `Your transfer is on its way`). | Use one consistent noun across receipts, status lines, and errors. |
| **Receiver** | The person or address that gets the USDC on the destination network (`Saved receivers`, `Save receiver`). | Canonical UI term. Some older screens still say "recipient" (`Recipient gets`); translate both **receiver** and **recipient** to the same word in your target language. |
| **Wallet** | The app or browser extension that holds a user's keys and signs transactions (`Connect a wallet`, `Open Freighter and unlock it.`). | Keep distinct from "account". Only say "account" when English refers to an on-chain account (such as a Solana USDC token account or a Stellar account). |
| **Network** | A blockchain that USDC leaves from or arrives on (`Search networks`, `All networks`, `Your wallet is on the wrong network`). | Prefer the local word for **network** over "chain" in user-facing copy so every screen uses one word. Never translate proper network names. |
| **Fee** | What a transfer costs. | Never lump all fees together as "gas". Keep the three distinct fees below separate whenever the UI names them. |
| **Xebra fee** | Xebra's own protocol fee (`Xebra fee`). On Stellar and Arc wrapper routes, Circle's delivery fee is paid out of it rather than added on top. | Keep `Xebra` untranslated. |
| **Delivery fee** | What Circle's Forwarding Service charges to mint USDC on the destination network and pay gas there (`Delivery`, `delivery fee`). | Describe it as delivery of the transfer, not shipping. |
| **Network fee** | The source (or claim) blockchain's own transaction fee, paid in that network's native token (for example `XLM`, `ETH`, `SOL`, `SUI`, `APT`, or `USDC` on Arc). | Keep distinct from **Xebra fee** and **delivery fee**. |
| **Claim** | Manually finishing an attested transfer from the user's own wallet at `/claim` when automatic delivery failed or is not offered (`Claim`, `Claim a transfer`). | **Never translate as "refund" or "cancel".** Claiming delivers the USDC to the named receiver; it does not return funds to the sender. |
| **Review** | The confirmation step shown before signing (`Review`, `You cannot undo this after paying.`). | Use the plain word for checking details before paying. |
| **Boarding pass / Receipt** | The completion card shown once a transfer arrives (`Boarding pass`, `Arrived`, `Share`). | Keep the sense of a finished travel/delivery record; keep `Arrived` short so it fits the stamp. |
| **Memo** | An optional numeric ID attached to a Stellar transfer so an exchange knows which customer account to credit (`Add a memo (needed for exchanges)`). | Keep the term recognisable to exchange users (many exchanges label this `Memo` even in non-English UIs). |
| **USDC added** (trustline) | Stellar's requirement that a receiving Stellar wallet has opted in to hold USDC (`Their Stellar wallet needs to have USDC added.`). | Follow the English register: plain wording on the send screen, `trustline` only in technical/FAQ docs where English uses it. |
| **Fast / Standard** | Circle CCTP transfer speeds (`Fast`: attested before source finality for an extra fee; `Standard`: waits for finality with no speed fee). | Keep both labels short (one word) so they fit the two-column speed picker on mobile. |
| **Mainnet / Testnet** | Live network holding real money (`Mainnet`) vs. test network (`Testnet`). | Keep `Mainnet` and `Testnet` verbatim where wallets show those exact labels, or pair with the local word only if the target language's crypto wallets standardise on one. |
| **Technical details** | Collapsed section on an error notice holding raw failure text and a `Copy details` button for support. | Keep neutral and short; never suggest opening developer tools. |

### Funds-state sentences (never change certainty)

Every error message in `apps/web/lib/user-error.ts` and `apps/web/components/ui/error-notice.tsx`
answers where the user's money is using one of three exact certainty levels:

| State | English (`error-notice.tsx`) | Rule for translators |
|---|---|---|
| `unmoved` | `Your USDC hasn't moved.` | Certain nothing left the wallet. |
| `uncertain` | `Your USDC may already be on its way.` | **Never soften into "wasn't sent" or promise funds are still in the wallet.** Sending again here can pay twice. |
| `unless-shown` | `Your USDC hasn't moved unless this page shows a transaction for it.` | Keep the exact conditional ("unless this page shows a transaction for it"). |

---

## Do-not-translate list

Leave these strings verbatim in every language (exact spelling and capitalization):

- **Product, company, and protocol names:**
  `Xebra`, `Xebra Exchange`, `Circle`, `CCTP`, `Iris`, `NEAR Intents`, `1Click`, `Soroban`, `EVM`
- **Coin and native fee token symbols** (from `apps/web/lib/coins.ts` and `packages/network-config/src/evm-chains.ts`):
  - Stablecoins: `USDC`, `USDT0`, `PYUSD`, `USDe`, `USDG`, `AUSD`
  - Native network fee tokens: `XLM`, `ETH`, `SOL`, `SUI`, `APT`, `AVAX`, `POL`, `MON`, `SEI`, `XDC`, `HYPE`, `CRO`, `XPL`, `OKB`, `INJ`, `PROS`, `S`, `PLUME`
- **Chain / network names** (from `CHAIN_NAMES` in `apps/web/components/bridge/chain-glyph.tsx`):
  `Stellar`, `Sui`, `Aptos`, `Solana`, `Arc`, `Ethereum`, `Base`, `Arbitrum`, `OP Mainnet`,
  `Polygon`, `Avalanche`, `Unichain`, `Codex`, `Sonic`, `World Chain`, `Monad`, `Sei`, `XDC`,
  `HyperEVM`, `Hyperliquid`, `Linea`, `Plume`, `EDGE`, `Cronos`, `Plasma`, `X Layer`, `Injective`,
  `Morph`, `Pharos`, `Ink`, `Mantle`, `Berachain`, `Flare`, `Rootstock`, `MegaETH`, `Conflux`, `Stable`, `Tempo`, and `NEAR`
- **Wallet names** (from `apps/web/lib/wallets/` and `apps/web/lib/seo/faq.ts`, plus any wallet
  name announced dynamically by EIP-6963, Wallet Standard, or AIP-62):
  - Stellar: `Freighter`, `LOBSTR`, `Veil`
  - EVM: `MetaMask`, `Rabby`
  - Solana: `Phantom`, `Solflare`, `Backpack`
  - Sui: `Slush`
  - Aptos: `Petra`, `Nightly`, `OKX`
- **Addresses, hashes, URLs, paths, handles, and placeholders:**
  Wallet addresses (`G...`, `M...`, `C...`, `0x...`, base58), transaction hashes, site paths
  (`/claim`, `/transfers`, `/fees`, `/security`), `xebra.exchange`, `@xebra_exchange`,
  `@xebra/sdk`, and template variables (such as `{wallet}`, `{chain}`, `{amount}`).

---

## Tone rules

Error messages and UI copy follow the same rules defined in the header comment of
[`apps/web/lib/user-error.ts`](../../apps/web/lib/user-error.ts) (based on NN/g's error-message
guidelines and the GOV.UK design system):

1. **Say what happened plainly (`title`).** Never just "Error" or "Something went wrong".
2. **Explain why in the person's terms (`body`).** One or two short sentences. No raw codes, JSON,
   or stack traces.
3. **Give concrete next steps in order (`steps`).** Direct imperative sentences ("Open Freighter
   and unlock it.", "Send again.").
4. **Always state where the money is (`funds`), honestly.** Never claim more certainty than the
   code has.
5. **Keep raw diagnostics out of sight (`detail`).** Raw text lives inside "Technical details" with
   a copy button for support; never send a user to a browser console.
6. **Stay calm when the user cancels.** Declining a prompt in a wallet is the person's choice, not
   a failure (`tone: "info"`). State it neutrally ("You cancelled in Freighter. Nothing was
   signed.").
7. **Write like a calm, capable person.** Short sentences, active voice, no jargon, no blaming, no
   cutesy filler, and no stiff legal/bureaucratic phrasing.

---

## Banned words and target-language equivalents to avoid

`apps/web/lib/user-error.ts` bans seven English words and phrases from user-facing messages:
**`invalid`**, **`illegal`**, **`oops`**, **`sorry`**, **`please`**, **`console`**, and
**`error code`**.

| Banned English word | Why it is banned | Write instead (English) |
|---|---|---|
| **`invalid`** | Blames the user without saying what is wrong. | Say what does not match ("Check this address", "This looks like a Solana address"). |
| **`illegal`** | Sounds like a crime or a compiler error. | Say plainly what is not allowed ("This transfer cannot use that memo"). |
| **`oops`** | Cutesy and trivialising when real money is involved. | State what happened directly ("The transfer didn't go through"). |
| **`sorry`** | Empty apology that adds noise without helping. | State the cause and next step ("We couldn't get the delivery fee"). |
| **`please`** | Filler in short UI instructions (GOV.UK / NN/g style). | Direct imperative ("Open Freighter and unlock it.", "Send again."). |
| **`console`** | Sends non-developers to browser DevTools. | Point to `Technical details` and `Copy details`. |
| **`error code`** | Exposes raw internals instead of an explanation. | Explain the problem in plain words; keep codes inside `Technical details`. |

### Equivalents to avoid by target language

Translations must avoid the local equivalents of these seven banned words too. Because no
translations ship yet, this table covers common target languages as a starting point; when opening
the first PR for a language not listed here, add a row for it so later translators follow the same
list.

| Language | `invalid` | `illegal` | `oops` | `sorry` | `please` | `console` | `error code` |
|---|---|---|---|---|---|---|---|
| **Spanish (`es`)** | *inválido / no válido* | *ilegal* | *¡ups! / ¡vaya!* | *lo sentimos / disculpa / perdón* | *por favor* | *consola / consola del navegador* | *código de error* |
| **Portuguese (`pt`)** | *inválido* | *ilegal* | *ops! / eita!* | *desculpe / sentimos muito* | *por favor* | *console / console do navegador* | *código de erro* |
| **French (`fr`)** | *invalide / non valide* | *illégal* | *oups !* | *désolé / nous sommes désolés* | *veuillez / s'il vous plaît* | *console / console du navigateur* | *code d'erreur* |
| **Turkish (`tr`)** | *geçersiz* | *yasadışı* | *hay aksi! / tüh!* | *üzgünüz / özür dileriz* | *lütfen* | *konsol / tarayıcı konsolu* | *hata kodu* |
| **Indonesian (`id`)** | *tidak valid* | *ilegal* | *ups! / waduh!* | *maaf / mohon maaf* | *mohon / tolong* | *konsol / konsol browser* | *kode galat / kode error* |
| **Arabic (`ar`)** | *غير صالح / غير صحيح* | *غير قانوني / غير مشروع* | *عفوًا! / أوبس!* | *نأسف / عذرًا / آسفون* | *يرجى / من فضلك* | *وحدة التحكم / الكونسول* | *رمز الخطأ* |
| **Japanese (`ja`)** | *無効な / 無効です* | *不正な / 違法* | *おっと！* | *申し訳ありません / すみません* | *恐れ入りますが / どうぞ* | *コンソール / 開発者ツール* | *エラーコード* |
| **Korean (`ko`)** | *유효하지 않은 / 잘못된* | *불법 / 허용되지 않는* | *앗! / 어머!* | *죄송합니다 / 미안합니다* | *제발 / 부디* | *콘솔 / 브라우저 콘솔* | *오류 코드 / 에러 코드* |
| **Simplified Chinese (`zh-Hans`)** | *无效* | *非法* | *哎呀！ / 糟糕！* | *抱歉 / 对不起* | *请* (on short buttons/steps) | *控制台 / 浏览器控制台* | *错误代码 / 错误码* |

> **Note on `please` in languages with grammatical politeness:** In languages where a polite verb
> ending is the normal neutral register (such as Japanese `〜してください` or Korean `〜해 주세요`),
> keep the natural polite verb ending and drop apologetic or pleading preambles (*恐れ入りますが*,
> *どうぞ*, *제발*). Never make copy sound rude just to mimic English imperatives literally.

---

## Translator guide and review process

1. **Read the screen in context.** Check where a string appears (a sticky mobile button, a table
   label, a review row, or an error banner) so translations fit narrow screens (360px+) without
   wrapping awkwardly or clipping.
2. **Keep placeholders and formatting intact.** Preserve every variable (`{wallet}`, `{chain}`),
   number format, and `USDC` unit. Keep addresses and transaction hashes left-to-right (`LTR`) even
   in right-to-left (`RTL`) locales.
3. **Never add claims the English copy does not make.** Do not add promises about speed, fees, or
   whether funds moved.
4. **Native-speaker review is required.** Every PR that adds or updates translations must be
   reviewed against this glossary by a native speaker and fill in the checklist item in
   [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md):
   `Translation reviewed by a native speaker (name or handle)`.
   Unreviewed machine translations will not be merged.

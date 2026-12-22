"use client";

import { useState } from "react";
import {
  AddressField,
  AmountField,
  DonePass,
  MovingScreen,
  ReviewScreen,
  SendBody,
  SendCta,
  TheyGet,
} from "../../../components/bridge/send-ui";
import { GlassCard } from "../../../components/ui/glass-card";
import { Notice } from "../../../components/ui/notice";

/**
 * Dev-only gallery of send-screen states built strictly from `send-ui.tsx` parts with fixed
 * example data. Zero wallet connections, zero RPC or API calls.
 *
 * Every fake figure is labelled "example" on screen.
 */

const EXAMPLE_EVM = "0x1111111111111111111111111111111111111111";
const EXAMPLE_SOLANA = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";
const EXAMPLE_STELLAR = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const EXAMPLE_ZERO_EVM = "0x0000000000000000000000000000000000000000";

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
        <p className="text-xs text-ink2">{note}</p>
      </div>
      <GlassCard className="p-5 sm:p-6">
        <SendBody>{children}</SendBody>
      </GlassCard>
    </section>
  );
}

export function SendGalleryClient() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [amount, setAmount] = useState("25.00");
  const [address, setAddress] = useState(EXAMPLE_EVM);
  const [stellarAddr, setStellarAddr] = useState(EXAMPLE_STELLAR);

  return (
    <div data-theme={theme} className="min-h-screen bg-page px-4 py-10 text-ink transition-colors">
      <div className="mx-auto max-w-2xl space-y-10">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              Development only · example figures
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
              Send-screen state gallery
            </h1>
            <p className="mt-1 text-sm text-ink2">
              Fixed example data for translators and accessibility review. No wallet or network
              calls are made on this page.
            </p>
          </div>
          <fieldset className="flex gap-2 border-0 p-0" aria-label="Preview theme">
            <button
              type="button"
              onClick={() => setTheme("light")}
              aria-pressed={theme === "light"}
              className={`rounded-full border px-4 py-2 text-sm font-medium ${
                theme === "light" ? "border-accent bg-field text-ink" : "border-line text-ink2"
              }`}
            >
              Light
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              aria-pressed={theme === "dark"}
              className={`rounded-full border px-4 py-2 text-sm font-medium ${
                theme === "dark" ? "border-accent bg-field text-ink" : "border-line text-ink2"
              }`}
            >
              Dark
            </button>
          </fieldset>
        </header>

        <Section
          title="1. Send (example)"
          note="Default send fields with balance (example), valid recipient, output quote (example), and CTA."
        >
          <AmountField
            id="gal-send-amt"
            value={amount}
            onChange={setAmount}
            hint="Example limit: 1 to 100 USDC (example)"
            balance={{ text: "142.50 (example)", onMax: () => setAmount("100.00") }}
          />
          <AddressField
            id="gal-send-addr"
            label="Their Base address (example)"
            value={address}
            onChange={setAddress}
            receiver={{ from: "stellar", to: "base", ok: true, error: null }}
          />
          <TheyGet label="They get about (example)" value="24.95 (example)" />
          <SendCta onClick={() => {}} foot="Example action — does not sign or send.">
            Continue (example)
          </SendCta>
        </Section>

        <Section
          title="2. Amount & receiver warnings (example)"
          note="Amount validation error, invalid address error, wrong-chain mismatch with switch, refusal (zero address), and Stellar memo + new-address caution."
        >
          <AmountField
            id="gal-err-amt"
            value="0.10"
            onChange={() => {}}
            error="Example error: minimum transfer is 1.00 USDC (example)."
          />

          <AddressField
            id="gal-err-invalid"
            label="Invalid address warning (example)"
            value="not-a-valid-address"
            onChange={() => {}}
            receiver={{
              from: "stellar",
              to: "base",
              ok: false,
              error: "Enter a valid Base address (example).",
            }}
          />

          <AddressField
            id="gal-err-mismatch"
            label="Wrong-chain mismatch warning (example)"
            value={EXAMPLE_SOLANA}
            onChange={() => {}}
            receiver={{
              from: "stellar",
              to: "base",
              ok: false,
              error: null,
              options: ["base", "solana"],
              onSwitch: () => {},
            }}
          />

          <AddressField
            id="gal-err-refusal"
            label="Refused burn/zero address warning (example)"
            value={EXAMPLE_ZERO_EVM}
            onChange={() => {}}
            receiver={{
              from: "stellar",
              to: "base",
              ok: false,
              error: null,
            }}
          />

          <AddressField
            id="gal-stellar-memo"
            label="Stellar recipient with memo & new-address note (example)"
            value={stellarAddr}
            onChange={setStellarAddr}
            receiver={{
              from: "base",
              to: "stellar",
              ok: true,
              error: null,
            }}
          />
        </Section>

        <Section
          title="3. Review (example)"
          note="ReviewScreen with fixed example figures, warning output banner, and 'What we checked'."
        >
          <ReviewScreen
            from="stellar"
            to="base"
            address={EXAMPLE_EVM}
            onBack={() => {}}
            rows={[
              { label: "You send (example)", value: "25.00 USDC (example)" },
              { label: "Xebra fee (example)", value: "0.01 USDC (example)" },
              { label: "Delivery fee (example)", value: "0.04 USDC (example)" },
            ]}
            receive={{ label: "They get about (example)", amount: "24.95 (example)" }}
            after={[{ label: "Arrival (example)", value: "About 30 seconds (example)" }]}
            result={{
              tone: "info",
              title: "Example preview notice",
              text: "Every figure on this screen is a fixed example for UI review.",
            }}
            payLabel="Send 25.00 USDC (example)"
            onPay={() => {}}
            checks={[
              "Example check: recipient address format valid",
              "Example check: Circle attestation service healthy",
            ]}
          />
        </Section>

        <Section
          title="4. On the way (example)"
          note="MovingScreen in progress (step 2 active) with folded 'If it gets stuck' recovery guidance."
        >
          <MovingScreen
            title="On the way (example)"
            lede="Example progress screen — about 30 seconds (example)."
            done={2}
            nowLine="Example status: waiting for the check to finish (example)"
            stuck="Example recovery note: once Circle signs it, anyone can finish it on /claim."
          >
            <Notice tone="info" title="Example transaction">
              No real transaction was sent. This is an example state.
            </Notice>
          </MovingScreen>
        </Section>

        <Section
          title="5. Done — sender pass & public receipt (example)"
          note="DonePass showing 'Send again' for the sender's own pass and custom actions on a public receipt."
        >
          <div className="space-y-8">
            <DonePass
              title="It arrived (example)"
              from="stellar"
              to="base"
              address={EXAMPLE_EVM}
              got={{ label: "They got (example)", amount: "24.95 (example)" }}
              paid="25.00 USDC (example)"
              fees="0.05 USDC (example)"
              date="18 Dec (example)"
              stamp="Example"
              onAgain={() => {}}
              share={{ text: "Example receipt — 24.95 USDC (example)" }}
              details={["Example source tx: 0x0000…0000 (example)"]}
            />

            <DonePass
              title="Public receipt (example)"
              from="arc"
              to="solana"
              address={EXAMPLE_SOLANA}
              got={{ label: "Delivered (example)", amount: "10.00 (example)" }}
              paid="10.05 USDC (example)"
              fees="0.05 USDC (example)"
              date="18 Dec (example)"
              stamp="Example"
              actions={
                <a className="second" href="/transfers">
                  Back to transfers (example)
                </a>
              }
            />
          </div>
        </Section>
      </div>
    </div>
  );
}

import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DonePass, SHARE_NAME, SHARE_NOTE, shareButton } from "./send-ui";

// send-ui.tsx is compiled with the classic JSX runtime under vitest, which looks React up as a
// global.
(globalThis as { React?: unknown }).React = React;

const RECEIVER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

function pass(props: Partial<Parameters<typeof DonePass>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(DonePass, {
      from: "stellar",
      to: "solana",
      address: RECEIVER,
      got: { amount: "5" },
      date: "1 Jan",
      onAgain: () => {},
      ...props,
    }),
  );
}

const plainQuotes = (html: string) => html.replaceAll("&#x27;", "'");

describe("DonePass: what Share sends", () => {
  const html = plainQuotes(
    pass({ share: { text: "USDC sent.", url: "https://example.com/tx/1" } }),
  );

  it("says, under the buttons, what Share sends", () => {
    expect(SHARE_NOTE).toBe(
      "Share sends a short message and a link that shows the amount and the receiver's address.",
    );
    expect(html).toContain(`<p class="foot">${SHARE_NOTE}</p>`);
    // Directly after the row of buttons, before Save receiver.
    const row = html.indexOf('<div class="two">');
    const line = html.indexOf(SHARE_NOTE);
    expect(row).toBeGreaterThan(-1);
    expect(line).toBeGreaterThan(html.indexOf("</button></div>", row));
    expect(line).toBeLessThan(html.indexOf("Save receiver"));
  });

  it("gives the Share button the same words as its name, starting with the word on it", () => {
    expect(SHARE_NAME).toBe(
      "Share: sends a short message and a link that shows the amount and the receiver's address",
    );
    expect(SHARE_NAME.startsWith("Share")).toBe(true);
    expect(html).toContain(
      `<button type="button" class="second" aria-label="${SHARE_NAME}">Share</button>`,
    );
  });

  it("names the button by its words once it has copied or failed", () => {
    expect(shareButton(null)).toEqual({ text: "Share", name: SHARE_NAME });
    expect(shareButton("copied")).toEqual({ text: "Copied", name: undefined });
    expect(shareButton("failed")).toEqual({ text: "Could not share", name: undefined });
  });

  it("says nothing about sharing on a pass that has no Share button", () => {
    const none = plainQuotes(pass());
    expect(none).not.toContain("Share");
    expect(none).not.toContain('class="foot">Share');
  });
});

describe("DonePass: what is in sight", () => {
  it("shows the whole receiver, in groups, and the transaction links without a fold", () => {
    const html = pass({
      details: [createElement("a", { key: "tx", href: "https://example.com/tx" }, "Source tx")],
    });
    expect(html.replace(/<[^>]*>/g, "")).toContain(RECEIVER);
    expect(html).toContain('href="https://example.com/tx"');
    expect(html).not.toContain("<details");
  });
});

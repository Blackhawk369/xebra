import * as React from "react";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AddressField } from "./send-ui";

// Effects do not run in a server render. They are collected, so a test can run the one that
// reveals the Paste button.
const effects = vi.hoisted(() => [] as (() => void)[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => {
    effects.push(effect);
  },
}));

// The components are compiled here without the automatic JSX runtime, so they look for `React`.
vi.stubGlobal("React", React);

/** The address field's handling of a pasted payment link, run through the real component. */

const G = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const WALLET = "0x8e23ee67d1332ad560396262c48ffbb01f93d052";

type Node = {
  type?: unknown;
  props?: { children?: unknown; onChange?: (e: unknown) => void; onClick?: () => void };
};

function find(node: unknown, type: string): Node | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  const el = node as Node | null | undefined;
  if (!el?.props) return undefined;
  return el.type === type ? el : find(el.props.children, type);
}

/** Mounts the field holding `start`, then, if `pasted` is given, pastes it in. */
function mount(start: string, pasted?: string) {
  let value = start;
  let sent = false;
  function Field() {
    const [held, setHeld] = useState(start);
    value = held;
    const tree = AddressField({ id: "to", label: "Receiver", value: held, onChange: setHeld });
    if (pasted !== undefined && !sent) {
      sent = true;
      find(tree, "textarea")?.props?.onChange?.({ target: { value: pasted, style: {} } });
    }
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Field));
  return { value, html };
}

describe("AddressField with a pasted payment link", () => {
  it("empties the field when it refuses a link, so the old address cannot be sent to", () => {
    const after = mount(G, `web+stellar:pay?destination=${G}&memo=abc`);
    expect(after.value).toBe("");
    expect(after.html).toContain('role="alert"');
  });

  it("keeps the link's notes when the form is mounted again for another chain", () => {
    const first = mount("", `ethereum:${WALLET}@42161?value=1`);
    expect(first.value).toBe(WALLET);
    // AutoTo changes To and a new form takes the address: nothing is carried but the value.
    expect(mount(WALLET).html).toContain("The link is for Arbitrum");
  });

  it("drops the notes once something else is put in the field", () => {
    mount("", `ethereum:${WALLET}@42161`);
    mount(WALLET, G);
    expect(mount(WALLET).html).not.toContain("The link is for Arbitrum");
  });
});

/** Mounts the field holding `start`, presses Paste with `clipboard` in it, and returns what changed. */
async function press(start: string, clipboard: string) {
  vi.stubGlobal("navigator", { clipboard: { readText: async () => clipboard } });
  const onChange = vi.fn();
  let revealed = false;
  let button: Node | undefined;
  function Field() {
    effects.length = 0;
    const tree = AddressField({ id: "to", label: "Receiver", value: start, onChange });
    if (!revealed) {
      revealed = true;
      // Only that effect: the others need a `window`.
      effects.find((effect) => String(effect).includes("canReadClipboard"))?.();
    }
    button = find(tree, "button");
    return tree;
  }
  renderToStaticMarkup(createElement(Field));
  expect(button, "the Paste button").toBeDefined();
  button?.props?.onClick?.();
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce());
  return onChange.mock.calls[0]?.[0] as string;
}

describe("AddressField's Paste button with a payment link", () => {
  it("puts the recipient in the field, not the link, and keeps the notes", async () => {
    expect(await press("", `ethereum:${WALLET}@42161?value=1`)).toBe(WALLET);
    expect(mount(WALLET).html).toContain("The link is for Arbitrum");
  });

  it("carries a SEP-7 memo ID into the address", async () => {
    const link = `web+stellar:pay?destination=${G}&memo=1234&memo_type=MEMO_ID`;
    expect(await press("", link)).toMatch(/^M[A-Z2-7]{68}$/);
  });

  it("empties the field when it refuses the link", async () => {
    expect(await press(G, `web+stellar:pay?destination=${G}&memo=abc`)).toBe("");
  });
});

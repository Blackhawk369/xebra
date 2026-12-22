import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyMemo } from "../../lib/stellar-memo";
import { AddressField, SendBody } from "./send-ui";

const G = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a scanned payment link", () => {
  it("keeps its memo ID, so an exchange deposit is not sent without it", async () => {
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        detect = async () => [
          { rawValue: `web+stellar:pay?destination=${G}&memo=1234&memo_type=MEMO_ID` },
        ];
      },
    );
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    HTMLMediaElement.prototype.play = async () => {};
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
    const onChange = vi.fn();

    render(
      <SendBody>
        <AddressField id="to" label="Receiver" value="" onChange={onChange} />
      </SendBody>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Scan QR" }));

    const expected = applyMemo(G, "1234");
    if (!expected?.ok) throw new Error("the memo should make an M address");
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(expected.address));
  });
});

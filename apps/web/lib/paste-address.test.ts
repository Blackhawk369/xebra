import { describe, expect, it, vi } from "vitest";
import { PASTE_EMPTY, PASTE_REFUSED, canReadClipboard, readPastedAddress } from "./paste-address";

const ADDRESS = "GDKRY7GNU3CJQX6FMT2BIPW5ELSZAHOV4DKRY7GNU3CJQX6FMT2BIPW5";

const nav = (readText: () => Promise<string>) => ({ clipboard: { readText } });

describe("canReadClipboard", () => {
  it("is true where the browser can read the clipboard", () => {
    expect(canReadClipboard(nav(async () => ""))).toBe(true);
  });

  it("is false without a navigator, a clipboard, or a readText", () => {
    expect(canReadClipboard(undefined)).toBe(false);
    expect(canReadClipboard({})).toBe(false);
    expect(canReadClipboard({ clipboard: undefined })).toBe(false);
    expect(canReadClipboard({ clipboard: {} })).toBe(false);
  });

  it("is false when readText is not a function (a clipboard that can only write)", () => {
    expect(canReadClipboard({ clipboard: { readText: "yes" } })).toBe(false);
    expect(canReadClipboard({ clipboard: { readText: null } })).toBe(false);
  });
});

describe("readPastedAddress", () => {
  it("hands back the address as it was copied", async () => {
    expect(await readPastedAddress(nav(async () => ADDRESS))).toEqual({ ok: true, text: ADDRESS });
  });

  it("strips every kind of whitespace, as typing into the field does", async () => {
    const copied = ` ${ADDRESS.slice(0, 4)} ${ADDRESS.slice(4, 20)}\n${ADDRESS.slice(20)}\t\r\n `;
    expect(await readPastedAddress(nav(async () => copied))).toEqual({ ok: true, text: ADDRESS });
    expect(
      await readPastedAddress(nav(async () => `${ADDRESS.slice(0, 10)}\u00a0${ADDRESS.slice(10)}`)),
    ).toEqual({
      ok: true,
      text: ADDRESS,
    });
  });

  it("does not judge what it reads: checking the address is the field's job", async () => {
    expect(await readPastedAddress(nav(async () => "not an address"))).toEqual({
      ok: true,
      text: "notanaddress",
    });
  });

  it("calls readText on the clipboard it was given", async () => {
    const clipboard = {
      readText(this: unknown) {
        return Promise.resolve(this === clipboard ? ADDRESS : "wrong this");
      },
    };
    expect(await readPastedAddress({ clipboard })).toEqual({ ok: true, text: ADDRESS });
  });

  it("asks once per call", async () => {
    const readText = vi.fn(async () => ADDRESS);
    await readPastedAddress(nav(readText));
    expect(readText).toHaveBeenCalledTimes(1);
  });

  it("says to paste into the field when the browser refuses", async () => {
    const refused = nav(() => Promise.reject(new DOMException("denied", "NotAllowedError")));
    expect(await readPastedAddress(refused)).toEqual({
      ok: false,
      message: "Paste it into the field instead",
    });
    expect(PASTE_REFUSED).toBe("Paste it into the field instead");
  });

  it("says the same when readText throws before it returns a promise", async () => {
    const throws = nav(() => {
      throw new Error("not focused");
    });
    expect(await readPastedAddress(throws)).toEqual({ ok: false, message: PASTE_REFUSED });
  });

  it("says the same when there is no clipboard to ask", async () => {
    expect(await readPastedAddress(undefined)).toEqual({ ok: false, message: PASTE_REFUSED });
    expect(await readPastedAddress({})).toEqual({ ok: false, message: PASTE_REFUSED });
  });

  it("words the empty answer plainly", () => {
    expect(PASTE_EMPTY).toBe("Nothing to paste yet. Copy the address first");
  });

  it("says so when the clipboard holds nothing, or only blanks, and leaves the field alone", async () => {
    for (const blank of ["", "   ", "\n\t \r\n"]) {
      expect(await readPastedAddress(nav(async () => blank))).toEqual({
        ok: false,
        message: PASTE_EMPTY,
      });
    }
  });

  it("treats a clipboard that returns something other than text as empty", async () => {
    const odd = nav((async () => undefined) as unknown as () => Promise<string>);
    expect(await readPastedAddress(odd)).toEqual({ ok: false, message: PASTE_EMPTY });
  });
});

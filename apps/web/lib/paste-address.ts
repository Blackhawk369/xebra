/**
 * The Paste button on the address field. Long-pressing to paste a 56-character address is fiddly
 * on a phone, so where the browser lets a page read the clipboard the field offers a button.
 *
 * Kept apart from the component so it can be tested without a browser: it takes the `navigator`
 * (or anything shaped like it) as an argument.
 */

/** What shows under the field when the browser would not hand over the clipboard. */
export const PASTE_REFUSED = "Paste it into the field instead";

/** What shows when the clipboard held nothing but blanks. */
export const PASTE_EMPTY = "Nothing to paste yet. Copy the address first";

type ClipboardLike = { clipboard?: { readText?: unknown } | undefined } | undefined;

/** Whether this browser can be asked for the clipboard at all. Many cannot (Firefox, plain http). */
export function canReadClipboard(nav: ClipboardLike): boolean {
  return typeof nav?.clipboard?.readText === "function";
}

export type Pasted = { ok: true; text: string } | { ok: false; message: string };

/**
 * Reads the clipboard and cleans it the way typing into the field does: every run of whitespace
 * goes (an address copied from a chat arrives with line breaks and spaces). The caller passes the
 * text to the field's own `onChange`, so the same checks run on it as on anything typed.
 *
 * A refusal (the person said no, the page is not focused, the browser has no clipboard access)
 * is an answer, not an error: it comes back as a message to show.
 */
export async function readPastedAddress(
  nav: { clipboard?: { readText?: () => Promise<string> } | undefined } | undefined,
): Promise<Pasted> {
  let raw: string;
  try {
    // No clipboard, or one that cannot be read, throws here and is answered like a refusal.
    raw = await (nav?.clipboard?.readText as () => Promise<string>).call(nav?.clipboard);
  } catch {
    return { ok: false, message: PASTE_REFUSED };
  }
  const text = typeof raw === "string" ? raw.replace(/\s+/g, "") : "";
  return text === "" ? { ok: false, message: PASTE_EMPTY } : { ok: true, text };
}

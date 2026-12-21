/**
 * Says `message` to a screen reader and shows nothing. A button whose label changes ("Copy" to
 * "Copied") is not announced by that change alone; this region is. It is always rendered, empty,
 * because a screen reader only speaks changes to a region that was already on the page.
 */
export function Announce({ message }: { message: string | null }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an explicit polite live region, as in receipt.tsx
    <span role="status" aria-live="polite" className="sr-only">
      {message ?? ""}
    </span>
  );
}

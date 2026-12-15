import { cn } from "../ui/cn";

/**
 * The Xebra mark: a crossing.
 *
 * Four stripes of a zebra crossing seen from the kerb, narrowing as they run away from you: a
 * safe way across, which is what the bridge is for. The same drawing as `public/icon.svg`, in
 * `currentColor` and with no tile behind it, cropped to the stripes so it lines up with the word
 * beside it. Plain paths, no ids, so it can appear more than once on a page.
 */
export function XebraMark({ className }: { className?: string | undefined }) {
  return (
    <svg
      viewBox="8 16 48 38"
      fill="currentColor"
      aria-hidden="true"
      className={cn("flex-none", className ?? "h-[22px] w-7")}
    >
      <path d="M9 53H16.88L23.14 17H18.52Z" />
      <path d="M21.71 53H29.59L30.58 17H25.97Z" />
      <path d="M34.41 53H42.29L38.03 17H33.42Z" />
      <path d="M47.12 53H55L45.48 17H40.86Z" />
    </svg>
  );
}

/** Mark plus wordmark: the nav size (default) or the larger footer size. */
export function XebraWordmark({
  className,
  size = "nav",
}: {
  className?: string;
  size?: "nav" | "footer";
}) {
  return (
    <span className={cn("flex items-center gap-2.5 text-ink", className)}>
      <XebraMark className={size === "footer" ? "h-[25px] w-8" : undefined} />
      <span
        className={cn(
          "font-semibold tracking-[-0.02em]",
          // In the nav the word gives way under 380px so the pill keeps room for its buttons.
          size === "footer" ? "text-[1.125rem]" : "text-base max-[379px]:hidden",
        )}
      >
        Xebra
      </span>
    </span>
  );
}

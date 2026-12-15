import { cn } from "./cn";

/** A divider: one solid hairline (the striped rail was a texture, and the design is now solid). */
export function StripeRule({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("h-px w-full bg-line", className)} />;
}

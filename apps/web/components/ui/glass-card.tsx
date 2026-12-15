import type React from "react";
import { cn } from "./cn";

/**
 * The card that holds a form: one solid surface on the flat page.
 *
 * It used to be a double-bezel glass plate (blurred shell, zebra-stripe shoulder, specular band,
 * pointer spotlight). The owner signed off a solid design on 2026-12-14: layered translucent greys
 * and inset shadows read as brown and busy, so a card is now one fill, one hairline and one soft
 * shadow, in either theme. The name stays so every caller keeps working.
 */
export function GlassCard({
  children,
  className,
  labelledBy,
  spotlight: _spotlight,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
  labelledBy?: string;
  /** Kept for callers; the solid card has no pointer highlight. */
  spotlight?: boolean;
} & Omit<React.HTMLAttributes<HTMLElement>, "children" | "className">) {
  return (
    <section
      aria-labelledby={labelledBy}
      className={cn(
        "relative rounded-[1.5rem] border border-line bg-card shadow-[var(--shadow)]",
        className,
      )}
      {...rest}
    >
      {children}
    </section>
  );
}

/** A grouped block inside the card (the fee breakdown, a receipt): the field fill and a hairline. */
export function InsetTray({
  children,
  className,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "className">) {
  return (
    <div className={cn("rounded-tray border border-line bg-field px-4 py-4", className)} {...rest}>
      {children}
    </div>
  );
}

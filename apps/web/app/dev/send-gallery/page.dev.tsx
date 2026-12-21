import { notFound } from "next/navigation";
import { SendGalleryClient } from "./gallery-client";

/**
 * Dev-only gallery route (`/dev/send-gallery`).
 *
 * Uses the `.dev.tsx` page extension (enabled only when `NODE_ENV === "development"` in
 * `next.config.ts`) so `next build` emits no route for it at all, and guards with `notFound()`
 * as a belt-and-suspenders check.
 */
export default function SendGalleryPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }
  return <SendGalleryClient />;
}

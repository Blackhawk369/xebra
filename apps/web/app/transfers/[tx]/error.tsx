"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { Button } from "../../../components/ui/button";
import { Notice } from "../../../components/ui/notice";

/**
 * The receipt could not be built, almost always because the public record did not answer in time.
 * That says nothing about the transfer itself, so this offers a fresh try, not a 404.
 */
export default function ReceiptError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  return (
    <main id="content" className="mx-auto w-full max-w-xl px-4 pt-20 sm:pt-28">
      <Notice tone="alarm" title="We couldn't load this receipt just now">
        <p>
          The transfer record did not answer in time. This says nothing about the transfer: any USDC
          that was sent is safe on chain. Try again in a moment.
        </p>
      </Notice>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          size="md"
          onClick={() =>
            startTransition(() => {
              router.refresh();
              reset();
            })
          }
        >
          Try again
        </Button>
        <Link
          href="/claim"
          className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-medium text-ink2 transition-colors hover:text-ink"
        >
          Look it up on the claim page
        </Link>
      </div>
    </main>
  );
}

/**
 * The words on the progress screens for the step where Circle checks a transfer.
 *
 * Most people sending money to a friend do not know who Circle is, so the steps and status lines
 * say what is happening ("being checked") and not who is doing it. Circle is named once per
 * screen, in "If it gets stuck", where the name helps: it is who to look up, and why the USDC is
 * not lost.
 *
 * Kept in a module with no "use client" so server and client components can both import the
 * strings. `progress-words.test.ts` fails if the old wording comes back in a component.
 */

/** The third step of the progress strip. */
export const CHECK_STEP = "Being checked";

/** The line under the strip while that check is still running. */
export const CHECK_PENDING = "Waiting for the check to finish";

/** The line once the check is done and nothing more is expected of the person. */
export const CHECK_DONE = "The check is done";

/** How "If it gets stuck" opens. It is followed by the link to the claim page. */
export const STUCK_LEAD =
  "Your USDC is not lost. Once Circle, the company behind USDC, has checked it, anyone can finish it on the";

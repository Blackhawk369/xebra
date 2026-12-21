import { describe, expect, it } from "vitest";
import { CLAIM_MESSAGES, RECOVER_MESSAGES } from "./messages";

describe("/claim and /recover extracted messages", () => {
  it("defines non-empty copy for /claim intro, how-it-works, and /recover", () => {
    expect(CLAIM_MESSAGES.intro.heading).toBe("Claim a transfer yourself");
    expect(CLAIM_MESSAGES.howItWorks.steps).toHaveLength(3);
    expect(CLAIM_MESSAGES.howItWorks.solanaNote).toContain("0.0007 SOL");
    expect(RECOVER_MESSAGES.connectWallet).toBe("Connect Phantom");
    expect(RECOVER_MESSAGES.signAndSubmit).toBe("Sign and submit");
  });
});

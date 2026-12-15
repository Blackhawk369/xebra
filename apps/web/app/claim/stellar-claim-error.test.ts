import { describe, expect, it } from "vitest";
import { stellarFinishError } from "./stellar-claim-error";

describe("stellarFinishError", () => {
  it("a cancel in the wallet is calm and says the transfer still waits", () => {
    const e = stellarFinishError({ code: 4001, message: "User rejected" }, "Freighter");
    expect(e.tone).toBe("info");
    expect(e.title).toBe("You cancelled in Freighter");
    expect(e.body).toMatch(/still waiting/);
    expect(e.steps).toEqual(["Finish it whenever you're ready."]);
    expect(e.funds).toBeNull();
  });

  it("the server's own sentence is shown as it is, under a claim title", () => {
    const e = stellarFinishError(
      new Error("The recipient has no USDC trustline. Add one, then try again."),
      "Freighter",
    );
    expect(e.tone).toBe("alarm");
    expect(e.title).toBe("Could not finish it on Stellar");
    expect(e.body).toContain("The recipient has no USDC trustline.");
    expect(e.body).toMatch(/still waiting/);
    expect(e.steps.join(" ")).not.toMatch(/Send again/);
    // Nothing of the person's own USDC is involved: the funds line is the body's.
    expect(e.funds).toBeNull();
  });

  it("an unreadable failure keeps its raw text out of sight, in the details", () => {
    const raw = "HostError: Error(Contract, #6908)\n at stack";
    const e = stellarFinishError(new Error(raw));
    expect(e.body).not.toContain("HostError");
    expect(e.body).not.toMatch(/console/i);
    expect(e.detail).toContain("HostError");
  });

  it("a wallet that cannot be reached says so and names it", () => {
    const e = stellarFinishError(new Error("Freighter is not connected"), "Freighter");
    expect(e.title).toBe("Freighter isn't connected");
    expect(e.steps.join(" ")).not.toMatch(/Send again/);
    expect(e.steps.at(-1)).toBe("Try again.");
  });

  it("a mint that may have gone out keeps the uncertain warning", () => {
    const err = Object.assign(new Error("lost touch"), { mayHaveSent: true });
    const e = stellarFinishError(err, "Freighter");
    expect(e.funds).toBe("uncertain");
    expect(e.body).not.toMatch(/still waiting/);
  });
});

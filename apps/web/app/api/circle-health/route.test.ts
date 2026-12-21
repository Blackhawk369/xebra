import { beforeEach, describe, expect, it, vi } from "vitest";

const checkCircle = vi.fn();

vi.mock("@xebra/cctp-client", async () => {
  const actual = await vi.importActual<typeof import("@xebra/cctp-client")>("@xebra/cctp-client");
  return { ...actual, checkCircle: (...args: unknown[]) => checkCircle(...args) };
});

import { GET } from "./route";

beforeEach(() => {
  checkCircle.mockReset();
});

describe("GET /api/circle-health", () => {
  it("returns 400 for unoffered or malformed src/dst", async () => {
    const res = await GET(new Request("http://localhost/api/circle-health?src=999&dst=888"));
    expect(res.status).toBe(400);
  });

  it("returns health JSON with budgetBackend on a good answer", async () => {
    checkCircle.mockResolvedValue({ status: "healthy", feeUnits: 20_000 });
    const res = await GET(new Request("http://localhost/api/circle-health?dest=solana"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; budgetBackend: string };
    expect(body.status).toBe("healthy");
    expect(body.budgetBackend).toBeTruthy();
  });

  it("returns down status when upstream Circle check reports down or timeout", async () => {
    checkCircle.mockResolvedValue({ status: "down", reason: "Circle timed out" });
    const res = await GET(new Request("http://localhost/api/circle-health?dest=arc"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("down");
  });
});

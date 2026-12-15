import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../src/api/client", () => client);
vi.mock("../../src/api/boundary", () => ({
  parseRadarSnapshotResponse: (raw: unknown) => raw,
}));

import { fetchHistoricalRadar } from "../../src/api/radar-snapshot";

describe("fetchHistoricalRadar", () => {
  beforeEach(() => {
    client.request.mockReset();
    client.request.mockResolvedValue({});
  });

  it("encodes the cycle id so it cannot change the API path", async () => {
    await fetchHistoricalRadar("../../users?x=1#");
    expect(client.request).toHaveBeenCalledWith(
      "/cycles/..%2F..%2Fusers%3Fx%3D1%23/deliverables/radar.json",
    );
  });

  it("leaves a plain id readable", async () => {
    await fetchHistoricalRadar("2026-Q1");
    expect(client.request).toHaveBeenCalledWith(
      "/cycles/2026-Q1/deliverables/radar.json",
    );
  });
});

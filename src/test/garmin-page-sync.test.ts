/** Automatic loads must stop before opening a Garmin session during cooldown. */
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ select: vi.fn(), update: vi.fn(), open: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "owner" }) }));
vi.mock("@/lib/db/client", () => ({ db: mocks }));
vi.mock("@/lib/garmin/client", () => ({ openGarminSession: mocks.open }));
import { POST } from "@/app/api/integrations/garmin/sync/route";

function refresh(connection: Record<string, unknown>, body = { automatic: true, force: false }) {
  mocks.select.mockReturnValue({
    from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(),
    limit: async () => [{ id: "connection", status: "connected", ...connection }],
  });
  return POST(new NextRequest("https://example.test/api/integrations/garmin/sync", {
    method: "POST", body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  // Simulate another worker winning the lease whenever we attempt it.
  mocks.update.mockReturnValue({
    set: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), returning: async () => [],
  });
});

it("skips even the lease on repeated page loads", async () => {
  const response = await refresh({ lastSyncAt: new Date(Date.now() - 14 * 60_000) });
  expect(await response.json()).toMatchObject({ skippedByTtl: true, synced: 0 });
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});

it("backs off automatic re-login after a failed sync", async () => {
  const response = await refresh({ status: "error", rememberMe: true, updatedAt: new Date() });
  expect((await response.json()).skippedByTtl).toBe(true);
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each([null, new Date(Date.now() - 15 * 60_000)])("attempts a due refresh (%s) and respects a busy lease", async lastSyncAt => {
  const response = await refresh({ lastSyncAt });
  expect(mocks.update).toHaveBeenCalledOnce();
  expect((await response.json()).skippedBusy).toBe(true);
  expect(mocks.open).not.toHaveBeenCalled();
});

it("keeps manual force sync available during cooldown", async () => {
  const response = await refresh({ lastSyncAt: new Date() }, { automatic: false, force: true });
  expect(mocks.update).toHaveBeenCalledOnce();
  expect(response.status).toBe(409);
});

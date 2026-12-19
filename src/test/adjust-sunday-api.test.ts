/** Automatic Sunday saves use the locked server plan, stored logs and activity check. */
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/plan/[id]/adjust-sunday/route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.auth }));
vi.mock("@/lib/db/client", () => ({ db: { transaction: mocks.transaction } }));

const id = "12345678-1234-4123-8123-123456789012";
const context = { params: Promise.resolve({ id }) };
function request(): NextRequest {
  return new NextRequest(`https://example.test/api/plan/${id}/adjust-sunday`, {
    method: "POST", body: JSON.stringify({ today: "2026-12-19", weekNumber: 1, miles: 99 }),
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("requires authentication before opening a transaction", async () => {
  mocks.auth.mockResolvedValue(null);
  expect((await POST(request(), context)).status).toBe(401);
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("checks the owned current plan and Sunday activity before resizing from stored hundredths", async () => {
  vi.useFakeTimers().setSystemTime(new Date("2026-12-19T13:00:00Z"));
  mocks.auth.mockResolvedValue({ id: "athlete" });
  const workout = { id: "sun", type: "easy", title: "7 mi Easy Run", totalDistance: 7,
    estimatedDuration: 56, weeklyMileageContribution: 7, segments: [{ type: "easy", description: "Easy", distance: 7 }] };
  const plan = { weeks: [{ weekNumber: 1, totalMileage: 14, intensityDistribution: { easy: 14 }, days: [
    { dayOfWeek: "Saturday", date: "2026-12-19", workout: { ...workout, id: "sat" } },
    { dayOfWeek: "Sunday", date: "2026-12-20", workout },
  ] }] };
  const lock = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{ plan }]);
  const logs = [{ weekNumber: 1, dayOfWeek: "Saturday", runId: "sat", completed: 1, actualMileage: 780 }];
  const limit = vi.fn().mockResolvedValueOnce([{ id: "recorded" }]).mockResolvedValue([]);
  const where = vi.fn().mockReturnValueOnce(logs).mockReturnValueOnce({ limit })
    .mockReturnValueOnce(logs).mockReturnValueOnce({ limit });
  const set = vi.fn().mockReturnValue({ where: vi.fn() });
  mocks.transaction.mockImplementation(callback => callback({
    select: () => ({ from: () => ({ innerJoin: () => ({ where: () => ({ for: lock }) }), where }) }),
    update: () => ({ set }),
  }));
  expect(await (await POST(request(), context)).json()).toBeNull();
  expect(await (await POST(request(), context)).json()).toBeNull();
  expect(set).not.toHaveBeenCalled();
  expect(await (await POST(request(), context)).json()).toMatchObject({ week: { totalMileage: 13.25 }, peakWeeklyMileage: 13.25 });
  expect(set).toHaveBeenCalledOnce();
  expect(set.mock.calls[0][0].planData.weeks[0].days[1].workout.totalDistance).toBe(6.25);
});

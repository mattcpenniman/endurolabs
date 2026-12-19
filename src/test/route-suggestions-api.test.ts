/** Verify private GPS history is gated before querying samples. */
// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/plan/[id]/route-suggestions/route";

const { auth, plan, query } = vi.hoisted(() => ({ auth: vi.fn(), plan: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: auth }));
vi.mock("@/lib/analytics/plan-impact-beacon-loader", () => ({ loadImpactBeaconPlan: plan }));
vi.mock("@/lib/db/client", () => ({ conn: query }));

const future = "2099-01-01";
const request = (id = "current", date = future, workoutId = "pm") =>
  GET(new NextRequest(`https://example.org/?date=${date}&workoutId=${workoutId}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ id: "runner", currentPlanId: "current" });
  plan.mockResolvedValue({ weeks: [{ days: [future, "2000-01-01"].map(date => ({
    date, workout: { id: "am", type: "race", totalDistance: 10 },
    secondaryWorkout: { id: "pm", type: "easy", totalDistance: 5 },
  })) }] });
  query.mockResolvedValue([]);
});

it("rejects anonymous, non-current, unowned and ineligible requests before reading GPS", async () => {
  auth.mockResolvedValueOnce(null);
  expect((await request()).status).toBe(401);
  expect((await request("other")).status).toBe(404);
  plan.mockResolvedValueOnce(null);
  expect((await request()).status).toBe(404);
  expect((await request("current", "2000-01-01")).status).toBe(404);
  expect((await request("current", future, "am")).status).toBe(404);
  expect((await request("current", future, "unknown")).status).toBe(404);
  expect(query).not.toHaveBeenCalled();
});

it("uses the owned second workout distance and prevents response caching", async () => {
  const response = await request();
  expect(plan).toHaveBeenCalledWith("runner", "current");
  expect(query).toHaveBeenCalledWith(expect.anything(), "runner", expect.closeTo(8046.72));
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.json()).toEqual([]);
});

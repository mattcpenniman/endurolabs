/** Verify private GPS history is gated before querying samples. */
// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/plan/[id]/route-suggestions/route";
import { RoadIndex } from "@/lib/activities/road-index";

const { auth, plan, query, loadRoads } = vi.hoisted(() => ({
  auth: vi.fn(), plan: vi.fn(), query: vi.fn(), loadRoads: vi.fn(),
}));
vi.mock("@/lib/activities/osm-roads", () => ({ loadRoads }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: auth }));
vi.mock("@/lib/analytics/plan-impact-beacon-loader", () => ({ loadImpactBeaconPlan: plan }));
vi.mock("@/lib/db/client", () => ({ conn: query }));

const future = "2099-01-01";
const request = (id = "current", date = future, workoutId = "pm") =>
  GET(new NextRequest(`https://example.org/?date=${date}&workoutId=${workoutId}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ id: "runner", currentPlanId: "current" });
  plan.mockResolvedValue({ weeks: [{ days: [future, "2026-12-20", "2000-01-01"].map(date => ({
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
  expect(loadRoads).not.toHaveBeenCalled();
});

it("uses the owned second workout distance and prevents response caching", async () => {
  const response = await request();
  expect(plan).toHaveBeenCalledWith("runner", "current");
  expect(query).toHaveBeenCalledWith(expect.anything(), "runner", expect.closeTo(8046.72));
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.json()).toEqual([]);
});

it("requires explicit lookup, falls back on failure, and keeps sample timings private", async () => {
  const points = Array.from({ length: 321 }, (_, i) => ({
    latitude: 0, longitude: 1 + Math.min(i, 320 - i) * 25 / 111195, elapsedSeconds: i * 8, elevationMeters: null,
  }));
  query.mockResolvedValue([{ date: "2025-01-01", meters: 8000, points }]);
  const lookup = () => GET(new NextRequest(`https://example.org/?date=${future}&workoutId=pm`, {
    headers: { "X-Route-Roads": "lookup" },
  }), { params: Promise.resolve({ id: "current" }) });
  const gps = await (await request()).json();
  expect(loadRoads).not.toHaveBeenCalled();
  expect(gps[0].points[0]).not.toHaveProperty("elapsedSeconds");
  expect(await (await lookup()).json()).toEqual(gps);
  loadRoads.mockResolvedValueOnce(new RoadIndex([{
    id: 123, name: "Park Trail", geometry: [{ lat: 0, lon: 1 }, { lat: 0, lon: 1.04 }],
  }]));
  const [result] = await (await lookup()).json();
  expect(result.name).toBe("Park Trail Out-and-back");
  expect(result.steps[0].efforts[0].secondsPerKm).toBeCloseTo(320);
  expect(result.points[0]).not.toHaveProperty("elapsedSeconds");
});

it("allows today's second run until the plan day ends", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-20T23:59:59Z"));
    expect((await request("current", "2026-12-20")).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
    expect((await request("current", "2026-12-20")).status).toBe(404);
    expect(query).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

/** End-of-week mileage and saved edit resync regressions. */
import { afterEach, expect, it, vi } from "vitest";
import { adjustSunday, sundayBalance } from "@/lib/training/sunday-adjustment";
import type { WeeklyPlan, Workout } from "@/lib/training/models";
import { resyncEdits } from "@/app/components/plan/resync-edits";

const run: Workout = {
  id: "sun", type: "easy", intensityCategory: "easy", title: "7 mi Easy Run", description: "Easy",
  totalDistance: 7, weeklyMileageContribution: 7, estimatedDuration: 56,
  segments: [{ type: "easy", description: "Easy run — 7 miles", distance: 7, pace: 8 }],
};
const saturday = { date: "2026-12-19", dayOfWeek: "Saturday", isRestDay: false,
  plannedMileage: 7, workout: { ...run, id: "sat" } };
const sunday = { ...saturday, date: "2026-12-20", dayOfWeek: "Sunday", workout: run };
const week = { weekNumber: 1, days: [saturday, sunday], totalMileage: 14,
  intensityDistribution: { easy: 14, marathon: 0, threshold: 0, vo2: 0 } } as WeeklyPlan;
const log = { weekNumber: 1, dayOfWeek: "Saturday", runId: "sat", completed: true, actualMileage: 7.8 };

it("balances +0.8 once, including the executable step, and uses the baseline on corrections", () => {
  const adjusted = adjustSunday(week, [log], saturday.date)!;
  expect(adjusted.totalMileage).toBe(13.25);
  expect(adjusted.intensityDistribution.easy).toBe(13.25);
  expect(adjusted.days[1]).toMatchObject({ plannedMileage: 6.25, workout: { id: "sun", totalDistance: 6.25,
    title: "6.25 mi Easy Run", estimatedDuration: 50, segments: [{ distance: 6.25, description: "Easy run — 6.25 miles" }] } });
  expect(adjustSunday(adjusted, [log], sunday.date)).toBeNull();
  expect(adjustSunday(adjusted, [{ ...log, actualMileage: 6 }], sunday.date)?.days[1].plannedMileage).toBe(8);
  expect(run.totalDistance).toBe(7);
});

it("projects the rounded Sunday change once, then uses logged Sunday mileage", () => {
  const adjusted = adjustSunday(week, [log], saturday.date)!;
  expect(sundayBalance(adjusted, [log])).toEqual({
    varianceMileage: 0.05, varianceLabel: "Projected variance after Sunday",
  });
  const finished = { ...log, dayOfWeek: "Sunday", runId: "sun", actualMileage: 6.2 };
  expect(sundayBalance(adjusted, [log, finished])).toEqual({
    varianceMileage: 0, varianceLabel: "Week vs original plan",
  });
  const short = { ...log, actualMileage: 6.2 };
  expect(sundayBalance(adjustSunday(week, [short], saturday.date)!, [short])?.varianceMileage).toBe(0.2);
  expect(sundayBalance(week, [log])).toBeNull();
  expect(sundayBalance({ ...adjusted, sundayAdjustment: "manual" }, [log])).toBeNull();
});

it.each([[7.75, 6.25], [7.74, 6.5], [6.99, 7.25], [7.01, 7]])(
  "rounds up to a quarter without overshooting exact quarters: %s logged → %s Sunday",
  (actualMileage, expected) => {
    const result = adjustSunday(week, [{ ...log, actualMileage }], saturday.date) ?? week;
    expect(result.days[1].plannedMileage).toBe(expected);
  },
);

it("includes extra mileage up to two miles and waits for every earlier run", () => {
  const extra = { ...log, runId: "extra", isAdditionalRun: true, actualMileage: 1.2 };
  expect(adjustSunday(week, [log, extra], sunday.date)?.totalMileage).toBe(12);
  expect(adjustSunday(week, [log, { ...extra, actualMileage: 1.21 }], sunday.date)).toBeNull();
  expect(adjustSunday(week, [extra], sunday.date)).toBeNull();
  expect(adjustSunday(week, [log, { ...log, dayOfWeek: "Sunday" }], sunday.date)).toBeNull();
  expect(adjustSunday(week, [log], "2026-12-21")).toBeNull();
  expect(adjustSunday({ ...week, sundayAdjustment: "manual" }, [log], sunday.date)).toBeNull();
  expect(adjustSunday({ ...week, days: [saturday, { ...sunday, secondaryWorkout: run }] }, [log], sunday.date)).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());
it("resyncs both affected runs for a move to a double and surfaces a partial failure", async () => {
  const request = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ verified: true }) })
    .mockResolvedValueOnce({ ok: false, json: async () => ({}) });
  vi.stubGlobal("fetch", request);
  const status = await resyncEdits("plan", week, { ...week, days: [{ ...saturday, secondaryWorkout: run }] });
  expect(request.mock.calls.map(([, init]) => JSON.parse(init.body))).toMatchObject([
    { workoutId: "sat", date: saturday.date, resyncOnly: true },
    { workoutId: "sun", date: saturday.date, resyncOnly: true, expectedWorkout: run },
  ]);
  expect(status).toContain("retry");
});

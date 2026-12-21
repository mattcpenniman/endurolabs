/** Weekly goals stay independent of the automatic Sunday prescription. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import WeeklyPlanCard from "@/app/components/plan/WeeklyPlanCard";
import type { WeeklyPlan } from "@/lib/training/models";

const week: WeeklyPlan = {
  weekNumber: 1, startDate: "2026-12-14", endDate: "2026-12-20", phase: "base",
  totalMileage: 63.25, calculatedMileage: 64, isDownWeek: false, longRunDistance: 0,
  intensityDistribution: { easy: 63.25, threshold: 0, marathon: 0, vo2: 0 },
  days: [57, 6.25].map((miles, index) => ({
    dayOfWeek: index ? "Sunday" : "Saturday", date: index ? "2026-12-20" : "2026-12-19",
    plannedMileage: miles, isRestDay: false,
    workout: {
      id: index ? "sun" : "sat", type: "easy", intensityCategory: "easy", title: "Easy", description: "Easy",
      totalDistance: miles, weeklyMileageContribution: miles, estimatedDuration: miles * 8, segments: [],
    },
  })),
};

function render(sundayAdjustment: WeeklyPlan["sundayAdjustment"], isCurrentPlan = false): string {
  return renderToStaticMarkup(<WeeklyPlanCard planId={isCurrentPlan ? "current" : "preview"} isCurrentPlan={isCurrentPlan} week={{ ...week, sundayAdjustment }}
    isExpanded onToggle={vi.fn()} dailyLogs={[]} onDailyLogSaved={vi.fn()}
    intensityTargetPercents={{ marathon: 0, threshold: 0, vo2: 0 }}
    onIntensityTargetChange={vi.fn()} onMileageChange={vi.fn()} />);
}

it("shows 64 in the header and editor while retaining the 6.25 mi Sunday workout", () => {
  const html = render({ workoutId: "sun", originalMiles: 7 });
  expect(html).toContain("64 mi total");
  expect(html).toContain('value="64"');
  expect(html).toContain("6.25 mi");
  expect(html).not.toContain("63.25 mi total");
});

it("honors manual edits and ignores stale Sunday references", () => {
  expect(render("manual")).toContain("63.25 mi total");
  expect(render({ workoutId: "old", originalMiles: 7 })).toContain("63.25 mi total");
});

it("offers routes for today and later but not past runs or previews", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-19T12:00:00Z"));
    expect(render(undefined)).not.toContain("Show suggested routes");
    expect(render(undefined, true).match(/Show suggested routes/g)).toHaveLength(2);
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    expect(render(undefined, true).match(/Show suggested routes/g)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

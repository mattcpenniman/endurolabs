// ============================================================
// EnduroLab — Impact Beacon Tests
// ============================================================
// Plan-vs-actual readiness status, time-at-effort consumption,
// the pro-rated planned window, and the beacon whitelist gate.
// ============================================================

import { describe, expect, it } from "vitest";
import {
  buildImpactBeacon,
  impactBeaconComparisonWindow,
  impactBeaconLevel,
  resolveBeaconPower,
  type ImpactBeaconRun,
} from "@/lib/analytics/impact-beacon";
import {
  formatComponentTarget,
  formatPlanDelta,
  formatPowerTargets,
} from "@/app/components/plan/beacon-format";
import { summarizeTimeAtEffort } from "@/lib/analytics/time-at-effort";
import { beaconReadinessMetrics } from "@/lib/analytics/readiness-metrics";
import type {
  EffortZone,
  TimeAtEffortBreakdown,
  TimeAtEffortSummary,
} from "@/lib/analytics/time-at-effort";
import { generatePlan } from "@/lib/training/plan-generator";
import type {
  DailyPlan,
  HeartRateZone,
  MarathonPlan,
  RunnerProfile,
  WeeklyPlan,
  Workout,
} from "@/lib/training/models";

const ZONES: readonly EffortZone[] = ["recovery", "easy", "marathon", "threshold", "vo2"];
const DAY_MS = 86_400_000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function hrZone(max: number): HeartRateZone {
  return {
    hrrPercent: { min: 0.6, max: 0.8 },
    hrMaxPercent: { min: 0.7, max: 0.9 },
    targetBpm: { min: max - 5, max },
  };
}

function makeProfile(overrides: Partial<RunnerProfile> = {}): RunnerProfile {
  return {
    currentWeeklyMileage: 45,
    peakHistoricalWeeklyMileage: 60,
    currentMarathonPR: 195,
    currentHalfMarathonPR: 90,
    goalMarathonTime: 180,
    raceDate: "2026-10-04",
    raceName: "Test Marathon",
    trainingDaysPerWeek: 6,
    preferredRestDay: "Monday",
    recentInjuryHistory: "None",
    averageEasyPace: null,
    averageMarathonPace: null,
    averageThresholdPace: null,
    hasAppleWatchPower: false,
    longestRecentLongRun: 16,
    comfortLevelWithWorkouts: "advanced",
    availableLongRunDays: ["Sunday"],
    strengthTrainingAvailability: "light",
    ...overrides,
  };
}

function workout(
  id: string,
  type: Workout["type"],
  totalDistance: number,
  estimatedDuration: number,
  segments: Workout["segments"] = [],
): Workout {
  return {
    id,
    type,
    title: id,
    description: "",
    segments,
    totalDistance,
    estimatedDuration,
    weeklyMileageContribution: totalDistance,
    intensityCategory: "easy",
  };
}

function longRun(id: string, distance: number, marathonMiles: number, minutes: number): Workout {
  return workout(
    id,
    "long",
    distance,
    minutes,
    marathonMiles > 0
      ? [{ description: "Marathon-pace finish", distance: marathonMiles, pace: 7, type: "marathon_pace" }]
      : [],
  );
}

function makeWeek(input: {
  weekNumber: number;
  startDate: string;
  totalMileage: number;
  longRunDistance: number;
  entries: Record<string, Workout>;
}): WeeklyPlan {
  const days: DailyPlan[] = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(input.startDate, index);
    const planned = input.entries[date] ?? null;
    return {
      date,
      dayOfWeek: new Date(`${date}T00:00:00Z`).toUTCString().slice(0, 3),
      workout: planned,
      isRestDay: planned === null,
      plannedMileage: planned?.totalDistance ?? 0,
    };
  });
  return {
    weekNumber: input.weekNumber,
    startDate: input.startDate,
    endDate: addDays(input.startDate, 6),
    phase: "marathon_build",
    days,
    totalMileage: input.totalMileage,
    isDownWeek: false,
    longRunDistance: input.longRunDistance,
    intensityDistribution: { easy: input.totalMileage, threshold: 0, marathon: 0, vo2: 0 },
  };
}

function makePlan(overrides: Partial<MarathonPlan> = {}): MarathonPlan {
  const weeks: WeeklyPlan[] = [
    makeWeek({
      weekNumber: 1,
      startDate: "2026-09-07",
      totalMileage: 40,
      longRunDistance: 14,
      entries: { "2026-09-13": longRun("w1-long", 14, 0, 110) },
    }),
    makeWeek({
      weekNumber: 2,
      startDate: "2026-09-14",
      totalMileage: 45,
      longRunDistance: 16,
      entries: { "2026-09-20": longRun("w2-long", 16, 6, 130) },
    }),
    makeWeek({
      weekNumber: 3,
      startDate: "2026-09-21",
      totalMileage: 50,
      longRunDistance: 18,
      entries: {
        "2026-09-23": workout("w3-tempo", "threshold", 8, 55, [
          { description: "Tempo", distance: 5, pace: 6.5, type: "threshold" },
        ]),
        "2026-09-27": longRun("w3-long", 18, 6, 150),
      },
    }),
    makeWeek({
      weekNumber: 4,
      startDate: "2026-09-28",
      totalMileage: 55,
      longRunDistance: 20,
      entries: {
        "2026-10-03": longRun("w4-long", 20, 8, 170),
        "2026-10-04": workout("race", "race", 26.2, 180),
      },
    }),
  ];

  return {
    id: "plan-1",
    runnerProfile: makeProfile(),
    paceZones: {
      easy: { min: 8.5, max: 9.5 },
      marathon: 7,
      threshold: 6.5,
      vo2: 6,
      recovery: 10,
      easyEffort: "Easy",
      marathonEffort: "Marathon",
      thresholdEffort: "Threshold",
      vo2Effort: "VO2",
      heartRateZones: {
        recovery: hrZone(120),
        easy: hrZone(140),
        marathon: hrZone(155),
        threshold: hrZone(168),
        vo2: hrZone(180),
      },
    },
    phases: [],
    weeks,
    totalWeeks: weeks.length,
    peakWeeklyMileage: 55,
    raceDay: "2026-10-04",
    generatedAt: "2026-08-01T00:00:00.000Z",
    goalAssessment: {
      feasibility: "realistic",
      reasoning: "",
      recommendedPeakMileage: 55,
      keyFactors: [],
      timeline: "",
    },
    riskWarnings: [],
    adjustmentRules: [],
    ...overrides,
  };
}

function breakdown(seconds: Partial<Record<EffortZone, number>>): TimeAtEffortBreakdown {
  const buckets = ZONES.map((zone) => ({ zone, seconds: seconds[zone] ?? 0 }));
  return {
    totalSeconds: buckets.reduce((sum, bucket) => sum + bucket.seconds, 0),
    unclassifiedSeconds: 0,
    buckets,
  };
}

function effort(
  heartRate: Partial<Record<EffortZone, number>> | null,
  power: Partial<Record<EffortZone, number>> | null = null,
): TimeAtEffortSummary {
  return {
    durationSeconds: 3600,
    heartRate: heartRate ? breakdown(heartRate) : null,
    power: power ? breakdown(power) : null,
  };
}

function run(date: string, miles: number, extra: Partial<ImpactBeaconRun> = {}): ImpactBeaconRun {
  return { date, miles, durationSeconds: Math.round(miles * 9 * 60), ...extra };
}

/** Weeks 1-3 logged, longest run 12, no structure. */
const TRAILING_RUNS: ImpactBeaconRun[] = [
  run("2026-09-08", 6),
  run("2026-09-10", 5),
  run("2026-09-12", 4),
  run("2026-09-15", 6),
  run("2026-09-17", 5),
  run("2026-09-19", 4),
  run("2026-09-22", 6),
  run("2026-09-24", 5),
  run("2026-09-26", 12),
];

describe("buildImpactBeacon", () => {
  it("beacons the largest gap among validated metrics only", () => {
    const report = buildImpactBeacon({
      plan: makePlan(),
      runs: TRAILING_RUNS,
      asOf: "2026-09-28",
    });

    expect(report.version).toBe("impact-beacon-v2");
    expect(report.mode).toBe("plan_to_date");
    expect(report.baseline).toBeNull();
    expect(report.planStarted).toBe(true);
    expect(report.weeksElapsed).toBe(4);
    expect(report.beacon?.key).toBe("volume");
    expect(report.gaps.map((gap) => gap.key)).toEqual(["volume", "long_run"]);
    expect(report.beacon?.completionRatio).toBeCloseTo(53 / (135 + 55 / 7), 3);
    expect(report.summary).toContain("Largest gap: Weekly volume");

    const eligible = report.metrics.filter((metric) => metric.impactEligible).map((metric) => metric.key);
    expect([...eligible].sort()).toEqual([...beaconReadinessMetrics()].sort());
    expect(report.metrics.find((metric) => metric.key === "consistency")?.impactEligible).toBe(false);
    expect(report.metrics.find((metric) => metric.key === "hr_effort")?.impactEligible).toBe(false);
    expect(report.gaps.some((gap) => gap.key === "consistency")).toBe(false);
  });

  it("cannot beacon a rejected metric even when it is the worst gap", () => {
    const frontLoaded = Array.from({ length: 8 }, (_, index) => (
      run(addDays("2026-09-07", index), 20)
    ));
    const report = buildImpactBeacon({ plan: makePlan(), runs: frontLoaded, asOf: "2026-09-28" });

    expect(report.beacon).toBeNull();
    expect(report.gaps).toEqual([]);
    const consistency = report.metrics.find((metric) => metric.key === "consistency");
    expect(consistency?.direction).toBe("behind");
    expect(consistency?.impactEligible).toBe(false);
    expect(report.summary).toContain("On track");
  });

  it("beacons a rejected metric only when the caller explicitly whitelists it", () => {
    const report = buildImpactBeacon({
      plan: makePlan(),
      runs: TRAILING_RUNS,
      asOf: "2026-09-28",
      beaconMetrics: ["consistency"],
    });

    expect(report.beacon?.key).toBe("consistency");
    expect(report.beacon?.tier).toBe("rejected");
    expect(report.metrics.find((metric) => metric.key === "consistency")?.impactEligible).toBe(true);
    expect(report.metrics.filter((metric) => metric.impactEligible)).toHaveLength(1);
  });

  it("consumes time-at-effort output for the context effort metrics", () => {
    const runs: ImpactBeaconRun[] = [
      ...TRAILING_RUNS,
      run("2026-09-25", 8, {
        timeAtEffort: effort(
          { easy: 600, threshold: 1800, marathon: 600 },
          { easy: 300, threshold: 1200, marathon: 300 },
        ),
      }),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-28" });
    const hr = report.metrics.find((metric) => metric.key === "hr_effort");
    const power = report.metrics.find((metric) => metric.key === "power_effort");

    expect(hr?.actual).toBe(40);
    expect(hr?.dataMissing).toBe(false);
    expect(hr?.components).toEqual([
      { label: "Marathon effort", zoneKey: "marathon", planned: 84, actual: 10, delta: -74, unit: "minutes" },
      { label: "Threshold", zoneKey: "threshold", planned: 32.5, actual: 30, delta: -2.5, unit: "minutes" },
      { label: "VO2", zoneKey: "vo2", planned: 0, actual: 0, delta: 0, unit: "minutes" },
    ]);
    expect(power?.actual).toBe(25);
    expect(power?.dataMissing).toBe(false);
    expect(report.beacon?.key).toBe("volume");
  });

  it("exposes per-run contributions behind the effort metrics, biggest first", () => {
    const runs: ImpactBeaconRun[] = [
      ...TRAILING_RUNS,
      run("2026-09-25", 8, {
        race: true,
        timeAtEffort: effort(
          { easy: 600, threshold: 1800, marathon: 600 },
          { easy: 300, threshold: 1200, marathon: 300 },
        ),
      }),
      run("2026-09-20", 12, {
        timeAtEffort: effort({ marathon: 3600 }),
      }),
      // After the cutoff: never feeds the drilldown.
      run("2026-10-02", 10, { timeAtEffort: effort({ marathon: 7200 }) }),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-28" });
    const hr = report.metrics.find((metric) => metric.key === "hr_effort");
    const power = report.metrics.find((metric) => metric.key === "power_effort");
    const volume = report.metrics.find((metric) => metric.key === "volume");

    // Biggest contributor first; the post-cutoff run is excluded.
    expect(hr?.contributions.map((entry) => entry.date)).toEqual(["2026-09-20", "2026-09-25"]);
    expect(hr?.contributions[0]).toEqual({
      date: "2026-09-20",
      miles: 12,
      race: false,
      marathonMinutes: 60,
      thresholdMinutes: 0,
      vo2Minutes: 0,
    });
    expect(hr?.contributions[1].race).toBe(true);
    // The run minutes add up to the zone components the row shows.
    const marathonTotal = (hr?.contributions ?? []).reduce((sum, entry) => sum + entry.marathonMinutes, 0);
    const marathonComponent = hr?.components.find((component) => component.zoneKey === "marathon");
    expect(marathonTotal).toBeCloseTo(marathonComponent?.actual ?? 0, 0);
    // The power drilldown lists only runs with measured-power samples.
    expect(power?.contributions.map((entry) => entry.date)).toEqual(["2026-09-25"]);
    expect(power?.contributions[0].thresholdMinutes).toBe(20);
    // Non-effort metrics carry no contributions.
    expect(volume?.contributions).toEqual([]);
  });

  it("reports missing sample detail instead of inventing actual effort", () => {
    const report = buildImpactBeacon({ plan: makePlan(), runs: TRAILING_RUNS, asOf: "2026-09-28" });
    const hr = report.metrics.find((metric) => metric.key === "hr_effort");
    const power = report.metrics.find((metric) => metric.key === "power_effort");

    expect(hr?.actual).toBeNull();
    expect(hr?.dataMissing).toBe(true);
    expect(hr?.direction).toBe("no_data");
    expect(hr?.evidence).toContain("no stored sample detail");
    expect(power?.dataMissing).toBe(true);
    expect(power?.evidence).toContain("the plan has no power zones, so measured power was not bucketed");
    // No sampled runs means no drilldown rows, never fake zeros.
    expect(hr?.contributions).toEqual([]);
    expect(power?.contributions).toEqual([]);
    // No measured side means no variance to report, never a fake zero.
    expect(hr?.components.every((component) => component.delta === null)).toBe(true);
    expect(power?.components.every((component) => component.delta === null)).toBe(true);
  });

  it("reports the plan-vs-actual variance on components consistent with the metric", () => {
    const runs: ImpactBeaconRun[] = [
      ...TRAILING_RUNS,
      run("2026-09-25", 8, {
        timeAtEffort: effort(
          { easy: 600, threshold: 1800, marathon: 600 },
          { easy: 300, threshold: 1200, marathon: 300 },
        ),
      }),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-28" });

    const hr = report.metrics.find((metric) => metric.key === "hr_effort");
    expect(hr?.components.map((component) => component.delta)).toEqual([-74, -2.5, 0]);
    // The zone variances add up to the metric-level variance.
    const zoneVariance = (hr?.components ?? []).reduce((sum, component) => sum + (component.delta ?? 0), 0);
    expect(hr?.delta).toBeCloseTo(zoneVariance, 1);

    const volume = report.metrics.find((metric) => metric.key === "volume");
    const runMinutes = volume?.components[0];
    expect(runMinutes?.delta).toBeCloseTo((runMinutes?.actual ?? 0) - (runMinutes?.planned ?? 0), 1);
  });

  it("pro-rates the in-progress week on both the planned and actual side", () => {
    const monday = buildImpactBeacon({ plan: makePlan(), runs: TRAILING_RUNS, asOf: "2026-09-28" });
    const friday = buildImpactBeacon({ plan: makePlan(), runs: TRAILING_RUNS, asOf: "2026-10-02" });

    const mondayVolume = monday.metrics.find((metric) => metric.key === "volume");
    const fridayVolume = friday.metrics.find((metric) => metric.key === "volume");
    expect(mondayVolume?.planned).toBeCloseTo(135 + 55 / 7, 1);
    expect(fridayVolume?.planned).toBeCloseTo(135 + (55 * 5) / 7, 1);
    expect(fridayVolume?.actual).toBe(53);
  });

  it("ignores runs after the cutoff and counts races as exposure", () => {
    const runs: ImpactBeaconRun[] = [
      run("2026-10-03", 20),
      run("2026-10-04", 26.2, { race: true }),
      run("2026-10-10", 30),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-10-05" });
    const longRun = report.metrics.find((metric) => metric.key === "long_run");
    const volume = report.metrics.find((metric) => metric.key === "volume");

    expect(longRun?.actual).toBe(26.2);
    expect(volume?.actual).toBe(46.2);
    expect(volume?.planned).toBe(190);
  });

  it("counts a just-run marathon as long-run and effort exposure", () => {
    const marathon = run("2026-08-30", 26.5, {
      race: true,
      timeAtEffort: effort({ marathon: 9000, threshold: 1200 }),
    });
    const report = buildImpactBeacon({ plan: makePlan(), runs: [marathon], asOf: "2026-09-01" });
    const longRun = report.metrics.find((metric) => metric.key === "long_run");
    const hr = report.metrics.find((metric) => metric.key === "hr_effort");

    expect(longRun?.actual).toBe(26.5);
    expect(longRun?.direction).toBe("ahead");
    expect(hr?.actual).toBeCloseTo((9000 + 1200) / 60, 2);
    expect(hr?.dataMissing).toBe(false);
  });

  it("compares the plan's opening block with trailing actuals before the plan starts", () => {
    const runs: ImpactBeaconRun[] = [
      run("2026-08-05", 10),
      run("2026-08-12", 10),
      run("2026-08-19", 10),
      run("2026-08-26", 10),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-01" });
    const volume = report.metrics.find((metric) => metric.key === "volume");

    expect(report.mode).toBe("opening_block");
    expect(report.planStarted).toBe(false);
    expect(report.baseline).toEqual({
      weeks: 4,
      plannedStart: "2026-09-07",
      plannedEnd: "2026-10-04",
      actualStart: "2026-08-05",
      actualEnd: "2026-09-01",
    });
    expect(volume?.planned).toBe(190);
    expect(volume?.actual).toBe(40);
    expect(volume?.evidence).toContain("trailing 4 weeks");
    expect(volume?.direction).toBe("behind");
    expect(report.gaps).toEqual([]);
    expect(report.beacon).toBeNull();
    expect(impactBeaconLevel(report)).toBe("neutral");
    expect(report.summary).toContain("Plan starts 2026-09-07");
    expect(report.summary).toContain("alerts begin when the plan starts");
  });

  it("does not beacon before the plan starts when current training meets the opening block", () => {
    const runs: ImpactBeaconRun[] = [
      run("2026-08-06", 20),
      run("2026-08-09", 20),
      run("2026-08-13", 20),
      run("2026-08-16", 20),
      run("2026-08-20", 20),
      run("2026-08-23", 20),
      run("2026-08-27", 20),
      run("2026-08-30", 20),
      run("2026-09-01", 16),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-01" });

    expect(report.mode).toBe("opening_block");
    expect(report.beacon).toBeNull();
    expect(report.summary).toContain("Plan starts 2026-09-07");
    expect(report.summary).toContain("You are not behind");
  });

  it("caps the opening block at the plan length", () => {
    const shortPlan = makePlan({ weeks: makePlan().weeks.slice(0, 2) });
    const report = buildImpactBeacon({ plan: shortPlan, runs: [], asOf: "2026-09-01" });
    const volume = report.metrics.find((metric) => metric.key === "volume");

    expect(report.mode).toBe("opening_block");
    expect(report.baseline?.weeks).toBe(2);
    expect(report.baseline?.plannedEnd).toBe("2026-09-20");
    expect(volume?.planned).toBe(85);
    expect(volume?.actual).toBe(0);
  });

  it("ignores runs outside the trailing window before the plan starts", () => {
    const runs: ImpactBeaconRun[] = [
      run("2026-07-15", 30),
      run("2026-09-02", 30),
      run("2026-08-30", 5),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-01" });
    const volume = report.metrics.find((metric) => metric.key === "volume");

    expect(volume?.actual).toBe(5);
  });

  it("reports no scheduled weeks when the plan is empty", () => {
    const report = buildImpactBeacon({
      plan: makePlan({ weeks: [], totalWeeks: 0 }),
      runs: [],
      asOf: "2026-09-01",
    });

    expect(report.planStarted).toBe(false);
    expect(report.baseline).toBeNull();
    expect(report.beacon).toBeNull();
    expect(report.metrics.every((metric) => metric.direction === "no_data")).toBe(true);
    expect(report.summary).toContain("no scheduled weeks");
  });

  it("rejects an invalid as-of date", () => {
    expect(() => buildImpactBeacon({ plan: makePlan(), runs: [], asOf: "yesterday" }))
      .toThrow("Invalid as-of date");
  });

  it("works against a generated plan", () => {
    const plan = generatePlan(makeProfile({ raceDate: "2026-11-29", weeksOverride: 12 }));
    const asOf = addDays(plan.weeks[0].startDate, 20);
    const report = buildImpactBeacon({
      plan,
      runs: [run(plan.weeks[0].startDate, 10)],
      asOf,
    });

    expect(report.metrics).toHaveLength(5);
    expect(report.beacon === null || ["volume", "long_run"].includes(report.beacon.key)).toBe(true);
  });
});

/** Measured run whose power sits exactly on `watts = 100 * speed_mps`. */
function measuredRun(date: string, paceMinutesPerMile: number): ImpactBeaconRun {
  const miles = 6;
  const durationSeconds = paceMinutesPerMile * miles * 60;
  const speed = (miles * 1609.344) / durationSeconds;
  return {
    date,
    miles,
    durationSeconds,
    movingDurationSeconds: durationSeconds,
    averagePower: 100 * speed,
    powerSource: "garmin",
  };
}

const MEASURED_RUNS: ImpactBeaconRun[] = [
  measuredRun("2026-09-08", 6.5),
  measuredRun("2026-09-10", 7),
  measuredRun("2026-09-12", 7.5),
  measuredRun("2026-09-15", 8),
  measuredRun("2026-09-17", 8.5),
  measuredRun("2026-09-19", 9),
];

describe("impact beacon targets", () => {
  it("reports goal time/pace and the plan's HR targets", () => {
    const report = buildImpactBeacon({ plan: makePlan(), runs: [], asOf: "2026-09-28" });

    expect(report.targets.goalSeconds).toBe(180 * 60);
    expect(report.targets.goalPaceMinutesPerMile).toBe(7);
    expect(report.targets.heartRate).toEqual([
      { key: "marathon", label: "Marathon effort", minBpm: 150, maxBpm: 155 },
      { key: "threshold", label: "Threshold", minBpm: 163, maxBpm: 168 },
      { key: "vo2", label: "VO2", minBpm: 175, maxBpm: 180 },
    ]);
    expect(report.targets.power).toBeNull();
    expect(report.targets.powerBasis).toBeNull();
  });

  it("reports explicit power anchors when the plan carries them", () => {
    const plan = makePlan({
      powerZones: {
        easy: { min: 210, max: 250 },
        marathon: 300,
        threshold: 336,
        vo2: 366,
      },
      runnerProfile: {
        ...makeProfile(),
        hasAppleWatchPower: true,
        appleWatchPowerData: { easyPower: 250, marathonPower: 300, thresholdPower: 336 },
      },
    });
    const report = buildImpactBeacon({ plan, runs: [], asOf: "2026-09-28" });

    expect(report.targets.power).toEqual([
      { key: "marathon", label: "Marathon effort", watts: 300, extrapolated: false },
      { key: "threshold", label: "Threshold", watts: 336, extrapolated: false },
      { key: "vo2", label: "VO2", watts: 366, extrapolated: false },
    ]);
    expect(report.targets.powerBasis).toEqual({
      source: "plan",
      measuredRuns: null,
      note: "Configured on this plan.",
    });
  });

  it("reports pace-estimated plan zones only when no measured fit exists", () => {
    const plan = makePlan({
      powerZones: {
        easy: { min: 210, max: 250 },
        marathon: 300,
        threshold: 336,
        vo2: 366,
      },
    });
    const report = buildImpactBeacon({ plan, runs: [], asOf: "2026-09-28" });

    expect(report.targets.power?.map((target) => target.watts)).toEqual([300, 336, 366]);
    expect(report.targets.powerBasis).toEqual({
      source: "plan",
      measuredRuns: null,
      note: "Estimated on this plan from pace; not enough measured runs for a measured fit.",
    });
  });

  it("derives power bands from measured run summaries when the plan has no power zones", () => {
    const report = buildImpactBeacon({ plan: makePlan(), runs: MEASURED_RUNS, asOf: "2026-09-28" });

    expect(report.targets.power).toEqual([
      { key: "marathon", label: "Marathon effort", watts: 383, extrapolated: false },
      { key: "threshold", label: "Threshold", watts: 413, extrapolated: false },
      { key: "vo2", label: "VO2", watts: 447, extrapolated: true },
    ]);
    expect(report.targets.powerBasis).toEqual({
      source: "measured",
      measuredRuns: 6,
      note: "Derived from 6 measured runs (speed-to-power fit); 1 anchor is beyond your measured pace range.",
    });
  });

  it("prefers explicit anchors over a derived fit", () => {
    const plan = makePlan({
      powerZones: { easy: { min: 210, max: 250 }, marathon: 300, threshold: 336, vo2: 366 },
      runnerProfile: {
        ...makeProfile(),
        hasAppleWatchPower: true,
        appleWatchPowerData: { easyPower: null, marathonPower: 300, thresholdPower: null },
      },
    });
    const report = buildImpactBeacon({ plan, runs: MEASURED_RUNS, asOf: "2026-09-28" });

    expect(report.targets.powerBasis?.source).toBe("plan");
    expect(report.targets.power?.map((target) => target.watts)).toEqual([300, 336, 366]);
  });

  it("prefers the measured fit over pace-estimated plan zones", () => {
    const plan = makePlan({
      powerZones: { easy: { min: 210, max: 250 }, marathon: 300, threshold: 336, vo2: 366 },
    });
    const report = buildImpactBeacon({ plan, runs: MEASURED_RUNS, asOf: "2026-09-28" });

    expect(report.targets.powerBasis?.source).toBe("measured");
    expect(report.targets.power?.map((target) => target.watts)).toEqual([383, 413, 447]);
  });

  it("does not derive power bands from estimated or power-less runs", () => {
    const runs = MEASURED_RUNS.map((run) => ({ ...run, powerSource: "estimated_garmin" }));
    const noFit = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-28" });
    const tooFew = buildImpactBeacon({
      plan: makePlan(),
      runs: MEASURED_RUNS.slice(0, 4),
      asOf: "2026-09-28",
    });

    expect(noFit.targets.power).toBeNull();
    expect(noFit.targets.powerBasis).toBeNull();
    expect(tooFew.targets.power).toBeNull();
    expect(tooFew.targets.powerBasis).toBeNull();
  });

  it("ignores runs outside the compared window when deriving power bands", () => {
    const future = MEASURED_RUNS.map((run, index) => ({
      ...run,
      date: addDays("2026-10-05", index),
    }));
    const report = buildImpactBeacon({ plan: makePlan(), runs: future, asOf: "2026-09-28" });

    expect(report.targets.power).toBeNull();
    expect(report.targets.powerBasis).toBeNull();
  });

  it("marks extrapolated anchors with a leading tilde in the UI", () => {
    expect(formatPowerTargets([
      { key: "marathon", label: "Marathon effort", watts: 410, extrapolated: false },
      { key: "threshold", label: "Threshold", watts: 440, extrapolated: true },
    ])).toBe("Marathon effort 410 W · Threshold ~440 W");
  });
});

describe("resolveBeaconPower", () => {
  it("derives bucketable zones from the measured fit when the plan has no power zones", () => {
    const { zones, power, basis } = resolveBeaconPower(makePlan(), MEASURED_RUNS);

    expect(basis?.source).toBe("measured");
    expect(power?.map((target) => target.watts)).toEqual([383, 413, 447]);
    expect(zones?.marathon).toBe(383);
    expect(zones?.threshold).toBe(413);
    expect(zones?.vo2).toBe(447);
    expect(zones?.easy.min).toBeLessThan(zones?.easy.max ?? 0);
  });

  it("keeps explicit plan zones when the runner provided power anchors", () => {
    const plan = makePlan({
      powerZones: { easy: { min: 240, max: 280 }, marathon: 300, threshold: 336, vo2: 366 },
      runnerProfile: {
        ...makeProfile(),
        hasAppleWatchPower: true,
        appleWatchPowerData: { easyPower: 280, marathonPower: 300, thresholdPower: 336 },
      },
    });
    const resolved = resolveBeaconPower(plan, MEASURED_RUNS);

    expect(resolved.zones?.marathon).toBe(300);
    expect(resolved.basis?.source).toBe("plan");
  });

  it("buckets measured sample power against the same derived zones it displays", () => {
    const { zones } = resolveBeaconPower(makePlan(), MEASURED_RUNS);
    const samples = [0, 10, 20, 30].map((elapsedSeconds, index) => ({
      elapsedSeconds,
      heartRate: null,
      power: [300, 390, 430, 450][index],
      cadence: null,
      speedMetersPerSecond: 3,
    }));
    const result = summarizeTimeAtEffort({
      samples,
      powerZones: zones,
      hasMeasuredPower: true,
      durationSeconds: 30,
    });
    const seconds = (zone: EffortZone): number | undefined => (
      result.power?.buckets.find((bucket) => bucket.zone === zone)?.seconds
    );

    expect(seconds("marathon")).toBe(10);
    expect(seconds("threshold")).toBe(10);
    expect(seconds("vo2")).toBe(10);
  });

  it("reports missing sample detail once zones are derived instead of missing power zones", () => {
    const report = buildImpactBeacon({ plan: makePlan(), runs: MEASURED_RUNS, asOf: "2026-09-28" });
    const power = report.metrics.find((metric) => metric.key === "power_effort");

    expect(report.targets.powerBasis?.source).toBe("measured");
    expect(power?.dataMissing).toBe(true);
    expect(power?.evidence).toContain("no stored sample detail");
    expect(power?.evidence).not.toContain("the plan has no power zones");
  });
});

describe("impactBeaconComparisonWindow", () => {
  it("uses the plan's schedule through the cutoff once it has started", () => {
    expect(impactBeaconComparisonWindow(makePlan(), "2026-09-28")).toEqual({
      mode: "plan_to_date",
      start: "2026-09-07",
      end: "2026-09-28",
    });
  });

  it("uses the trailing opening-block window before the plan starts", () => {
    expect(impactBeaconComparisonWindow(makePlan(), "2026-09-01")).toEqual({
      mode: "opening_block",
      start: "2026-08-05",
      end: "2026-09-01",
    });
  });

  it("clips the cutoff to the plan's final day", () => {
    expect(impactBeaconComparisonWindow(makePlan(), "2026-10-10")?.end).toBe("2026-10-04");
  });

  it("returns null when the plan has no weeks", () => {
    expect(impactBeaconComparisonWindow(makePlan({ weeks: [], totalWeeks: 0 }), "2026-09-01"))
      .toBeNull();
  });
});

describe("formatComponentTarget", () => {
  it("renders the power anchor for a power-effort zone, marking extrapolations", () => {
    const targets = buildImpactBeacon({ plan: makePlan(), runs: MEASURED_RUNS, asOf: "2026-09-28" }).targets;

    expect(formatComponentTarget({ key: "power_effort" }, "marathon", targets)).toBe("383 W");
    expect(formatComponentTarget({ key: "power_effort" }, "threshold", targets)).toBe("413 W");
    expect(formatComponentTarget({ key: "power_effort" }, "vo2", targets)).toBe("~447 W");
  });

  it("renders the heart-rate range for an HR-effort zone", () => {
    const targets = buildImpactBeacon({ plan: makePlan(), runs: [], asOf: "2026-09-28" }).targets;

    expect(formatComponentTarget({ key: "hr_effort" }, "marathon", targets)).toBe("150-155 bpm");
  });

  it("returns null when the zone has no target", () => {
    const targets = buildImpactBeacon({ plan: makePlan(), runs: [], asOf: "2026-09-28" }).targets;

    expect(formatComponentTarget({ key: "power_effort" }, "marathon", targets)).toBeNull();
  });
});

describe("formatPlanDelta", () => {
  it("renders the signed variance with the metric unit", () => {
    expect(formatPlanDelta(41.4, "minutes")).toBe("+41.4 min");
    expect(formatPlanDelta(-2.5, "miles")).toBe("-2.5 mi");
    expect(formatPlanDelta(3, "count")).toBe("+3");
    expect(formatPlanDelta(2, "weeks")).toBe("+2 wk");
  });

  it("renders zero as a positive variance and null as no variance", () => {
    expect(formatPlanDelta(0, "minutes")).toBe("+0 min");
    expect(formatPlanDelta(null, "minutes")).toBeNull();
  });
});

describe("impactBeaconLevel", () => {
  it("is red when an impact-eligible metric is behind", () => {
    const report = buildImpactBeacon({ plan: makePlan(), runs: TRAILING_RUNS, asOf: "2026-09-28" });

    expect(report.gaps.length).toBeGreaterThan(0);
    expect(impactBeaconLevel(report)).toBe("red");
  });

  it("is amber when only context metrics are behind", () => {
    const frontLoaded = Array.from({ length: 8 }, (_, index) => (
      run(addDays("2026-09-07", index), 20)
    ));
    const report = buildImpactBeacon({ plan: makePlan(), runs: frontLoaded, asOf: "2026-09-28" });

    expect(report.beacon).toBeNull();
    expect(report.metrics.find((metric) => metric.key === "consistency")?.direction).toBe("behind");
    expect(report.metrics.find((metric) => metric.key === "power_effort")?.dataMissing).toBe(true);
    expect(impactBeaconLevel(report)).toBe("amber");
  });

  it("is neutral before the plan starts even when power has no zones", () => {
    const runs: ImpactBeaconRun[] = [
      run("2026-08-06", 20),
      run("2026-08-09", 20),
      run("2026-08-13", 20),
      run("2026-08-16", 20),
      run("2026-08-20", 20),
      run("2026-08-23", 20),
      run("2026-08-27", 20),
      run("2026-08-30", 20),
      run("2026-09-01", 16),
    ];
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-01" });

    expect(report.beacon).toBeNull();
    expect(impactBeaconLevel(report)).toBe("neutral");
  });

  it("does not alert on missing detail alone when training is on track", () => {
    const runs = Array.from({ length: 22 }, (_, index) => run(addDays("2026-09-07", index), 20));
    const report = buildImpactBeacon({ plan: makePlan(), runs, asOf: "2026-09-28" });

    expect(report.gaps).toEqual([]);
    expect(report.metrics.some((metric) => metric.direction === "behind")).toBe(false);
    expect(report.metrics.some((metric) => metric.dataMissing)).toBe(true);
    expect(impactBeaconLevel(report)).toBe("green");
  });

  it("activates behind-plan alerts on the plan start date", () => {
    const before = buildImpactBeacon({ plan: makePlan(), runs: [], asOf: "2026-09-06" });
    const started = buildImpactBeacon({ plan: makePlan(), runs: [], asOf: "2026-09-07" });

    expect(impactBeaconLevel(before)).toBe("neutral");
    expect(before.beacon).toBeNull();
    expect(started.planStarted).toBe(true);
    expect(started.gaps.length).toBeGreaterThan(0);
    expect(impactBeaconLevel(started)).toBe("red");
  });

  it("is green when eligible and context metrics are all on/ahead", () => {
    const easyPlan = makePlan({
      weeks: [makeWeek({
        weekNumber: 1,
        startDate: "2026-09-07",
        totalMileage: 40,
        longRunDistance: 14,
        entries: { "2026-09-13": longRun("w1-long", 14, 0, 110) },
      })],
      totalWeeks: 1,
    });
    const report = buildImpactBeacon({
      plan: easyPlan,
      runs: [run("2026-09-08", 20), run("2026-09-10", 18)],
      asOf: "2026-09-28",
    });

    expect(report.beacon).toBeNull();
    expect(impactBeaconLevel(report)).toBe("green");
  });
});

"use client";

// ============================================================
// EnduroLab — Weekly Plan Card
// ============================================================
// Collapsible card showing a single week's schedule with
// daily workouts, mileage totals, and phase indicator.
// Supports client-side workout swapping.
// ============================================================

import React from "react";
import { useState, useEffect, useMemo } from "react";
import { DailyLog, WeeklyPlan, DailyPlan, Workout, WorkoutType, RunnerProfile } from "@/lib/training/models";
import { isWeekFullyLogged } from "@/lib/training/progress-tracker";
import { formatPlanDate } from "@/lib/training/date-utils";
import { RunActivity } from "@/lib/activities/models";
import { summarizeRunScores } from "@/lib/analytics/run-score";
import { RunScoreBadge, RunScoreSummaryBadge } from "./RunScoreDetails";
import { ReportWeekSteps } from "./PhaseStats";
import { summarizeWeeklySteps } from "@/lib/garmin/daily-steps";
import { GarminWorkoutSyncButton } from "./GarminWorkoutSyncButton";
import { SuggestedRoutes } from "./SuggestedRoutes";
import { resizeWorkout } from "@/lib/training/workout-edit";
import { sundayBalance, weeklyMileageTarget } from "@/lib/training/sunday-adjustment";
import { DailyStepsBadge, DailyStepsRefreshNote, WeeklyStepsBadge, localToday, useDailySteps } from "./DailySteps";
import { useUnits } from "@/app/components/units/UnitsProvider";
import {
  formatElevationGain,
  formatPaceForSystem,
  paceUnitSuffix,
  type UnitSystem,
} from "@/lib/units/format";

interface WeeklyPlanCardProps {
  phaseCollapsed?: boolean;
  planId: string;
  isCurrentPlan?: boolean;
  week: WeeklyPlan;
  isExpanded: boolean;
  onToggle: () => void;
  dailyLogs: DailyLog[];
  activities?: RunActivity[];
  onDailyLogSaved: () => void;
  intensityTargetPercents: NonNullable<RunnerProfile["intensityTargetPercents"]>;
  onIntensityTargetChange: (key: keyof NonNullable<RunnerProfile["intensityTargetPercents"]>, value: number, weekNumber?: number) => void;
  highlightCurrentWeek?: boolean;
  focusDate?: string | null;
  onWeekUpdate?: (updatedWeek: WeeklyPlan) => Promise<void> | void;
  onMileageChange: (weekNumber: number, mileage: number) => Promise<void>;
  onActivityClick?: (activityId: string) => void;
}

type IntensityTargetKey = keyof NonNullable<RunnerProfile["intensityTargetPercents"]>;

// Swap targets a runner can choose from
const swapOptions: Array<{ type: WorkoutType; label: string; emoji: string }> = [
  { type: "easy", label: "Easy Run", emoji: "🏃" },
  { type: "recovery", label: "Recovery Run", emoji: "🚶" },
  { type: "cross_training", label: "Cross Training", emoji: "🚴" },
  { type: "strength", label: "Strength", emoji: "💪" },
  { type: "rest", label: "Rest Day", emoji: "😴" },
];

const workoutEmoji: Record<string, string> = {
  easy: "🏃",
  recovery: "🚶",
  threshold: "🔥",
  marathon_pace: "🎯",
  vo2: "⚡",
  long: "🦵",
  progression: "📈",
  strength: "💪",
  cross_training: "🚴",
  rest: "😴",
};

const workoutColor: Record<string, string> = {
  easy: "text-green-600",
  recovery: "text-green-400",
  threshold: "text-amber-600",
  marathon_pace: "text-blue-600",
  vo2: "text-red-600",
  long: "text-purple-600",
  progression: "text-blue-500",
  strength: "text-pink-600",
  cross_training: "text-teal-600",
  rest: "text-gray-400",
};

const dayDisplayOrder: Record<string, number> = {
  Monday: 0,
  Tuesday: 1,
  Wednesday: 2,
  Thursday: 3,
  Friday: 4,
  Saturday: 5,
  Sunday: 6,
};

const phaseDetails: Record<WeeklyPlan["phase"], { shortLabel: string; fullLabel: string }> = {
  base: {
    shortLabel: "Phase 1",
    fullLabel: "Phase 1: Aerobic + Threshold Base",
  },
  marathon_build: {
    shortLabel: "Phase 2",
    fullLabel: "Phase 2: Marathon-Specific Build",
  },
  peak_taper: {
    shortLabel: "Phase 3",
    fullLabel: "Phase 3: Peak + Taper",
  },
};

function formatMiles(distance: number): string {
  return Number.isInteger(distance) ? `${distance}` : `${distance.toFixed(2).replace(/0$/, "")}`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 10) / 10}%`;
}

function toDateKey(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10);
}

function formatMileageValue(distance: number): string {
  return `${distance.toFixed(2).replace(/\.?0+$/, "")} mi`;
}

function formatMileageDelta(distance: number): string {
  if (distance === 0) return "even";
  return `${distance > 0 ? "+" : ""}${distance.toFixed(2).replace(/\.?0+$/, "")} mi`;
}

function formatRunDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
    : `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

interface WeekToDateSummary {
  plannedMileage: number;
  actualMileage: number;
  varianceMileage: number;
  varianceLabel: string;
}

function segmentDistanceLabel(segment: Workout["segments"][number]): string {
  if (!segment.distance) {
    return segment.duration ? `${segment.duration} min` : "";
  }
  if (segment.repetitions && segment.repetitions > 1) {
    return `${segment.repetitions} x ${formatMiles(segment.distance)} mi = ${formatMiles(segment.distance * segment.repetitions)} mi`;
  }
  return `${formatMiles(segment.distance)} mi`;
}

function renderWorkoutSegments(workout: Workout, units: UnitSystem) {
  if (workout.segments.length === 0) return null;

  return (
    <div className="mt-3 space-y-1 rounded-lg bg-gray-50 p-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Workout breakdown</p>
      {workout.segments.map((segment, index) => {
        const distanceLabel = segmentDistanceLabel(segment);
        return (
          <div key={`${workout.id}-segment-${index}`} className="grid gap-1 text-xs text-gray-600 sm:grid-cols-[1fr_auto]">
            <div>
              <span className={`font-medium ${workoutColor[segment.type] ?? "text-gray-700"}`}>
                {segment.description}
              </span>
              {segment.pace && (
                <span className="ml-2 text-gray-400">Pace goal {formatPaceForSystem(segment.pace, units)}{paceUnitSuffix(units)}</span>
              )}
              {segment.power && <span className="ml-2 text-gray-400">Power goal {segment.power} W</span>}
            </div>
            {distanceLabel && <span className="font-semibold text-gray-700">{distanceLabel}</span>}
          </div>
        );
      })}
    </div>
  );
}

const MOBILE_MILEAGE_WHOLE_OPTIONS = Array.from({ length: 41 }, (_, index) => index);
const MOBILE_MILEAGE_FRACTION_OPTIONS = Array.from({ length: 20 }, (_, index) => index * 0.05);

interface RunLogDraft {
  actualMileage: number;
  feelRating: number;
  notes: string;
}

interface RunEditorState {
  title: string;
  totalDistance: number;
  estimatedDuration: number;
  targetDayOfWeek: string;
}

type WorkoutSlot = "workout" | "secondaryWorkout";

interface RunLocation {
  dayIndex: number;
  slot: WorkoutSlot;
}

interface RunEntry {
  runId: string;
  title: string;
  plannedMileage: number;
  plannedWorkoutId: string | null;
  workout: Workout | null;
  log: DailyLog | undefined;
  isAdditionalRun: boolean;
}

function createDefaultRunDraft(plannedMileage: number): RunLogDraft {
  return {
    actualMileage: plannedMileage,
    feelRating: 5,
    notes: "",
  };
}

function workoutToIntensityBucket(workout: Workout | null | undefined): keyof WeeklyPlan["intensityDistribution"] {
  switch (workout?.type) {
    case "threshold":
      return "threshold";
    case "marathon_pace":
      return "marathon";
    case "race":
      return "marathon";
    case "vo2":
      return "vo2";
    default:
      return "easy";
  }
}

function calculateWeekMetrics(days: DailyPlan[]): Pick<WeeklyPlan, "totalMileage" | "longRunDistance" | "intensityDistribution"> {
  const totals = days.reduce(
    (acc, day) => {
      [day.workout, day.secondaryWorkout].forEach((workout) => {
        if (!workout) return;
        const contribution = workout.weeklyMileageContribution ?? 0;
        acc.totalMileage += contribution;
        acc.longRunDistance = Math.max(acc.longRunDistance, workout.type === "long" ? workout.totalDistance : 0);
        acc.intensityDistribution[workoutToIntensityBucket(workout)] += contribution;
      });
      return acc;
    },
    {
      totalMileage: 0,
      longRunDistance: 0,
      intensityDistribution: {
        easy: 0,
        threshold: 0,
        marathon: 0,
        vo2: 0,
      },
    }
  );

  return {
    totalMileage: Math.round(totals.totalMileage * 10) / 10,
    longRunDistance: Math.round(totals.longRunDistance * 10) / 10,
    intensityDistribution: {
      easy: Math.round(totals.intensityDistribution.easy * 10) / 10,
      threshold: Math.round(totals.intensityDistribution.threshold * 10) / 10,
      marathon: Math.round(totals.intensityDistribution.marathon * 10) / 10,
      vo2: Math.round(totals.intensityDistribution.vo2 * 10) / 10,
    },
  };
}

function buildUpdatedWeek(baseWeek: WeeklyPlan, days: DailyPlan[]): WeeklyPlan {
  const metrics = calculateWeekMetrics(days);
  return {
    ...baseWeek,
    days: days.map(day => ({
      ...day,
      plannedMileage: (day.workout?.weeklyMileageContribution ?? 0) + (day.secondaryWorkout?.weeklyMileageContribution ?? 0),
    })),
    ...metrics,
  };
}

function findRunLocation(days: DailyPlan[], runId: string): RunLocation | null {
  for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
    if (days[dayIndex]?.workout?.id === runId) {
      return { dayIndex, slot: "workout" };
    }
    if (days[dayIndex]?.secondaryWorkout?.id === runId) {
      return { dayIndex, slot: "secondaryWorkout" };
    }
  }

  return null;
}

function DailyLogControls({
  draft,
  plannedMileage,
  onDraftChange,
  onSave,
  onCancel,
}: {
  draft: RunLogDraft;
  plannedMileage: number;
  onDraftChange: (patch: Partial<RunLogDraft>) => void;
  onSave: () => void;
  onCancel?: () => void;
}) {
  const [isMobileMileagePickerOpen, setIsMobileMileagePickerOpen] = useState(false);
  const normalizedMileage = Number.isFinite(draft.actualMileage) ? Math.max(0, draft.actualMileage) : 0;
  const wholeMiles = Math.min(40, Math.floor(normalizedMileage));
  const fractionalMiles = Math.round((normalizedMileage - wholeMiles) * 20) / 20;

  const updateMobileMileage = (whole: number, fraction: number): void => {
    const actualMileage = Math.min(40, Math.round((whole + fraction) * 20) / 20);
    onDraftChange({ actualMileage });
  };

  return (
    <div className="grid gap-2 border-t border-gray-100 pt-3 sm:grid-cols-[8rem_8rem_1fr_auto] sm:items-end">
      <div className="block">
        <span className="text-xs font-medium text-gray-500">Actual mi</span>
        <button
          type="button"
          onClick={() => setIsMobileMileagePickerOpen(true)}
          className="mt-1 flex w-full items-center justify-between rounded border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20 sm:hidden"
        >
          <span>{formatMileageValue(normalizedMileage)}</span>
          <span className="text-xs text-gray-400">Set</span>
        </button>
        <input
          type="number"
          min={0}
          max={40}
          step={0.1}
          value={draft.actualMileage}
          onChange={(e) => onDraftChange({ actualMileage: parseFloat(e.target.value) || 0 })}
          className="mt-1 hidden w-full rounded border border-gray-300 px-2 py-1 text-sm focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20 sm:block"
        />
        {isMobileMileagePickerOpen && (
          <div className="fixed inset-0 z-50 flex items-end bg-slate-950/35 sm:hidden">
            <button
              type="button"
              aria-label="Close actual mileage picker"
              className="absolute inset-0"
              onClick={() => setIsMobileMileagePickerOpen(false)}
            />
            <div className="relative w-full rounded-t-3xl bg-white p-4 shadow-2xl">
              <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-slate-200" />
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-gray-900">Actual miles</p>
                  <p className="text-xs text-gray-500">{formatMileageValue(normalizedMileage)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileMileagePickerOpen(false)}
                  className="rounded-full border border-slate-200 px-3 py-1 text-xs font-medium text-slate-600"
                >
                  Done
                </button>
              </div>
              <div className="mt-4 grid grid-cols-[1fr_1fr] gap-3">
                <label className="block">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Whole</span>
                  <select
                    value={wholeMiles}
                    onChange={(e) => updateMobileMileage(parseInt(e.target.value, 10), fractionalMiles)}
                    className="mt-2 h-40 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-base focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20"
                    size={6}
                  >
                    {MOBILE_MILEAGE_WHOLE_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Fraction</span>
                  <select
                    value={fractionalMiles.toFixed(2)}
                    onChange={(e) => updateMobileMileage(wholeMiles, parseFloat(e.target.value))}
                    className="mt-2 h-40 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-base focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20"
                    size={6}
                  >
                    {MOBILE_MILEAGE_FRACTION_OPTIONS.map((value) => (
                      <option key={value.toFixed(2)} value={value.toFixed(2)}>
                        {value === 0 ? ".00" : value.toFixed(2).replace(/^0/, "")}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>
        )}
      </div>
      <label className="block">
        <span className="text-xs font-medium text-gray-500">Feel</span>
        <select
          value={draft.feelRating}
          onChange={(e) => onDraftChange({ feelRating: parseInt(e.target.value) })}
          className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20"
        >
          {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
            <option key={value} value={value}>
              {value}/10
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-xs font-medium text-gray-500">Notes</span>
        <input
          type="text"
          value={draft.notes}
          onChange={(e) => onDraftChange({ notes: e.target.value })}
          placeholder="How did it go?"
          className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20"
        />
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onSave}
          className="rounded bg-enduro-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-enduro-700"
        >
          Log
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
        )}
      </div>
      <p className="text-xs text-gray-400 sm:col-span-4">
        Planned {plannedMileage} mi
      </p>
    </div>
  );
}

export default function WeeklyPlanCard(props: WeeklyPlanCardProps): React.JSX.Element | null {
  const { week, planId, isExpanded, phaseCollapsed } = props;
  const dates = week.days.map((day) => day.date);
  const saved = /^[0-9a-f-]{36}$/i.test(planId);
  const dailySteps = useDailySteps(dates, saved, !phaseCollapsed && isExpanded);
  const report = React.useContext(ReportWeekSteps);
  const summary = saved && report ? summarizeWeeklySteps(dates, dailySteps.totals, localToday()) : null;
  const total = summary?.totalSteps ?? null;
  const partial = summary?.totalDays !== 7 || summary.partial;
  useEffect(() => {
    if (!report || total === null) return;
    report(week.weekNumber, { total, partial });
    return () => report(week.weekNumber, null);
  }, [report, week.weekNumber, total, partial]);
  return phaseCollapsed ? null : <WeekContent {...props} dailySteps={dailySteps} />;
}

function WeekContent({
  dailySteps,
  planId,
  isCurrentPlan,
  week,
  isExpanded,
  onToggle,
  dailyLogs,
  activities = [],
  onDailyLogSaved,
  intensityTargetPercents,
  onIntensityTargetChange,
  highlightCurrentWeek = false,
  focusDate = null,
  onWeekUpdate,
  onMileageChange,
  onActivityClick,
}: WeeklyPlanCardProps & { dailySteps: ReturnType<typeof useDailySteps> }) {
  const { units } = useUnits();
  const [localDays, setLocalDays] = useState<DailyPlan[]>(
    [...week.days].sort((a, b) => dayDisplayOrder[a.dayOfWeek] - dayDisplayOrder[b.dayOfWeek])
  );
  const [runDrafts, setRunDrafts] = useState<Record<string, RunLogDraft>>({});
  const [pendingExtraRuns, setPendingExtraRuns] = useState<Record<string, string[]>>({});
  const [editingRunId, setEditingRunId] = useState<string | null>(null);
  const [runEditors, setRunEditors] = useState<Record<string, RunEditorState>>({});
  const [dayExpansionOverrides, setDayExpansionOverrides] = useState<Record<string, boolean>>({});
  const weeklyTarget = weeklyMileageTarget(week);
  const [mileageDraft, setMileageDraft] = useState(String(weeklyTarget));
  const [isAdjustingMileage, setIsAdjustingMileage] = useState(false);
  const [mileageError, setMileageError] = useState<string | null>(null);
  const orderedDays = useMemo(
    () => [...localDays].sort((a, b) => dayDisplayOrder[a.dayOfWeek] - dayDisplayOrder[b.dayOfWeek]),
    [localDays]
  );
  const weekIsFullyLogged = isWeekFullyLogged(week, dailyLogs);

  useEffect(() => {
    setLocalDays([...week.days].sort((a, b) => dayDisplayOrder[a.dayOfWeek] - dayDisplayOrder[b.dayOfWeek]));
  }, [week.days]);

  useEffect(() => {
    setMileageDraft(String(weeklyTarget));
  }, [weeklyTarget]);

  useEffect(() => {
    setDayExpansionOverrides({});
  }, [week.weekNumber]);

  useEffect(() => {
    if (!weekIsFullyLogged) return;
    setPendingExtraRuns({});
    setEditingRunId(null);
  }, [weekIsFullyLogged]);

  // Listen for swap events from child renders
  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent;
      const { dayOfWeek, workoutType, weekNumber } = customEvent.detail as { dayOfWeek: string; workoutType: WorkoutType; weekNumber: number };
      if (weekNumber !== week.weekNumber || weekIsFullyLogged) return;

      setLocalDays((prev) => {
        let replacement: Workout | null = null;
        switch (workoutType) {
          case "easy":
            replacement = {
              id: `swapped-easy-${dayOfWeek}`,
              type: "easy",
              title: "3 mi Easy Run",
              description: "Steady, conversational-paced run.",
              segments: [],
              totalDistance: 3,
              estimatedDuration: 30,
              weeklyMileageContribution: 3,
              intensityCategory: "easy",
            };
            break;
          case "recovery":
            replacement = {
              id: `swapped-recovery-${dayOfWeek}`,
              type: "recovery",
              title: "2 mi Recovery Run",
              description: "Very relaxed jog to promote recovery.",
              segments: [],
              totalDistance: 2,
              estimatedDuration: 25,
              weeklyMileageContribution: 2,
              intensityCategory: "easy",
            };
            break;
          case "cross_training":
            replacement = {
              id: `swapped-cross-${dayOfWeek}`,
              type: "cross_training",
              title: "45 min Cross Training",
              description: "Low-impact cardio — cycling, swimming, elliptical.",
              segments: [],
              totalDistance: 0,
              estimatedDuration: 45,
              weeklyMileageContribution: 0,
              intensityCategory: "easy",
            };
            break;
          case "strength":
            replacement = {
              id: `swapped-strength-${dayOfWeek}`,
              type: "strength",
              title: "Strength Training (30 min)",
              description: "Single-leg work, core, and hip stability.",
              segments: [],
              totalDistance: 0,
              estimatedDuration: 30,
              weeklyMileageContribution: 0,
              intensityCategory: "moderate",
            };
            break;
          case "rest":
          default:
            replacement = null;
        }

        return prev.map((day) => {
          if (day.dayOfWeek !== dayOfWeek) return day;
          return {
            ...day,
            workout: replacement,
            isRestDay: replacement === null,
            secondaryWorkout: replacement === null ? null : day.secondaryWorkout,
          };
        });
      });
    };

    window.addEventListener("workout-swap", handler);
    return () => window.removeEventListener("workout-swap", handler);
  }, [week.weekNumber, weekIsFullyLogged]);

  const updateRunDraft = (runId: string, plannedMileage: number, patch: Partial<RunLogDraft>) => {
    setRunDrafts((prev) => ({
      ...prev,
      [runId]: {
        ...(prev[runId] ?? createDefaultRunDraft(plannedMileage)),
        ...patch,
      },
    }));
  };

  const resetRunDraft = (runId: string): void => {
    setRunDrafts((prev) => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });
  };

  const addAdditionalRun = (dayOfWeek: string): void => {
    if (weekIsFullyLogged) return;
    const runId = `manual-${dayOfWeek}-${Date.now()}`;
    setPendingExtraRuns((prev) => ({
      ...prev,
      [dayOfWeek]: [...(prev[dayOfWeek] ?? []), runId],
    }));
    updateRunDraft(runId, 0, createDefaultRunDraft(0));
  };

  const cancelAdditionalRun = (dayOfWeek: string, runId: string): void => {
    setPendingExtraRuns((prev) => ({
      ...prev,
      [dayOfWeek]: (prev[dayOfWeek] ?? []).filter((id) => id !== runId),
    }));
    resetRunDraft(runId);
  };

  const saveRunLog = async (day: DailyPlan, entry: RunEntry, draft: RunLogDraft): Promise<void> => {
    if (weekIsFullyLogged) return;
    const log: DailyLog = {
      weekNumber: week.weekNumber,
      date: day.date,
      dayOfWeek: day.dayOfWeek,
      runId: entry.runId,
      plannedWorkoutId: entry.plannedWorkoutId,
      runTitle: entry.title,
      isAdditionalRun: entry.isAdditionalRun,
      actualMileage: draft.actualMileage,
      completed: true,
      feelRating: draft.feelRating,
      notes: draft.notes,
      loggedAt: new Date().toISOString(),
    };
    const response = await fetch(`/api/plan/${planId}/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(log),
    });
    if (!response.ok) return;
    resetRunDraft(entry.runId);
    setPendingExtraRuns((prev) => ({
      ...prev,
      [day.dayOfWeek]: (prev[day.dayOfWeek] ?? []).filter((id) => id !== entry.runId),
    }));
    onDailyLogSaved();
  };

  const removeRunLog = async (day: DailyPlan, runId: string): Promise<void> => {
    if (weekIsFullyLogged) return;
    const params = new URLSearchParams({
      weekNumber: String(week.weekNumber),
      dayOfWeek: day.dayOfWeek,
      runId,
    });
    const response = await fetch(`/api/plan/${planId}/logs?${params.toString()}`, {
      method: "DELETE",
    });
    if (!response.ok) return;
    onDailyLogSaved();
  };

  const initializeRunEditor = (runId: string, workout: Workout, dayOfWeek: string): void => {
    if (weekIsFullyLogged) return;
    setRunEditors((prev) => ({
      ...prev,
      [runId]: prev[runId] ?? {
        title: workout.title,
        totalDistance: workout.totalDistance,
        estimatedDuration: workout.estimatedDuration,
        targetDayOfWeek: dayOfWeek,
      },
    }));
    setEditingRunId((current) => (current === runId ? null : runId));
  };

  const saveRunEdit = async (runId: string): Promise<void> => {
    if (weekIsFullyLogged) return;
    const editor = runEditors[runId];
    if (!editor) return;

    const location = findRunLocation(localDays, runId);
    if (!location) return;

    const sourceDay = localDays[location.dayIndex];
    const existingWorkout = sourceDay[location.slot];
    if (!existingWorkout) return;

    let updatedWorkout: Workout;
    try {
      updatedWorkout = resizeWorkout(existingWorkout, editor.totalDistance, editor.estimatedDuration);
      if (editor.title.trim() && editor.title.trim() !== existingWorkout.title) {
        updatedWorkout = { ...updatedWorkout, title: editor.title.trim() };
      }
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Unable to update workout");
      return;
    }

    const nextDays = localDays.map((day) => ({ ...day }));
    const targetIndex = nextDays.findIndex((day) => day.dayOfWeek === editor.targetDayOfWeek);
    if (targetIndex < 0) return;
    const source = nextDays[location.dayIndex];
    const target = nextDays[targetIndex];
    if (targetIndex === location.dayIndex) {
      // Preserve AM/PM order when resizing a double.
      source[location.slot] = updatedWorkout;
    } else {
      if (target.workout && target.secondaryWorkout) return;
      if (location.slot === "workout") source.workout = source.secondaryWorkout ?? null;
      source.secondaryWorkout = null;
      source.isRestDay = !source.workout;
      if (target.workout) target.secondaryWorkout = updatedWorkout;
      else target.workout = updatedWorkout;
      target.isRestDay = false;
    }

    try {
      const updated = buildUpdatedWeek(week, nextDays);
      if (sourceDay.dayOfWeek === "Sunday" || editor.targetDayOfWeek === "Sunday") updated.sundayAdjustment = "manual";
      if (onWeekUpdate) await onWeekUpdate(updated);
      else setLocalDays(updated.days);
      setEditingRunId(null);
      setRunEditors((prev) => { const next = { ...prev }; delete next[runId]; return next; });
    } catch {
      window.alert("Plan change could not be saved. Try again before syncing to Garmin.");
    }
  };

  const displayedMileage = weeklyTarget !== week.totalMileage ? weeklyTarget : localDays.reduce(
    (sum, day) =>
      sum +
      (day.workout?.weeklyMileageContribution ?? 0) +
      (day.secondaryWorkout?.weeklyMileageContribution ?? 0),
    0
  );
  const calculatedMileage = week.calculatedMileage ?? weeklyTarget;
  const mileageAdjustment = Math.round((weeklyTarget - calculatedMileage) * 100) / 100;
  const phaseDetail = phaseDetails[week.phase];
  const qualityTotals = [
    { label: "T", value: week.intensityDistribution.threshold, className: "bg-amber-50 text-amber-700" },
    { label: "MP", value: week.intensityDistribution.marathon, className: "bg-blue-50 text-blue-700" },
    { label: "VO2", value: week.intensityDistribution.vo2, className: "bg-red-50 text-red-700" },
  ].filter((item) => item.value > 0);
  const intensityRows: Array<{
    key: IntensityTargetKey;
    label: string;
    shortLabel: string;
    actualMiles: number;
    targetMiles: number;
    targetPercent: number;
    className: string;
  }> = [
    {
      key: "marathon",
      label: "Marathon pace",
      shortLabel: "MP",
      actualMiles: week.intensityDistribution.marathon,
      targetMiles: week.intensityTargetDistribution?.marathon ?? 0,
      targetPercent: intensityTargetPercents.marathon,
      className: "bg-blue-50 text-blue-700",
    },
    {
      key: "threshold",
      label: "Threshold / LT",
      shortLabel: "T",
      actualMiles: week.intensityDistribution.threshold,
      targetMiles: week.intensityTargetDistribution?.threshold ?? 0,
      targetPercent: intensityTargetPercents.threshold,
      className: "bg-amber-50 text-amber-700",
    },
    {
      key: "vo2",
      label: "VO2max / Speed",
      shortLabel: "VO2",
      actualMiles: week.intensityDistribution.vo2,
      targetMiles: week.intensityTargetDistribution?.vo2 ?? 0,
      targetPercent: intensityTargetPercents.vo2,
      className: "bg-red-50 text-red-700",
    },
  ];
  const activeIntensityRows = intensityRows.filter((row) => row.targetMiles > 0 || row.actualMiles > 0 || (isExpanded && (row.key === "marathon" || row.key === "threshold" || row.key === "vo2")));
  const weekLogs = dailyLogs.filter((log) => log.weekNumber === week.weekNumber);
  const weekActivities = activities.filter((activity) => activity.weekNumber === week.weekNumber);
  const syncedWorkoutIds = new Set(weekActivities.map((activity) => activity.plannedWorkoutId).filter(Boolean));
  const manualMileage = weekLogs
    .filter((log) => !log.plannedWorkoutId || !syncedWorkoutIds.has(log.plannedWorkoutId))
    .reduce((sum, log) => sum + log.actualMileage, 0);
  const actualMileage =
    weekLogs.length > 0 || weekActivities.length > 0
      ? Math.round((manualMileage + weekActivities.reduce((sum, activity) => sum + activity.distanceMiles, 0)) * 10) / 10
      : null;
  const variancePct =
    actualMileage !== null && displayedMileage > 0
      ? Math.round(((actualMileage - displayedMileage) / displayedMileage) * 100)
      : null;
  const varianceClass =
    variancePct === null
      ? ""
      : Math.abs(variancePct) <= 5
      ? "bg-green-50 text-green-700"
      : variancePct < 0
      ? "bg-amber-50 text-amber-700"
      : "bg-blue-50 text-blue-700";

  // Highlight the current week, next week, and upcoming day markers.
  const today = new Date();
  const todayStr = toDateKey(today);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = toDateKey(tomorrow);
  const nextWeekBoundary = new Date(today);
  nextWeekBoundary.setDate(nextWeekBoundary.getDate() + 7);
  const nextWeekBoundaryStr = toDateKey(nextWeekBoundary);
  const weekEnd = orderedDays.length > 0
    ? orderedDays[orderedDays.length - 1]
      ? toDateKey(orderedDays[orderedDays.length - 1].date)
      : ""
    : "";
  const weekStart = week.startDate ? toDateKey(week.startDate) : "";
  const isCurrentWeek = todayStr >= weekStart && todayStr <= weekEnd;
  const isNextWeek =
    !isCurrentWeek &&
    weekStart > todayStr &&
    weekStart <= nextWeekBoundaryStr;

  const isToday = (dayOfWeek: string): boolean => {
    const day = orderedDays.find((d) => d.dayOfWeek === dayOfWeek);
    if (!day) return false;
    return day.date ? toDateKey(day.date) === todayStr : false;
  };

  const isTomorrow = (dayOfWeek: string): boolean => {
    const day = orderedDays.find((d) => d.dayOfWeek === dayOfWeek);
    if (!day) return false;
    return day.date ? toDateKey(day.date) === tomorrowStr : false;
  };

  const buildRunEntries = (day: DailyPlan): RunEntry[] => {
    const dayLogs = dailyLogs.filter(
      (entry) => entry.weekNumber === week.weekNumber && entry.dayOfWeek === day.dayOfWeek
    );
    const plannedEntries: RunEntry[] = [day.workout, day.secondaryWorkout]
      .filter((workout): workout is Workout => Boolean(workout))
      .map((workout) => ({
        runId: workout.id,
        title: workout.title,
        plannedMileage: workout.weeklyMileageContribution ?? 0,
        plannedWorkoutId: workout.id,
        workout,
        log: dayLogs.find((entry) => entry.runId === workout.id),
        isAdditionalRun: false,
      }));

    const additionalEntries: RunEntry[] = dayLogs
      .filter((entry) => entry.isAdditionalRun)
      .map((entry) => ({
        runId: entry.runId,
        title: entry.runTitle ?? "Actual run",
        plannedMileage: 0,
        plannedWorkoutId: null,
        workout: null,
        log: entry,
        isAdditionalRun: true,
      }));

    const pendingEntries: RunEntry[] = (pendingExtraRuns[day.dayOfWeek] ?? [])
      .filter((runId) => !additionalEntries.some((entry) => entry.runId === runId))
      .map((runId) => ({
        runId,
        title: "Actual run",
        plannedMileage: 0,
        plannedWorkoutId: null,
        workout: null,
        log: undefined,
        isAdditionalRun: true,
      }));

    return [...plannedEntries, ...additionalEntries, ...pendingEntries];
  };

  const getDayKey = (day: DailyPlan): string => toDateKey(day.date);

  const getDayLogs = (day: DailyPlan): DailyLog[] =>
    dailyLogs.filter((entry) => entry.weekNumber === week.weekNumber && entry.dayOfWeek === day.dayOfWeek);

  const isDayFullyLogged = (day: DailyPlan): boolean => {
    const dayLogs = getDayLogs(day);
    const completedRunIds = new Set(
      dayLogs
        .filter((entry) => entry.completed)
        .map((entry) => entry.plannedWorkoutId ?? entry.runId)
    );
    const plannedWorkoutIds = [day.workout?.id, day.secondaryWorkout?.id].filter(
      (id): id is string => Boolean(id)
    );

    if (plannedWorkoutIds.length === 0) {
      return dayLogs.some((entry) => entry.completed);
    }

    return plannedWorkoutIds.every((runId) => completedRunIds.has(runId));
  };

  const latestCompletedLog = useMemo(() => {
    const completedLogs = dailyLogs.filter((entry) => entry.completed);
    if (completedLogs.length === 0) return null;

    return completedLogs.reduce((latest, entry) => {
      const entryTimestamp = new Date(entry.loggedAt).getTime();
      const latestTimestamp = latest ? new Date(latest.loggedAt).getTime() : -Infinity;
      return entryTimestamp > latestTimestamp ? entry : latest;
    }, completedLogs[0]);
  }, [dailyLogs]);

  const latestLoggedRunId = latestCompletedLog?.runId ?? null;
  const latestLoggedDayKey = latestCompletedLog?.date ? toDateKey(latestCompletedLog.date) : null;

  const getWeekToDateSummaryForRun = (targetDay: DailyPlan, targetRunId: string): WeekToDateSummary | null => {
    let plannedMileage = 0;
    let actualMileage = 0;
    let foundTargetRun = false;

    for (const candidateDay of orderedDays) {
      const candidateRunEntries = buildRunEntries(candidateDay);

      for (const entry of candidateRunEntries) {
        plannedMileage += entry.plannedMileage;
        actualMileage += entry.log?.actualMileage ?? 0;

        if (candidateDay.dayOfWeek === targetDay.dayOfWeek && entry.runId === targetRunId) {
          foundTargetRun = true;
          break;
        }
      }

      if (foundTargetRun) break;
    }

    if (!foundTargetRun) return null;

    return {
      plannedMileage: Math.round(plannedMileage * 10) / 10,
      actualMileage: Math.round(actualMileage * 10) / 10,
      ...(sundayBalance(week, weekLogs) ?? {
        varianceMileage: Math.round((actualMileage - plannedMileage) * 10) / 10,
        varianceLabel: "WTD variance",
      }),
    };
  };

  const toggleDayExpansion = (dayKey: string, currentlyExpanded: boolean): void => {
    setDayExpansionOverrides((prev) => ({
      ...prev,
      [dayKey]: !currentlyExpanded,
    }));
  };

  const submitMileageAdjustment = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const targetMileage = Number(mileageDraft);
    if (!Number.isFinite(targetMileage) || targetMileage < 5 || targetMileage > 120) {
      setMileageError("Enter a weekly total between 5 and 120 miles.");
      return;
    }

    const roundedMileage = Math.round(targetMileage * 4) / 4;
    if (roundedMileage === weeklyTarget) {
      setMileageDraft(String(weeklyTarget));
      return;
    }

    setMileageError(null);
    setIsAdjustingMileage(true);
    try {
      await onMileageChange(week.weekNumber, roundedMileage);
    } catch {
      setMileageError("Unable to recalculate this week. Please try again.");
    } finally {
      setIsAdjustingMileage(false);
    }
  };

  return (
    <div
      data-current-week-card={highlightCurrentWeek ? "true" : undefined}
      className={`scroll-mt-24 overflow-hidden rounded-xl border shadow-sm ${
      isCurrentWeek
        ? "border-green-300 bg-green-50/30"
        : isNextWeek
        ? "border-sky-300 bg-sky-50/30"
        : "border-gray-200 bg-white"
    }`}
    >
      {/* Header */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isExpanded}
        className="flex w-full items-center justify-between gap-4 p-4 text-left hover:bg-gray-50"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-1 text-xs font-bold ${
              week.isDownWeek ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-700"
            }`}>
              Week {week.weekNumber}
            </span>
            {isCurrentWeek && (
              <span className="rounded-full bg-green-600 px-2 py-1 text-xs font-bold text-white">
                Current Week
              </span>
            )}
            {isNextWeek && (
              <span className="rounded-full bg-sky-600 px-2 py-1 text-xs font-bold text-white">
                Next Week
              </span>
            )}
            <span className="text-sm font-medium text-gray-800">
              Starts {formatPlanDate(week.startDate)}
            </span>
            <span className="text-xs font-semibold text-enduro-700">{phaseDetail.shortLabel}</span>
            {week.isDownWeek && (
              <span className="text-xs text-green-600">Recovery Week</span>
            )}
            {weekIsFullyLogged && (
              <span className="rounded-full bg-slate-700 px-2 py-1 text-xs font-bold text-white">Locked</span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600">
            <span className="font-medium">
              {formatMiles(displayedMileage)} mi total
            </span>
            {mileageAdjustment !== 0 && (
              <span className={`rounded px-2 py-1 font-medium ${
                mileageAdjustment < 0 ? "bg-amber-50 text-amber-700" : "bg-blue-50 text-blue-700"
              }`}>
                {mileageAdjustment > 0 ? "+" : ""}{formatMiles(mileageAdjustment)} mi adjusted
              </span>
            )}
            <span>Long {formatMiles(week.longRunDistance)} mi</span>
            <WeeklyStepsBadge dates={week.days.map((day) => day.date)} totals={dailySteps.totals} />
            <span className="rounded bg-green-50 px-2 py-1 text-green-700">
              Easy {formatMiles(week.intensityDistribution.easy)} mi
            </span>
            {qualityTotals.map((item) => (
              <span key={item.label} className={`rounded px-2 py-1 ${item.className}`}>
                {item.label} {formatMiles(item.value)} mi
              </span>
            ))}
            {actualMileage !== null && variancePct !== null && (
              <span className={`rounded px-2 py-1 ${varianceClass}`}>
                Actual {formatMiles(actualMileage)} mi ({variancePct > 0 ? "+" : ""}{variancePct}%)
              </span>
            )}
          </div>
        </div>
        {activeIntensityRows.length > 0 && (
          <div className="hidden shrink-0 flex-col items-end gap-1 md:flex">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">At target</span>
            <div className="flex flex-wrap justify-end gap-1">
              {activeIntensityRows.filter(r => r.targetMiles > 0 || r.actualMiles > 0).map((row) => (
                <span key={row.key} className={`rounded px-2 py-1 text-xs ${row.className}`}>
                  {row.shortLabel} {formatMiles(row.actualMiles)} / {formatMiles(row.targetMiles)} mi
                </span>
              ))}
            </div>
          </div>
        )}
        <span className={`text-gray-400 transition-transform ${isExpanded ? "rotate-180" : ""}`}>▼</span>
      </button>

      <div className="px-4 pb-3">
        <RunScoreSummaryBadge label={`Week ${week.weekNumber}`} summary={summarizeRunScores(weekActivities)} />
      </div>

      {/* Expanded content */}
      {isExpanded && (
        <div className="border-t border-gray-100 px-4 pb-4">
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500" role="status">
            {dailySteps.loading && <span>Loading Garmin daily steps…</span>}
            {dailySteps.error && <><span>{dailySteps.error}</span><button type="button" className="underline" onClick={dailySteps.refresh}>Retry steps</button></>}
            {!dailySteps.loading && !dailySteps.error && Object.keys(dailySteps.totals).length > 0 && (
              <>
                <button type="button" className="underline" onClick={dailySteps.refresh}>Refresh daily steps</button>
                <DailyStepsRefreshNote />
              </>
            )}
          </div>
          <form
            onSubmit={submitMileageAdjustment}
            className="mt-4 rounded-xl border border-enduro-200 bg-enduro-50 p-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <label htmlFor={`week-${week.weekNumber}-mileage`} className="text-sm font-semibold text-gray-900">
                  Weekly mileage target
                </label>
                <p className="mt-1 text-xs text-gray-600">
                  Change the total and the week&apos;s runs, long run, and intensity mileage will recalculate.
                </p>
                <p className="mt-2 text-xs font-medium text-gray-700">
                  Calculated plan: {formatMiles(calculatedMileage)} mi
                  {mileageAdjustment !== 0 && (
                    <span className={mileageAdjustment < 0 ? "text-amber-700" : "text-blue-700"}>
                      {" "}&middot; Adjustment: {mileageAdjustment > 0 ? "+" : ""}{formatMiles(mileageAdjustment)} mi
                    </span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <input
                    id={`week-${week.weekNumber}-mileage`}
                    type="number"
                    min={5}
                    max={120}
                    step={0.25}
                    value={mileageDraft}
                    disabled={weekIsFullyLogged || isAdjustingMileage}
                    onChange={(event) => {
                      setMileageDraft(event.target.value);
                      setMileageError(null);
                    }}
                    className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 pr-9 text-right text-sm font-semibold text-gray-900 focus:border-enduro-500 focus:outline-none focus:ring-2 focus:ring-enduro-500/20 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-gray-500">mi</span>
                </div>
                <button
                  type="submit"
                  disabled={
                    weekIsFullyLogged ||
                    isAdjustingMileage ||
                    Math.round(Number(mileageDraft) * 4) / 4 === weeklyTarget
                  }
                  className="rounded-lg bg-enduro-600 px-4 py-2 text-sm font-semibold text-white hover:bg-enduro-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isAdjustingMileage ? "Recalculating..." : "Recalculate week"}
                </button>
              </div>
            </div>
            {weekIsFullyLogged && (
              <p className="mt-2 text-xs font-medium text-slate-600">Completed weeks are locked and cannot be recalculated.</p>
            )}
            {mileageError && <p className="mt-2 text-xs font-medium text-red-600">{mileageError}</p>}
          </form>

          {/* Phase badge */}
          <div className="mt-3 mb-2">
            <span className="rounded-full bg-enduro-100 px-2 py-1 text-xs font-medium text-enduro-700">
              {phaseDetail.fullLabel}
            </span>
          </div>

          {activeIntensityRows.length > 0 && (
            <div className="my-3 grid grid-cols-2 gap-2 rounded-lg border border-gray-100 bg-gray-50 p-3 md:grid-cols-3">
              {activeIntensityRows.map((row) => {
                const actualPercent = week.totalMileage > 0 ? (row.actualMiles / week.totalMileage) * 100 : 0;
                const targetMileage = (week.totalMileage * row.targetPercent) / 100;

                return (
                  <label key={row.key} className="block rounded-lg bg-white p-3 shadow-sm">
                    <span className="text-xs font-semibold leading-tight text-gray-700">{row.label}</span>
                    <div className="mt-2 space-y-1 text-[11px] leading-tight text-gray-500">
                      <div>
                        <span className="block font-semibold uppercase tracking-wide text-gray-400">Actual</span>
                        <span className="block">{formatPercent(actualPercent)} ({formatMiles(row.actualMiles)} mi)</span>
                      </div>
                      <div>
                        <span className="block font-semibold uppercase tracking-wide text-gray-400">Target</span>
                        <span className="block">{formatPercent(row.targetPercent)} ({formatMiles(targetMileage)} mi)</span>
                      </div>
                    </div>
                    <input
                      key={`${week.weekNumber}-${row.key}-${actualPercent}`}
                      type="number"
                      min={0}
                      max={30}
                      step={0.5}
                      disabled={weekIsFullyLogged}
                      defaultValue={Math.round(actualPercent * 2) / 2}
                      onBlur={(e) => onIntensityTargetChange(row.key, Number(e.target.value), week.weekNumber)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
                      className="mt-2 w-full rounded border border-gray-300 px-2 py-1 text-sm disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20"
                    />
                  </label>
                );
              })}
            </div>
          )}

          {/* Days — apply swaps */}
          <div className="space-y-3 pt-3">
            {orderedDays.map((day) => {
              const runEntries = buildRunEntries(day);
              const dayActivities = activities.filter((activity) => activity.localDate === day.date.slice(0, 10));
              const daySyncedWorkoutIds = new Set(dayActivities.map((activity) => activity.plannedWorkoutId).filter(Boolean));
              const dayManualMileage = runEntries
                .filter((entry) => !entry.plannedWorkoutId || !daySyncedWorkoutIds.has(entry.plannedWorkoutId))
                .reduce((sum, entry) => sum + (entry.log?.actualMileage ?? 0), 0);
              const dayActualMileage = dayManualMileage + dayActivities.reduce((sum, activity) => sum + activity.distanceMiles, 0);
              const dayPlannedMileage = (day.workout?.weeklyMileageContribution ?? 0) + (day.secondaryWorkout?.weeklyMileageContribution ?? 0);
              const dayKey = getDayKey(day);
              const dayIsFullyLogged = isDayFullyLogged(day);
              const dayHasActuals = runEntries.some((entry) => Boolean(entry.log));
              const dayIsExpanded = dayExpansionOverrides[dayKey] ?? !dayIsFullyLogged;
              const latestLoggedRunOnThisDay = runEntries.find((entry) => entry.runId === latestLoggedRunId) ?? null;
              const collapsedWeekToDateSummary =
                !dayIsExpanded && dayIsFullyLogged && latestLoggedDayKey === dayKey && latestLoggedRunOnThisDay
                  ? getWeekToDateSummaryForRun(day, latestLoggedRunOnThisDay.runId)
                  : null;
              const availableTargetDays = orderedDays
                .filter((candidate) => {
                  const candidateHasActuals = dailyLogs.some(
                    (log) => log.weekNumber === week.weekNumber &&
                      (toDateKey(log.date) === toDateKey(candidate.date) || log.dayOfWeek === candidate.dayOfWeek)
                  );
                  if (candidateHasActuals) return false;
                  if (candidate.dayOfWeek === day.dayOfWeek) return true;
                  const occupiedSlots = [candidate.workout, candidate.secondaryWorkout].filter(Boolean).length;
                  return occupiedSlots < 2;
                })
                .map((candidate) => candidate.dayOfWeek);

              return (
                <div
                  key={day.dayOfWeek}
                  data-current-day={isToday(day.dayOfWeek) ? "true" : undefined}
                  data-current-week={highlightCurrentWeek ? "true" : undefined}
                  data-focus-day={Boolean(focusDate && toDateKey(day.date) === focusDate) ? "true" : undefined}
                  className="grid scroll-mt-24 gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-slate-100 lg:grid-cols-[6.5rem_1fr]"
                >
                  <button
                    type="button"
                    onClick={() => toggleDayExpansion(dayKey, dayIsExpanded)}
                    className={`lg:col-span-2 flex w-full items-start justify-between gap-3 rounded-xl border px-3 py-3 text-left transition hover:border-slate-300 hover:bg-slate-50 ${
                      dayIsFullyLogged ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isToday(day.dayOfWeek) && (
                          <span className="rounded-full bg-green-600 px-2 py-0.5 text-[10px] font-bold text-white">
                            Today
                          </span>
                        )}
                        {isTomorrow(day.dayOfWeek) && (
                          <span className="rounded-full bg-sky-600 px-2 py-0.5 text-[10px] font-bold text-white">
                            Tomorrow
                          </span>
                        )}
                        {dayIsFullyLogged && (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                            Logged
                          </span>
                        )}
                        {dayHasActuals && !dayIsFullyLogged && (
                          <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">
                            Plan fixed
                          </span>
                        )}
                        <span className="text-sm font-semibold text-slate-900">
                          {day.dayOfWeek}
                        </span>
                        <span className="text-xs text-slate-500">{formatPlanDate(day.date)}</span>
                        <DailyStepsBadge steps={dailySteps.totals[day.date.slice(0, 10)]} today={day.date.slice(0, 10) === localToday()} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span className="rounded bg-slate-100 px-2 py-1">
                          Planned {formatMiles(dayPlannedMileage)} mi
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-1">
                          Actual {formatMiles(dayActualMileage)} mi
                        </span>
                        {dayActivities.map((activity) => <RunScoreBadge key={activity.id} score={activity.runScore} />)}
                        {collapsedWeekToDateSummary && (
                          <>
                            <span className="rounded bg-blue-50 px-2 py-1 text-blue-700">
                              WTD plan {formatMiles(collapsedWeekToDateSummary.plannedMileage)} mi
                            </span>
                            <span className="rounded bg-blue-50 px-2 py-1 text-blue-700">
                              WTD actual {formatMiles(collapsedWeekToDateSummary.actualMileage)} mi
                            </span>
                            <span className={`rounded px-2 py-1 ${collapsedWeekToDateSummary.varianceMileage === 0 ? "bg-slate-100 text-slate-700" : collapsedWeekToDateSummary.varianceMileage > 0 ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>
                              {collapsedWeekToDateSummary.varianceLabel} {formatMileageDelta(collapsedWeekToDateSummary.varianceMileage)}
                            </span>
                            <span className="rounded bg-indigo-50 px-2 py-1 text-indigo-700">
                              Miles to go {formatMiles(Math.max(0, displayedMileage - (actualMileage ?? 0)))} mi
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <span className={`shrink-0 text-gray-400 transition-transform ${dayIsExpanded ? "rotate-180" : ""}`}>▼</span>
                  </button>
                  {dayIsExpanded && (
                    <div className="lg:col-span-2 space-y-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
                      {runEntries.length === 0 ? (
                        <p className="text-sm text-gray-400">Rest</p>
                      ) : (
                        runEntries.map((entry, index) => {
                        const actualMileage = entry.log?.actualMileage ?? 0;
                        const syncedActivity = entry.plannedWorkoutId
                          ? activities.find((activity) =>
                              activity.planId === planId
                              && activity.weekNumber === week.weekNumber
                              && activity.dayOfWeek === day.dayOfWeek
                              && activity.plannedWorkoutId === entry.plannedWorkoutId
                            )
                          : entry.log?.mergedActivityId ? activities.find((activity) => activity.id === entry.log?.mergedActivityId) : undefined;
                        const canViewRunMap = Boolean(
                          onActivityClick && syncedActivity
                        );
                        const defaultActualMileage = syncedActivity?.distanceMiles ?? entry.plannedMileage;
                        const draft = runDrafts[entry.runId] ?? createDefaultRunDraft(defaultActualMileage);
                        const isLastEntry = index === runEntries.length - 1;
                        const showWeekToDateSummary =
                          entry.log?.completed &&
                          entry.runId === latestLoggedRunId &&
                          (!dayIsFullyLogged || dayIsExpanded);
                        const weekToDateSummary = showWeekToDateSummary
                          ? getWeekToDateSummaryForRun(day, entry.runId)
                          : null;
                        const editor = entry.workout
                          ? (runEditors[entry.runId] ?? {
                              title: entry.workout.title,
                              totalDistance: entry.workout.totalDistance,
                              estimatedDuration: entry.workout.estimatedDuration,
                              targetDayOfWeek: day.dayOfWeek,
                            })
                          : null;

                        return (
                          <div
                            key={entry.runId}
                            className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <button
                                type="button"
                                disabled={!entry.workout || dayHasActuals || weekIsFullyLogged}
                                onClick={() => entry.workout && initializeRunEditor(entry.runId, entry.workout, day.dayOfWeek)}
                                className={`min-w-0 flex-1 text-left ${entry.workout ? "cursor-pointer" : "cursor-default"}`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="text-lg">{entry.workout ? workoutEmoji[entry.workout.type] ?? "🏃" : "➕"}</span>
                                  <div className="min-w-0">
                                    <p className={`truncate text-sm font-medium ${entry.workout ? workoutColor[entry.workout.type] ?? "text-gray-700" : "text-gray-700"}`}>
                                      {entry.title}
                                    </p>
                                    <p className="text-xs text-gray-500">
                                      Planned {formatMiles(entry.plannedMileage)} mi
                                      {syncedActivity
                                        ? ` · Garmin ${formatMiles(syncedActivity.distanceMiles)} mi`
                                        : entry.log ? ` · Actual ${formatMiles(actualMileage)} mi` : ""}
                                    </p>
                                  </div>
                                </div>
                              </button>
                              {entry.workout && (
                                <select
                                  defaultValue=""
                                  aria-label={`Swap workout for ${day.dayOfWeek}`}
                                  disabled={dayHasActuals || weekIsFullyLogged}
                                  className="rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-600 focus:border-enduro-500 focus:outline-none focus:ring-1 focus:ring-enduro-500/20"
                                  onChange={(e) => {
                                    const selectedType = e.target.value as WorkoutType;
                                    if (!selectedType) return;
                                    window.dispatchEvent(
                                      new CustomEvent("workout-swap", {
                                        detail: { dayOfWeek: day.dayOfWeek, workoutType: selectedType, weekNumber: week.weekNumber },
                                      })
                                    );
                                  }}
                                >
                                  <option value="" disabled>↻ Swap</option>
                                  {swapOptions.map((opt) => (
                                    <option key={opt.type} value={opt.type}>
                                      {opt.emoji} {opt.label}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>

                            {entry.workout && (
                              <>
                                <p className="mt-2 text-xs text-gray-500">
                                  {entry.workout.totalDistance > 0 ? `${entry.workout.totalDistance} mi · ` : ""}
                                  {Math.floor(entry.workout.estimatedDuration / 60)}h {entry.workout.estimatedDuration % 60}min
                                </p>
                                {renderWorkoutSegments(entry.workout, units)}
                                {isCurrentPlan && day.date && toDateKey(day.date) >= todayStr &&
                                  entry.workout.type !== "race" && entry.workout.totalDistance > 0 &&
                                  !syncedActivity && !entry.log?.completed && editingRunId !== entry.runId && (
                                  <SuggestedRoutes key={`${planId}:${day.date}:${entry.workout.id}:${entry.workout.totalDistance}`}
                                    planId={planId} date={toDateKey(day.date)} workoutId={entry.workout.id}
                                    miles={entry.workout.totalDistance} units={units} />
                                )}
                                <GarminWorkoutSyncButton planId={planId} date={day.date} workout={entry.workout}
                                  disabled={editingRunId === entry.runId} />
                              </>
                            )}

                            {syncedActivity && (
                              <div
                                className={`mt-3 rounded-lg border border-sky-100 bg-sky-50 p-3 ${canViewRunMap ? "cursor-pointer hover:border-sky-300 hover:bg-sky-100/70 transition-colors" : ""}`}
                                role={canViewRunMap ? "button" : undefined}
                                tabIndex={canViewRunMap ? 0 : undefined}
                                onClick={canViewRunMap ? () => onActivityClick?.(syncedActivity.id) : undefined}
                                onKeyDown={canViewRunMap
                                  ? (event) => {
                                      if (event.key === "Enter" || event.key === " ") {
                                        event.preventDefault();
                                        onActivityClick?.(syncedActivity.id);
                                      }
                                    }
                                  : undefined}
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-full bg-sky-950 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Garmin synced</span>
                                  <span className="text-xs font-semibold text-sky-950">{syncedActivity.activityName}</span>
                                  <RunScoreBadge score={syncedActivity.runScore} />
                                  <span className="text-[10px] uppercase tracking-wide text-sky-700">{syncedActivity.matchConfidence} match</span>
                                </div>
                                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-sky-900">
                                  <span>{formatMiles(syncedActivity.distanceMiles)} mi</span>
                                  <span>{formatRunDuration(syncedActivity.durationSeconds)}</span>
                                  {syncedActivity.averagePaceMinutesPerMile && <span>{formatPaceForSystem(syncedActivity.averagePaceMinutesPerMile, units)}{paceUnitSuffix(units)}</span>}
                                  {syncedActivity.averageHeartRate && <span>{syncedActivity.averageHeartRate} bpm avg</span>}
                                  {syncedActivity.averagePower && <span>{syncedActivity.averagePower} W avg</span>}
                                  {syncedActivity.elevationGainMeters !== null && <span>{formatElevationGain(syncedActivity.elevationGainMeters, units)} gain</span>}
                                </div>
                                {canViewRunMap && (
                                  <p className="mt-2 text-[11px] font-medium text-sky-800">
                                    View run details →
                                  </p>
                                )}
                              </div>
                            )}

                            {!weekIsFullyLogged && editingRunId === entry.runId && entry.workout && editor && (
                              <div className="mt-3 grid gap-2 rounded-lg border border-enduro-100 bg-enduro-50 p-3 sm:grid-cols-2">
                                <label className="block sm:col-span-2">
                                  <span className="text-xs font-medium text-gray-600">Title</span>
                                  <input
                                    type="text"
                                    value={editor.title}
                                    onChange={(e) =>
                                      setRunEditors((prev) => ({
                                        ...prev,
                                        [entry.runId]: { ...editor, title: e.target.value },
                                      }))
                                    }
                                    className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm"
                                  />
                                </label>
                                <label className="block">
                                  <span className="text-xs font-medium text-gray-600">Distance</span>
                                  <input
                                    type="number"
                                    min={0}
                                    step={0.1}
                                    value={editor.totalDistance}
                                    onChange={(e) =>
                                      setRunEditors((prev) => ({
                                        ...prev,
                                        [entry.runId]: { ...editor, totalDistance: Number(e.target.value) || 0 },
                                      }))
                                    }
                                    className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm"
                                  />
                                </label>
                                <label className="block">
                                  <span className="text-xs font-medium text-gray-600">Duration (min; converts steps to time)</span>
                                  <input
                                    type="number"
                                    min={0}
                                    step={5}
                                    value={editor.estimatedDuration}
                                    onChange={(e) =>
                                      setRunEditors((prev) => ({
                                        ...prev,
                                        [entry.runId]: { ...editor, estimatedDuration: Number(e.target.value) || 0 },
                                      }))
                                    }
                                    className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm"
                                  />
                                </label>
                                <p className="text-xs text-gray-500 sm:col-span-2">Change distance or duration one at a time. All steps and recoveries scale together; pace and power targets stay fixed.</p>
                                <label className="block sm:col-span-2">
                                  <span className="text-xs font-medium text-gray-600">Shift to day</span>
                                  <select
                                    value={editor.targetDayOfWeek}
                                    onChange={(e) =>
                                      setRunEditors((prev) => ({
                                        ...prev,
                                        [entry.runId]: { ...editor, targetDayOfWeek: e.target.value },
                                      }))
                                    }
                                    className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-sm"
                                  >
                                    {availableTargetDays.map((dayOption) => (
                                      <option key={dayOption} value={dayOption}>
                                        {dayOption}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <div className="flex gap-2 sm:col-span-2">
                                  <button
                                    type="button"
                                    onClick={() => saveRunEdit(entry.runId)}
                                    className="rounded bg-enduro-600 px-3 py-1.5 text-xs font-medium text-white"
                                  >
                                    Save plan change
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingRunId(null)}
                                    className="rounded border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}

                            {entry.log ? (
                              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 text-xs text-gray-600">
                                <span className="rounded bg-green-50 px-2 py-1 text-green-700">
                                  Actual {formatMiles(entry.log.actualMileage)} mi
                                </span>
                                {entry.log.garminValidationStatus === "validated" && (
                                  <span className="rounded bg-sky-50 px-2 py-1 text-sky-700">Garmin validated</span>
                                )}
                                {entry.log.garminValidationStatus === "variance" && (
                                  <span className="rounded bg-amber-50 px-2 py-1 text-amber-700">
                                    Garmin variance {formatMileageDelta(entry.log.garminVariance ?? 0)} mi
                                  </span>
                                )}
                                <span>Feel {entry.log.feelRating}/10</span>
                                {entry.log.notes && <span className="text-gray-500">{entry.log.notes}</span>}
                                {weekToDateSummary && (
                                  <>
                                    <span className="rounded bg-blue-50 px-2 py-1 text-blue-700">
                                      WTD plan {formatMiles(weekToDateSummary.plannedMileage)} mi
                                    </span>
                                    <span className="rounded bg-blue-50 px-2 py-1 text-blue-700">
                                      WTD actual {formatMiles(weekToDateSummary.actualMileage)} mi
                                    </span>
                                    <span className={`rounded px-2 py-1 ${weekToDateSummary.varianceMileage === 0 ? "bg-slate-100 text-slate-700" : weekToDateSummary.varianceMileage > 0 ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>
                                      {weekToDateSummary.varianceLabel} {formatMileageDelta(weekToDateSummary.varianceMileage)}
                                    </span>
                                    <span className="rounded bg-indigo-50 px-2 py-1 text-indigo-700">
                                      Miles to go {formatMiles(Math.max(0, displayedMileage - (actualMileage ?? 0)))} mi
                                    </span>
                                  </>
                                )}
                                {!weekIsFullyLogged && (
                                  <button
                                    type="button"
                                    onClick={() => removeRunLog(day, entry.runId)}
                                    className="rounded border border-red-200 bg-white px-2 py-1 font-medium text-red-600 hover:bg-red-50"
                                  >
                                    Remove
                                  </button>
                                )}
                                {isLastEntry && !weekIsFullyLogged && (
                                  <button
                                    type="button"
                                    onClick={() => addAdditionalRun(day.dayOfWeek)}
                                    className="rounded border border-enduro-200 bg-enduro-50 px-2 py-1 font-medium text-enduro-700 hover:bg-enduro-100"
                                  >
                                    Add actual run
                                  </button>
                                )}
                              </div>
                            ) : weekIsFullyLogged ? (
                              <p className="mt-3 border-t border-gray-100 pt-3 text-xs font-medium text-slate-500">
                                Week locked
                              </p>
                            ) : (
                              <div className="mt-3">
                                <DailyLogControls
                                  draft={draft}
                                  plannedMileage={entry.plannedMileage}
                                  onDraftChange={(patch) => updateRunDraft(entry.runId, defaultActualMileage, patch)}
                                  onSave={() => saveRunLog(day, entry, draft)}
                                  onCancel={entry.isAdditionalRun ? () => cancelAdditionalRun(day.dayOfWeek, entry.runId) : undefined}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })
                      )}
                      {dayActivities.filter((activity) => !runEntries.some((entry) =>
                        (activity.plannedWorkoutId !== null && entry.plannedWorkoutId === activity.plannedWorkoutId)
                        || entry.log?.mergedActivityId === activity.id
                      )).map((activity) => (
                        <button key={activity.id} type="button" onClick={() => onActivityClick?.(activity.id)}
                          className="flex w-full flex-wrap items-center gap-3 rounded-lg border border-sky-100 bg-sky-50 p-3 text-left text-xs text-sky-900">
                          <span className="font-semibold">{activity.activityName}</span><span>{formatMiles(activity.distanceMiles)} mi</span>
                          <RunScoreBadge score={activity.runScore} /><span className="ml-auto">View run details →</span>
                        </button>
                      ))}
                      {!weekIsFullyLogged && !runEntries.some((entry) => entry.isAdditionalRun && !entry.log) && !runEntries.some((entry) => entry.log) && (
                        <button
                          type="button"
                          onClick={() => addAdditionalRun(day.dayOfWeek)}
                          className="rounded border border-enduro-200 bg-enduro-50 px-3 py-2 text-xs font-medium text-enduro-700 hover:bg-enduro-100"
                        >
                          Add actual run
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Intensity breakdown */}
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-gray-500">
            <span className="rounded bg-green-50 px-2 py-1">
              Easy: {formatMiles(week.intensityDistribution.easy)} mi
            </span>
            {intensityRows.map((row) => (
              <span key={row.key} className={`rounded px-2 py-1 ${row.className}`}>
                {row.shortLabel}: {formatMiles(row.actualMiles)} mi at target {formatMiles(row.targetMiles)} mi
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Phase averages share the week cards' private step reads and refreshes. */
"use client";
import React, { createContext, useCallback, useState } from "react";
import type { RunActivity } from "@/lib/activities/models";
import { summarizeRunScores } from "@/lib/analytics/run-score";
import { formatPaceWithUnit } from "@/lib/units/format";
import { useUnits } from "../units/UnitsProvider";
import { RunScoreSummaryBadge } from "./RunScoreDetails";

interface WeekSteps {
  total: number;
  partial: boolean;
}

export const ReportWeekSteps = createContext<((week: number, steps: WeekSteps | null) => void) | null>(null);

export function PhaseStats({ label, activities, children }: {
  label: string;
  activities: Pick<RunActivity, "distanceMiles" | "durationSeconds" | "averageHeartRate" | "runScore" | "excludedFromAnalytics">[];
  children: React.ReactNode;
}): React.JSX.Element {
  const { units } = useUnits();
  const [weekly, setWeekly] = useState<Record<number, WeekSteps>>({});
  const report = useCallback((week: number, steps: WeekSteps | null) => {
    setWeekly((current) => {
      if ((current[week] ?? null) === steps) return current;
      const next = { ...current };
      if (steps === null) delete next[week];
      else next[week] = steps;
      return next;
    });
  }, []);
  const totals = Object.values(weekly);
  const partial = totals.filter((week) => week.partial).length;
  const steps = totals.length ? Math.round(totals.reduce((sum, week) => sum + week.total, 0) / totals.length) : null;
  let miles = 0, seconds = 0, beatsPerMinuteSeconds = 0, heartSeconds = 0;
  for (const run of activities) {
    if (run.excludedFromAnalytics || !(run.durationSeconds > 0)) continue;
    if (run.distanceMiles > 0) {
      miles += run.distanceMiles;
      seconds += run.durationSeconds;
    }
    if (run.averageHeartRate !== null && run.averageHeartRate > 0) {
      beatsPerMinuteSeconds += run.averageHeartRate * run.durationSeconds;
      heartSeconds += run.durationSeconds;
    }
  }
  const badge = "rounded-lg bg-white px-3 py-2 text-xs text-gray-700 shadow-sm";
  return <ReportWeekSteps.Provider value={report}>
    <div className="flex flex-wrap items-start gap-2">
      <RunScoreSummaryBadge label={label} summary={summarizeRunScores(activities)} />
      {miles > 0 && <span className={badge}>Avg pace {formatPaceWithUnit(seconds / 60 / miles, units)}</span>}
      {heartSeconds > 0 && <span className={badge}>Avg HR {Math.round(beatsPerMinuteSeconds / heartSeconds)} bpm</span>}
      {steps !== null && <span className={badge}>
        Avg weekly steps {steps.toLocaleString("en-US")}{partial > 0 && " so far"} · {totals.length} {partial === 0 && "complete "}{totals.length === 1 ? "week" : "weeks"}
        {partial > 0 && ` (${partial} partial)`}
      </span>}
    </div>
    {children}
  </ReportWeekSteps.Provider>;
}

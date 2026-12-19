/** Compare saved runs, including companion runs whose AM/PM labels changed. */
import type { WeeklyPlan } from "@/lib/training/models";

function runs(week: WeeklyPlan) {
  return week.days.flatMap(day => [day.workout, day.secondaryWorkout].flatMap((workout, slot) =>
    workout && !["rest", "strength", "cross_training"].includes(workout.type)
      ? [{ workout, date: day.date.slice(0, 10), slot, double: Boolean(day.secondaryWorkout) }] : []));
}

export async function resyncEdits(planId: string, before: WeeklyPlan, after: WeeklyPlan): Promise<string> {
  const previous = new Map(runs(before).map(run => [run.workout.id, run]));
  let synced = 0;
  const failures: string[] = [];
  for (const run of runs(after)) {
    const { workout, date } = run;
    const old = previous.get(workout.id);
    if (!old || (old.date === date && old.slot === run.slot && old.double === run.double &&
        old.workout.totalDistance === workout.totalDistance && old.workout.estimatedDuration === workout.estimatedDuration &&
        old.workout.title === workout.title)) continue;
    try {
      const response = await fetch(`/api/plan/${planId}/garmin-workout`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workoutId: workout.id, date, expectedWorkout: workout, resyncOnly: true }),
      });
      const result = await response.json();
      if (response.ok && result.skipped) continue;
      if (!response.ok || result.verified !== true) throw new Error();
      synced++;
    } catch {
      failures.push(`${date} ${workout.title}`);
    }
  }
  if (synced || failures.length) window.dispatchEvent(new Event("garmin-workouts-updated"));
  if (failures.length) return `Plan saved. Check Garmin sync status and retry for ${failures.join(", ")}.`;
  return synced ? "Garmin updated." : "";
}

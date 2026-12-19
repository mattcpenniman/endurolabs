/** Balance a single Sunday easy run against completed Monday–Saturday mileage. */
import type { DailyLog, WeeklyPlan } from "./models";
import { resizeWorkout } from "./workout-edit";

type MileageLog = Pick<DailyLog, "weekNumber" | "dayOfWeek" | "completed" | "runId" |
  "plannedWorkoutId" | "isAdditionalRun" | "actualMileage">;

/** Undo only the automatic Sunday change, preserving any earlier weekly edits. */
export function weeklyMileageTarget(week: WeeklyPlan): number {
  const adjustment = week.sundayAdjustment;
  if (!adjustment || adjustment === "manual") return week.totalMileage;
  const run = week.days.find(day => day.dayOfWeek === "Sunday")?.workout;
  if (!run || run.id !== adjustment.workoutId) return week.totalMileage;
  return week.totalMileage - run.totalDistance + adjustment.originalMiles;
}

/** Compare the projected or completed week with its pre-adjustment target. */
export function sundayBalance(week: WeeklyPlan, logs: MileageLog[]): {
  varianceMileage: number;
  varianceLabel: string;
} | null {
  const adjustment = week.sundayAdjustment;
  if (!adjustment || adjustment === "manual") return null;
  const run = week.days.find(day => day.dayOfWeek === "Sunday")?.workout;
  if (!run || run.id !== adjustment.workoutId || run.totalDistance === adjustment.originalMiles) return null;

  const completed = logs.filter(log => log.weekNumber === week.weekNumber && log.completed);
  const logged = completed.some(log => (log.plannedWorkoutId ?? log.runId) === run.id);
  const actual = completed.reduce((sum, log) => sum + log.actualMileage, 0);
  const originalTarget = weeklyMileageTarget(week);
  const projected = actual + (logged ? 0 : run.totalDistance);
  return {
    varianceMileage: Math.round((projected - originalTarget) * 100) / 100,
    varianceLabel: logged ? "Week vs original plan" : "Projected variance after Sunday",
  };
}

export function adjustSunday(week: WeeklyPlan, logs: MileageLog[], today: string): WeeklyPlan | null {
  const sunday = week.days.find(day => day.dayOfWeek === "Sunday");
  const run = sunday?.workout;
  const prior = week.sundayAdjustment;
  if (!sunday || !run || prior === "manual" || (prior && prior.workoutId !== run.id) ||
      sunday.isRestDay || sunday.secondaryWorkout || week.days.some(day => day.isRaceDay || day.workout?.type === "race") ||
      !["easy", "recovery"].includes(run.type) || run.segments.length !== 1 ||
      !["easy", "recovery"].includes(run.segments[0].type) || !run.segments[0].distance ||
      run.segments[0].repetitions || !(run.estimatedDuration > 0) || !(run.totalDistance > 0)) return null;
  const date = sunday.date.slice(0, 10);
  const daysUntil = (Date.parse(date) - Date.parse(today)) / 86400000;
  if (![0, 1].includes(daysUntil)) return null;

  const entries = logs.filter(log => log.weekNumber === week.weekNumber);
  if (!entries.length || entries.some(log => !log.completed || log.dayOfWeek === "Sunday" ||
      log.runId === run.id || log.plannedWorkoutId === run.id)) return null;
  let planned = 0;
  for (const day of week.days) {
    if (day === sunday) continue;
    for (const workout of [day.workout, day.secondaryWorkout]) {
      if (!workout || !workout.weeklyMileageContribution) continue;
      if (!entries.some(log => !log.isAdditionalRun && log.dayOfWeek === day.dayOfWeek &&
          (log.plannedWorkoutId ?? log.runId) === workout.id)) return null;
      planned += workout.weeklyMileageContribution;
    }
  }
  const variance = Math.round((entries.reduce((sum, log) => sum + log.actualMileage, 0) - planned) * 100) / 100;
  if (!Number.isFinite(variance) || Math.abs(variance) > 2) return null;
  const originalMiles = prior?.originalMiles ?? run.totalDistance;
  // Work in logged hundredths so an exact quarter never rounds up from floating-point noise.
  const remainingHundredths = Math.round((originalMiles - variance) * 100);
  const rounded = Math.ceil(remainingHundredths / 25) / 4;
  const miles = Math.abs(rounded - originalMiles) <= 2 ? rounded : originalMiles;
  if (miles < 1 || miles === run.totalDistance) return null;
  const workout = resizeWorkout(run, miles, run.estimatedDuration);
  if (miles > originalMiles && (workout.estimatedDuration > (run.type === "recovery" ? 60 : 150) ||
      miles > Math.max(8, (week.totalMileage + originalMiles - run.totalDistance) * 0.2))) return null;
  const delta = miles - run.totalDistance;
  return {
    ...week, sundayAdjustment: { workoutId: run.id, originalMiles },
    days: week.days.map(day => day === sunday ? { ...day, workout, plannedMileage: miles } : day),
    totalMileage: week.totalMileage + delta,
    intensityDistribution: { ...week.intensityDistribution, easy: week.intensityDistribution.easy + delta },
  };
}

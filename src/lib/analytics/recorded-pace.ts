/** Shared recorded-speed rules for weekly stats and historical pace analysis. */
import type { MarathonPlan } from "@/lib/training/models";
import type { EffortZone } from "./time-at-effort";

export interface SpeedSample {
  elapsedSeconds: number;
  speedMetersPerSecond: number | null;
}

export function intervalSpeed(before: SpeedSample, after: SpeedSample): number | null {
  const dt = after.elapsedSeconds - before.elapsedSeconds;
  const a = before.speedMetersPerSecond, b = after.speedMetersPerSecond;
  if (!(dt > 0 && dt <= 30) || a == null || b == null || a <= 0 || b <= 0) return null;
  const speed = (a + b) / 2;
  return speed >= 0.5 && speed <= 12 ? speed : null;
}

/** Midpoints of reference pace anchors, not physiological intensity detection. */
export function paceZone(pace: number, plan: MarathonPlan): EffortZone {
  const z = plan.paceZones;
  const easySlow = Math.max(z.easy.min, z.easy.max), easyFast = Math.min(z.easy.min, z.easy.max);
  if (pace >= (z.recovery + easySlow) / 2) return "recovery";
  if (pace >= (easyFast + z.marathon) / 2) return "easy";
  if (pace >= (z.marathon + z.threshold) / 2) return "marathon";
  if (pace >= (z.threshold + z.vo2) / 2) return "threshold";
  return "vo2";
}

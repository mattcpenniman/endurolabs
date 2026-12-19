/** Approximate route sheets and repeat efforts on the same directed stretch. */
import type { RoadIndex } from "./road-index";
import type { LoggedRoute, RoutePoint, RouteSuggestion } from "./route-suggestions";

export interface RoadStep {
  road?: string;
  start: number;
  end: number;
  heading: string;
  meters: number;
  efforts: { date: string; secondsPerKm: number }[];
}

function heading(a: RoutePoint, b: RoutePoint): string {
  const angle = Math.atan2((b.longitude - a.longitude) * Math.cos(a.latitude * Math.PI / 180),
    b.latitude - a.latitude);
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][(Math.round(angle * 4 / Math.PI) + 8) % 8];
}

function outline(route: LoggedRoute, roads: RoadIndex): RoadStep[] {
  const { points } = route;
  const labels = points.slice(1).map((p, i) => roads.match(points[i], p)?.name);
  // Bridge one noisy sample; a brief pass through a junction isn't a named leg.
  for (let i = 1; i < labels.length - 1; i++) {
    if (labels[i - 1] === labels[i + 1]) labels[i] = labels[i - 1];
  }
  const steps: RoadStep[] = [];
  for (let start = 0; start < labels.length;) {
    let end = start + 1;
    while (end < labels.length && labels[start] === labels[end]) {
      // Split a reversal on a single street into outbound and return directions.
      const a = points[end - 1], b = points[end], c = points[end + 1];
      const cos = Math.cos(b.latitude * Math.PI / 180);
      if ((b.longitude - a.longitude) * (c.longitude - b.longitude) * cos ** 2
        + (b.latitude - a.latitude) * (c.latitude - b.latitude) < 0) break;
      end++;
    }
    const road = end - start >= 3 ? labels[start] : undefined;
    const previous = steps[steps.length - 1];
    const meters = route.meters * (end - start) / labels.length;
    if (!road && previous && !previous.road) {
      previous.end = end;
      previous.meters += meters;
    } else {
      steps.push({ road, start, end, meters, heading: heading(points[start], points[start + 1]), efforts: [] });
    }
    start = end;
  }
  return steps;
}

function sameStretch(a: RoadStep, b: RoadStep, first: RoutePoint[], second: RoutePoint[]): boolean {
  if (a.road !== b.road || Math.abs(a.meters - b.meters) > a.meters * 0.1) return false;
  for (let i = 0; i <= 8; i++) {
    const p = first[a.start + Math.round((a.end - a.start) * i / 8)];
    const q = second[b.start + Math.round((b.end - b.start) * i / 8)];
    const gap = Math.hypot(p.latitude - q.latitude,
      (p.longitude - q.longitude) * Math.cos(p.latitude * Math.PI / 180));
    if (gap * 111195 > 35) return false;
  }
  return true;
}

export function addDirections(routes: RouteSuggestion[], tracks: LoggedRoute[], roads: RoadIndex): void {
  const past = tracks.map(track => ({ track, steps: outline(track, roads) }));
  for (const route of routes) {
    const steps = outline(route, roads);
    const totals = new Map<string, number>();
    for (const step of steps) {
      if (!step.road) continue;
      totals.set(step.road, (totals.get(step.road) ?? 0) + step.meters);
      if (step.meters < 200) continue;
      for (const { track, steps: legs } of past) {
        const leg = legs.find(l => sameStretch(step, l, route.points, track.points));
        if (!leg) continue;
        const start = track.points[leg.start].elapsedSeconds;
        const end = track.points[leg.end].elapsedSeconds;
        if (start == null || end == null || end <= start) continue;
        step.efforts.push({ date: track.date, secondsPerKm: (end - start) * 1000 / leg.meters });
      }
      step.efforts.sort((a, b) => b.date.localeCompare(a.date));
    }
    const names = [...totals].sort(([a, x], [b, y]) =>
      Math.round(y / 100) - Math.round(x / 100) || a.localeCompare(b)).slice(0, 2);
    if (!names.length) continue;
    route.name = `${names.map(([name]) => name).join(" – ")} ${route.name.slice(route.name.indexOf(" ") + 1)}`;
    route.steps = steps;
  }
}

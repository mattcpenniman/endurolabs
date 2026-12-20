/** Distance-matched GPS previews. Never infer roads between unrelated tracks. */
import { addDirections, type RoadStep } from "./road-directions";
import type { RoadIndex } from "./road-index";

export interface RoutePoint {
  elapsedSeconds?: number;
  latitude: number;
  longitude: number;
  elevationMeters: number | null;
}

export interface LoggedRoute {
  date: string;
  meters: number;
  points: RoutePoint[];
}

export interface RouteSuggestion extends LoggedRoute {
  steps?: RoadStep[];
  name: string;
  finishDate?: string;
  joinIndex?: number;
}

function distance(a: RoutePoint, b: RoutePoint): number {
  const east = (b.longitude - a.longitude) * Math.cos(a.latitude * Math.PI / 180);
  return 111195 * Math.hypot(b.latitude - a.latitude, east);
}

// Normalize different recording rates to roughly 25 m between preview points.
function prepare(route: LoggedRoute): LoggedRoute | null {
  const lengths: number[] = [];
  let total = 0;
  for (const [i, point] of route.points.entries()) {
    if (!(Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180)
      || (!point.latitude && !point.longitude)) return null;
    const step = i ? distance(route.points[i - 1], point) : 0;
    if (step > 100) return null;
    total += step;
    lengths.push(total);
  }
  if (total < 225 || Math.abs(total - route.meters) > route.meters * 0.12) return null;
  // Evenly distribute the final partial interval so elapsed splits and distances agree.
  const count = Math.round(total / 25);
  const points: RoutePoint[] = [route.points[0]];
  for (let i = 1; i < lengths.length; i++) {
    const point = route.points[i];
    while (points.length < count && lengths[i] >= points.length * total / count) {
      const previous = route.points[i - 1];
      const fraction = (points.length * total / count - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
      points.push({
        latitude: previous.latitude + fraction * (point.latitude - previous.latitude),
        longitude: previous.longitude + fraction * (point.longitude - previous.longitude),
        elevationMeters: point.elevationMeters,
        elapsedSeconds: previous.elapsedSeconds == null || point.elapsedSeconds == null ? undefined
          : previous.elapsedSeconds + fraction * (point.elapsedSeconds - previous.elapsedSeconds),
      });
    }
  }
  points.push(route.points[route.points.length - 1]);
  return { ...route, points };
}

function pointAt(route: LoggedRoute, fraction: number): RoutePoint {
  return route.points[Math.round((route.points.length - 1) * fraction)];
}

function similar(a: LoggedRoute, b: LoggedRoute, roads?: RoadIndex): boolean {
  if (Math.abs(a.meters - b.meters) > a.meters * 0.05) return false;
  let differentRoads = 0;
  for (let i = 0; i <= 16; i++) {
    if (distance(pointAt(a, i / 16), pointAt(b, i / 16)) > 100) return false;
    if (roads && i < 16) {
      const ai = Math.round((a.points.length - 1) * i / 16);
      const bi = Math.round((b.points.length - 1) * i / 16);
      const first = roads.match(a.points[ai], a.points[ai + 1]);
      const second = roads.match(b.points[bi], b.points[bi + 1]);
      if (first && second && first.name !== second.name && ++differentRoads >= 3) return false;
    }
  }
  return true;
}

function compass(start: RoutePoint, far: RoutePoint): string {
  const bearing = Math.atan2((far.longitude - start.longitude) * Math.cos(start.latitude * Math.PI / 180),
    far.latitude - start.latitude);
  return ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"]
    [(Math.round(bearing * 4 / Math.PI) + 8) % 8];
}

function named(route: LoggedRoute, finishDate?: string, joinIndex?: number): RouteSuggestion {
  const start = route.points[0];
  const far = route.points.reduce((best, p) => distance(start, p) > distance(start, best) ? p : best);
  const direction = compass(start, far);
  const shape = distance(start, pointAt(route, 1)) > 150 ? "Point-to-point"
    : distance(pointAt(route, 0.25), pointAt(route, 0.75)) < 100 ? "Out-and-back" : "Loop";
  return { ...route, name: `${direction} ${shape}`, finishDate, joinIndex };
}

/** Prefer a distinguishing road, then the way out, then a stable distance-ordered variant. */
function distinguish(routes: RouteSuggestion[]): void {
  const groups = new Map<string, RouteSuggestion[]>();
  for (const route of routes) {
    const group = groups.get(route.name) ?? [];
    group.push(route);
    groups.set(route.name, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const route of group) {
      const unique = route.steps?.filter(step => step.road && !group.some(other =>
        other !== route && other.steps?.some(s => s.road === step.road)))
        .sort((a, b) => b.meters - a.meters)[0];
      const outbound = compass(route.points[0], pointAt(route, 0.1)).toLowerCase();
      route.name += unique ? ` via ${unique.road}` : ` · starts ${outbound}`;
    }
    const ordered = group.sort((a, b) => a.meters - b.meters
      || pointAt(a, 0.5).latitude - pointAt(b, 0.5).latitude
      || pointAt(a, 0.5).longitude - pointAt(b, 0.5).longitude);
    for (const name of new Set(ordered.map(route => route.name))) {
      const tied = ordered.filter(route => route.name === name);
      if (tied.length > 1) tied.forEach((route, i) => { route.name += ` (${String.fromCharCode(65 + i)})`; });
    }
  }
}

export function suggestRoutes(history: LoggedRoute[], target: number, roads?: RoadIndex): RouteSuggestion[] {
  if (!(target > 0)) return [];
  const error = (r: LoggedRoute): number => Math.abs(r.meters - target);
  const tracks = history.map(prepare).filter((r): r is LoggedRoute => r !== null)
    .sort((a, b) => error(a) - error(b));
  const routes: LoggedRoute[] = [];
  for (const track of tracks) {
    if (!routes.some(r => similar(r, track, roads))) routes.push(track);
  }
  const limit = 3;
  const candidates: RouteSuggestion[] = [];
  const tolerance = Math.min(target * 0.1, 1609);
  for (const route of routes) {
    if (error(route) <= tolerance) candidates.push(named(route));
    if (candidates.length === limit) break;
  }

  // Search for a shared, same-direction stretch (~100 m), not a single crossing.
  // Require substantial legs and a finish near the original start for new routes.
  for (const first of routes) {
    for (const second of routes) {
      if (first === second || distance(first.points[0], pointAt(second, 1)) > 150) continue;
      const a = first.points;
      const b = second.points;
      let best: RouteSuggestion | undefined;
      for (let i = 8; i < a.length; i += 4) {
        const prefix = first.meters * i / (a.length - 1);
        if (prefix < target * 0.2 || prefix > target * 0.8) continue;
        const scale = (b.length - 1) / second.meters;
        const center = b.length - 1 - (target - prefix) * scale;
        const margin = (best ? error(best) : tolerance) * scale;
        for (let j = Math.max(4, Math.ceil(center - margin)); j <= Math.min(b.length - 9, center + margin); j++) {
          if (distance(a[i], b[j]) > 18 || distance(a[i - 2], b[j - 2]) > 25
            || distance(a[i - 4], b[j - 4]) > 25 || distance(a[i], a[i - 4]) < 65) continue;
          const meters = prefix + (b.length - 1 - j) / scale;
          if (meters - prefix < target * 0.2 || (best && Math.abs(meters - target) >= error(best))) continue;
          if (roads) {
            const way = roads.match(a[i - 1], a[i]);
            if (!way || roads.match(b[j - 1], b[j]) !== way) continue;
          }
          const candidate = { date: first.date, meters, points: a.slice(0, i + 1).concat(b.slice(j + 1)) };
          if (!routes.some(r => similar(candidate, r, roads))) best = named(candidate, second.date, i);
        }
      }
      if (best) candidates.push(best);
    }
  }
  // Stable sort keeps previously run routes first only on equal distance errors.
  candidates.sort((a, b) => error(a) - error(b));
  const result: RouteSuggestion[] = [];
  for (const route of candidates) {
    if (!result.some(r => similar(route, r, roads))) result.push(route);
    if (result.length === limit) break;
  }
  if (roads) addDirections(result, tracks, roads);
  distinguish(result);
  return result;
}

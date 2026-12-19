/** Match short GPS intervals to nearby, parallel OpenStreetMap way segments. */
import type { RoutePoint } from "./route-suggestions";

export interface Way {
  id: number;
  name: string;
  geometry: { lat: number; lon: number }[];
}

interface Edge {
  way: Way;
  lat: number;
  lon: number;
  dx: number;
  dy: number;
}

const cell = (angle: number): number => Math.floor(angle * 1000);
const key = (x: number, y: number): number => x * 200001 + y;

export class RoadIndex {
  private cells = new Map<number, Edge[]>();
  private matches = new WeakMap<RoutePoint, { end: RoutePoint; way?: Way }>();

  constructor(ways: Way[]) {
    for (const way of ways) {
      for (let i = 1; i < way.geometry.length; i++) {
        const a = way.geometry[i - 1];
        const b = way.geometry[i];
        if (!a || !b) continue;
        const dx = b.lon - a.lon;
        const dy = b.lat - a.lat;
        const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2000);
        if (!steps || steps > 100) continue;
        const edge = { way, lat: a.lat, lon: a.lon, dx, dy };
        let last: number | undefined;
        for (let j = 0; j <= steps; j++) {
          const id = key(cell(a.lon + dx * j / steps), cell(a.lat + dy * j / steps));
          if (id === last) continue;
          const bucket = this.cells.get(id) ?? [];
          bucket.push(edge);
          this.cells.set(id, bucket);
          last = id;
        }
      }
    }
  }

  match(a: RoutePoint, b: RoutePoint): Way | undefined {
    const known = this.matches.get(a);
    if (known?.end === b) return known.way;
    const lat = (a.latitude + b.latitude) / 2;
    const lon = (a.longitude + b.longitude) / 2;
    const scale = Math.cos(lat * Math.PI / 180);
    const vx = (b.longitude - a.longitude) * scale;
    const vy = b.latitude - a.latitude;
    let best: Way | undefined;
    let limit = 20 / 111195;
    for (let x = cell(lon) - 1; x <= cell(lon) + 1; x++) {
      for (let y = cell(lat) - 1; y <= cell(lat) + 1; y++) {
        for (const edge of this.cells.get(key(x, y)) ?? []) {
          const dx = edge.dx * scale;
          const dy = edge.dy;
          const length2 = dx * dx + dy * dy;
          const dot = vx * dx + vy * dy;
          if (!dot || dot * dot < 0.75 * length2 * (vx * vx + vy * vy)) continue;
          const px = (lon - edge.lon) * scale;
          const py = lat - edge.lat;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
          const gap = Math.hypot(px - t * dx, py - t * dy);
          if (gap < limit) {
            best = edge.way;
            limit = gap;
          }
        }
      }
    }
    this.matches.set(a, { end: b, way: best });
    return best;
  }
}

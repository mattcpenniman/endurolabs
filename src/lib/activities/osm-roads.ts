/** Server-only OpenFreeMap lookup. Only public tile data is cached. */
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import type { RouteSuggestion } from "./route-suggestions";
import { RoadIndex, type Way } from "./road-index";

const source = "https://tiles.openfreemap.org/planet";
const zoom = 14; // Local street and path names are sparse at lower zooms.
const headers = { "User-Agent": "EnduroLab/1.0 (route previews; spacetimeapollo.com)" };
const cache = new Map<string, { expires: number; result: Promise<Way[]> }>();
let catalog: { expires: number; result: Promise<string> } | undefined;

// Fetch complete rectangular areas, rounded out to groups of four tiles. No
// timestamps, trace coordinates or traversal order leave the application.
function area({ points }: RouteSuggestion): [number, number][] {
  if (!points.length || points.some(p => Math.abs(p.latitude) > 85)) return [];
  const n = 2 ** (zoom - 1);
  const xs = points.map(p => Math.floor((p.longitude + 180) / 360 * n));
  const ys = points.map(p => Math.floor((1 - Math.asinh(Math.tan(p.latitude * Math.PI / 180)) / Math.PI) * n / 2));
  const left = Math.min(...xs) * 2, right = (Math.max(...xs) + 1) * 2;
  const top = Math.min(...ys) * 2, bottom = (Math.max(...ys) + 1) * 2;
  if ((right - left) * (bottom - top) > 36) return [];
  const tiles: [number, number][] = [];
  for (let x = left; x < right; x++) {
    for (let y = top; y < bottom; y++) tiles.push([x, y]);
  }
  return tiles;
}

async function tileSource(): Promise<string> {
  const response = await fetch(source, { headers, cache: "no-store", signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error("Tile catalog unavailable");
  const template: string = (await response.json()).tiles[0];
  const version = /^https:\/\/tiles\.openfreemap\.org\/planet\/([\w-]+)\/\{z\}\/\{x\}\/\{y\}\.pbf$/.exec(template);
  if (!version) throw new Error("Unknown tile catalog");
  return `${source}/${version[1]}/${zoom}`;
}

async function download(url: string, x: number, y: number): Promise<Way[]> {
  const response = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(4000) });
  if (!response.ok || !response.body) throw new Error("Tile unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1_300_000) {
      await reader.cancel();
      throw new Error("Tile too large");
    }
    chunks.push(value);
  }
  const layer = new VectorTile(new PbfReader(Buffer.concat(chunks))).layers.transportation_name;
  const ways: Way[] = [];
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const feature = layer.feature(i);
    const { name, class: kind, indoor } = feature.properties;
    if (feature.type !== 2 || typeof name !== "string" || !name.trim() || indoor
      || kind === "motorway" || kind === "trunk") continue;
    const geometry = feature.toGeoJSON(x, y, zoom).geometry;
    const lines = geometry.type === "LineString" ? [geometry.coordinates]
      : geometry.type === "MultiLineString" ? geometry.coordinates : [];
    for (const line of lines) {
      ways.push({ id: feature.id ?? i, name: name.trim(), geometry: line.map(([lon, lat]) => ({ lon, lat })) });
    }
  }
  return ways;
}

function tile(base: string, x: number, y: number): Promise<Way[]> {
  const url = `${base}/${x}/${y}.pbf`;
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.result;
  if (cache.size >= 72) cache.delete(cache.keys().next().value!);
  const result = download(url, x, y).catch(() => {
    cache.delete(url);
    return [];
  });
  cache.set(url, { result, expires: Date.now() + 86400000 });
  return result;
}

export async function loadRoads(routes: RouteSuggestion[]): Promise<RoadIndex | undefined> {
  // A trip away from home shouldn't suppress road names for all nearby runs.
  const areas = new Map<string, [number, number]>();
  for (const route of routes) {
    for (const coords of area(route)) {
      if (areas.size < 36) areas.set(coords.join("/"), coords);
    }
  }
  const tiles = [...areas.values()].sort(([x, y], [otherX, otherY]) => x - otherX || y - otherY);
  if (!tiles.length) return;
  if (!catalog || catalog.expires <= Date.now()) {
    catalog = { expires: Date.now() + 3600000, result: tileSource() };
  }
  try {
    const base = await catalog.result;
    const batches: Way[][] = [];
    let current = 0;
    const deadline = Date.now() + 6000;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (current < tiles.length && Date.now() < deadline) {
        const index = current++;
        const [x, y] = tiles[index];
        batches[index] = await tile(base, x, y);
      }
    }));
    const ways = batches.flat();
    return ways.length ? new RoadIndex(ways) : undefined;
  } catch {
    catalog = undefined;
    return undefined;
  }
}

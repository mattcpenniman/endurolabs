/** Server-only Overpass lookup. Cache public geometry, never athlete traces. */
import type { RouteSuggestion } from "./route-suggestions";
import { RoadIndex, type Way } from "./road-index";

const cache = new Map<string, { expires: number; ways: Way[] }>();
let pending: Promise<Way[]> | undefined;
let nextRequest = 0;

// Round out to a coarse area, independent of recording order and sampling rate.
function bounds(routes: RouteSuggestion[]): string | null {
  const points = routes.flatMap(r => r.points);
  if (!points.length) return null;
  const lat = points.map(p => p.latitude);
  const lon = points.map(p => p.longitude);
  const south = Math.floor((Math.min(...lat) - 0.001) * 20);
  const west = Math.floor((Math.min(...lon) - 0.001) * 20);
  const north = Math.ceil((Math.max(...lat) + 0.001) * 20);
  const east = Math.ceil((Math.max(...lon) + 0.001) * 20);
  if (north - south > 4 || east - west > 4) return null;
  return [south, west, north, east].map(n => n / 20).join(",");
}

async function requestWays(box: string): Promise<Way[]> {
  const query = `[out:json][timeout:10][maxsize:33554432];
    way["highway"]["name"]["highway"!~"^(motorway|motorway_link|construction|proposed)$"]
    ["access"!~"^(no|private)$"]["foot"!="no"](${box});out geom(${box});`;
  const response = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST", body: new URLSearchParams({ data: query }), cache: "no-store",
    headers: { "User-Agent": "EnduroLab/1.0 (route previews)" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok || !response.body) throw new Error("Map unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > 8_000_000) {
      await reader.cancel();
      throw new Error("Map too large");
    }
  }
  const data: { remark?: string; elements: { id: number; tags?: { name?: string }; geometry?: Way["geometry"] }[] } =
    JSON.parse(text + decoder.decode());
  if (data.remark) throw new Error("Incomplete map");
  return data.elements.flatMap(({ id, tags, geometry }) =>
    tags?.name && Array.isArray(geometry) ? [{ id, name: tags.name, geometry }] : []);
}

export async function loadRoads(routes: RouteSuggestion[]): Promise<RoadIndex | undefined> {
  const box = bounds(routes);
  if (!box) return;
  try {
    const cached = cache.get(box);
    if (cached && cached.expires > Date.now()) return new RoadIndex(cached.ways);
    if (pending || Date.now() < nextRequest) return;
    nextRequest = Date.now() + 15000;
    pending = requestWays(box);
    const ways = await pending.finally(() => { pending = undefined; });
    cache.delete(box);
    if (cache.size >= 4) cache.delete(cache.keys().next().value!);
    cache.set(box, { expires: Date.now() + 86400000, ways });
    return new RoadIndex(ways);
  } catch {
    return undefined;
  }
}

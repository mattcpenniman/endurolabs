/** Overpass calls are mocked; the public query must contain only coarse bounds. */
// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { loadRoads } from "@/lib/activities/osm-roads";

const point = { latitude: 41.123456, longitude: -71.234567, elevationMeters: null };
const route = { name: "Private", date: "2026-01-01", meters: 750, points: [point] };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("caches public ways by area, drops oversized areas and tolerates upstream outages", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ elements: [{
    id: 8, tags: { name: "Bay Road" }, geometry: [{ lat: 41.12345, lon: -71.235 }, { lat: 41.12345, lon: -71.23 }],
  }] })).mockResolvedValueOnce(new Response("", { status: 429 }));
  vi.stubGlobal("fetch", fetcher);
  const roads = await loadRoads([route]);
  expect(roads?.match(point, { ...point, longitude: -71.2343 })?.name).toBe("Bay Road");
  const query = fetcher.mock.calls[0][1].body.get("data");
  expect(query).toContain("(41.1,-71.25,41.15,-71.2)");
  expect(query).not.toMatch(/41\.123456|71\.234567|Private|2026-01-01/);
  expect(await loadRoads([{ ...route, date: "2025-11-13" }])).toBeDefined();
  vi.advanceTimersByTime(86401000);
  expect(await loadRoads([{ ...route, points: [point, { ...point, latitude: 45 }] }])).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await loadRoads([route])).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

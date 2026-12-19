/** Map requests contain only tile ids covering a general area. */
// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { loadRoads } from "@/lib/activities/osm-roads";

vi.mock("@mapbox/vector-tile", () => ({
  VectorTile: class {
    layers = { transportation_name: { length: 1, feature: () => ({
      type: 2, id: 8, properties: { name: "Bay Road", class: "minor" },
      toGeoJSON: () => ({ geometry: { type: "LineString", coordinates: [[-71.235, 41.12345], [-71.23, 41.12345]] } }),
    }) } };
  },
}));

const point = { latitude: 41.123456, longitude: -71.234567, elevationMeters: null };
const route = { name: "Private", date: "2026-01-01", meters: 750, points: [point] };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("caches public ways by area, drops oversized areas and tolerates upstream outages", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({
    tiles: ["https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf"],
  })).mockImplementation(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetcher);
  const roads = await loadRoads([route]);
  expect(roads?.match(point, { ...point, longitude: -71.2343 })?.name).toBe("Bay Road");
  expect(fetcher).toHaveBeenCalledTimes(5);
  for (const [url, options] of fetcher.mock.calls.slice(1)) {
    expect(url).toMatch(/^https:\/\/tiles\.openfreemap\.org\/planet\/20261214_190122_pt\/14\/\d+\/\d+\.pbf$/);
    expect(options.body).toBeUndefined();
  }
  expect(await loadRoads([{ ...route, date: "2025-11-13" }])).toBeDefined();
  vi.advanceTimersByTime(86401000);
  expect(await loadRoads([{ ...route, points: [point, { ...point, latitude: 45 }] }])).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(5);
  fetcher.mockResolvedValueOnce(new Response("", { status: 429 }));
  expect(await loadRoads([route])).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(6);
});

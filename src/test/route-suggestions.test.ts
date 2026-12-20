/** Synthetic GPS traces, with no real runner locations. */
import { describe, expect, it } from "vitest";
import { suggestRoutes, type LoggedRoute } from "@/lib/activities/route-suggestions";
import { RoadIndex } from "@/lib/activities/road-index";

function trace(date: string, ...corners: [number, number][]): LoggedRoute {
  const points = [];
  let [x, y] = [0, 0];
  const point = () => ({ latitude: y / 111195, longitude: 1 + x / 111195, elevationMeters: null });
  points.push(point());
  for (const [endX, endY] of corners) {
    while (x !== endX || y !== endY) {
      x += Math.sign(endX - x) * 10;
      y += Math.sign(endY - y) * 10;
      points.push(point());
    }
  }
  return { date, meters: (points.length - 1) * 10, points };
}

describe("route suggestions", () => {
  const east = trace("2026-01-01", [1000, 0], [0, 0]);
  it("distinguishes two north loops with the same main roads and initial heading", () => {
    const a = trace("2026-12-18", [0, 2400], [600, 2400], [600, 0], [0, 0]);
    const b = trace("2026-12-09", [0, 2400], [-800, 2400], [-800, 0], [0, 0]);
    const gps = suggestRoutes([a, b], 6200);
    expect(gps.map(r => r.name)).toEqual(["North Loop · starts north (A)", "North Loop · starts north (B)"]);
    expect(suggestRoutes([b, a], 6400)[0].name).toBe(gps[1].name);
    const roads = new RoadIndex([
      { id: 1, name: "Main Street", geometry: [{ lat: 0, lon: 1 }, { lat: 0.022, lon: 1 }] },
      { id: 2, name: "Park Road", geometry: [{ lat: 0.022, lon: 1.0054 }, { lat: 0, lon: 1.0054 }] },
      { id: 3, name: "Park Road", geometry: [{ lat: 0.022, lon: 0.9928 }, { lat: 0, lon: 0.9928 }] },
      { id: 4, name: "Bay Trail", geometry: [{ lat: 0, lon: 1 }, { lat: 0, lon: 1.0054 }] },
      { id: 5, name: "Hill Lane", geometry: [{ lat: 0, lon: 1 }, { lat: 0, lon: 0.9928 }] },
    ]);
    const named = suggestRoutes([a, b], 6200, roads);
    expect(named.map(r => r.name)).toEqual(["Main Street – Park Road Loop via Bay Trail", "Main Street – Park Road Loop via Hill Lane"]);
  });
  it("groups repeated routes and names them independently of workout distance", () => {
    const [route, other] = suggestRoutes([east, { ...east, date: "2026-01-02" }], 1900);
    expect(other).toBeUndefined();
    expect(route.name).toBe("East Out-and-back");
    expect(suggestRoutes([east], 2100)[0].name).toBe(route.name);
  });

  it("omits poor distance matches, missing GPS, gaps and incomplete traces", () => {
    expect(suggestRoutes([east], 3000)).toEqual([]);
    expect(suggestRoutes([{ ...east, points: [] }, { ...east, points: east.points.slice(40) },
      { ...east, points: east.points.filter((_, i) => i < 30 || i > 44) }], 2000)).toEqual([]);
  });

  it("combines different starts and finishes along a shared stretch", () => {
    const a = trace("2026-01-02", [600, 0], [600, 800], [0, 800], [0, 0]);
    const b = trace("2026-01-03", [0, -400], [600, -400], [600, 400], [0, 400], [0, 0]);
    const [route] = suggestRoutes([a, b], 2000);
    expect(route.date).toBe(a.date);
    expect(route.finishDate).toBe(b.date);
    expect(route.meters).toBeCloseTo(2000, -2);
    expect(route.joinIndex).toBeGreaterThan(0);
    expect(suggestRoutes([a, b], 2000, new RoadIndex([]))).toEqual([]);
    const shared = new RoadIndex([{ id: 1, name: "River Trail", geometry: [
      { lat: 0, lon: 1 + 600 / 111195 }, { lat: 400 / 111195, lon: 1 + 600 / 111195 },
    ] }]);
    expect(suggestRoutes([a, b], 2000, shared)[0].name).toBe("River Trail Loop");
  });

  it("ranks multiple closer combinations ahead of familiar routes and favors familiar ties", () => {
    const sources = [1, -1].flatMap(sign => [
      trace(`start${sign}`, [600 * sign, 0], [600 * sign, 800], [0, 800], [0, 0]),
      trace(`finish${sign}`, [0, -400], [600 * sign, -400], [600 * sign, 400], [0, 400], [0, 0]),
    ]);
    const history = [...sources, east, trace("north", [0, 960], [0, 0]), trace("south", [0, -1080], [0, 0])];
    const results = suggestRoutes(history, 2000);
    expect(results.map(r => r.meters)).toEqual([2000, 2000, 2000]);
    expect(results[0].date).toBe(east.date);
    expect(results.slice(1).map(r => r.finishDate).sort()).toEqual(["finish-1", "finish1"]);
    expect(suggestRoutes(history.filter(r => r !== east), 2010).map(r => r.meters))
      .toEqual([2000, 2000, 1920]);
  });

  it("recognizes repeat efforts despite drift, separating the return and ignoring crossings", () => {
    const roads = new RoadIndex([
      { id: 1, name: "Ocean Drive", geometry: [{ lat: 0, lon: 1 }, { lat: 0, lon: 1.01 }] },
      { id: 2, name: "Cross Road", geometry: [{ lat: -0.01, lon: 1.005 }, { lat: 0.01, lon: 1.005 }] },
    ]);
    const timed = (date: string, seconds: number, offset: number): LoggedRoute => ({
      ...east, date, points: east.points.map((p, i) => ({ ...p, latitude: offset, elapsedSeconds: i * seconds })),
    });
    const results = suggestRoutes([timed("2026-01-01", 3, 0), timed("2026-01-02", 4, 0.00005)], 2000, roads);
    expect(results).toHaveLength(1);
    expect(results[0].name).toBe("Ocean Drive Out-and-back");
    expect(results[0].steps?.map(s => s.heading)).toEqual(["E", "W"]);
    expect(results[0].steps?.[0].efforts.map(e => Math.round(e.secondsPerKm))).toEqual([400, 300]);
    expect(suggestRoutes([east], 2000, roads)[0].steps?.[0].efforts).toEqual([]);
  });

  it("does not splice at a single crossing", () => {
    const across = trace("2026-01-04", [0, -400], [600, -400], [600, 400], [0, 400], [0, 0]);
    expect(suggestRoutes([east, across], 2000).some(r => r.finishDate)).toBe(false);
  });

  it("keeps nearby parallel routes distinct when they follow different roads", () => {
    const parallel = { ...east, points: east.points.map(p => ({ ...p, latitude: 0.0005 })) };
    const roads = new RoadIndex([0, 0.0005].map((lat, id) => ({
      id, name: id ? "North Road" : "South Road", geometry: [{ lat, lon: 1 }, { lat, lon: 1.01 }],
    })));
    expect(suggestRoutes([east, parallel], 2000, roads).map(r => r.name))
      .toEqual(["South Road Out-and-back", "North Road Out-and-back"]);
  });
});

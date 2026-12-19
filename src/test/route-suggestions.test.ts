/** Synthetic GPS traces, with no real runner locations. */
import { describe, expect, it } from "vitest";
import { suggestRoutes, type LoggedRoute } from "@/lib/activities/route-suggestions";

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
  });

  it("does not splice at a single crossing", () => {
    const across = trace("2026-01-04", [0, -400], [600, -400], [600, 400], [0, 400], [0, 0]);
    expect(suggestRoutes([east, across], 2000).some(r => r.finishDate)).toBe(false);
  });
});

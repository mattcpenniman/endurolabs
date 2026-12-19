/** Route previews load on request and keep selection local to the workout. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SuggestedRoutes } from "@/app/components/plan/SuggestedRoutes";

vi.mock("@/app/components/plan/GarminActivityLeafletMap", () => ({
  default: ({ selectedIndex }: { selectedIndex: number | null }) => <div>Map point {selectedIndex}</div>,
}));

it("loads on demand and highlights the shared stretch when switching routes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const first = { name: "North Loop", date: "2026-01-01", meters: 8046, points: [] };
  const fetcher = vi.fn().mockResolvedValue(Response.json([
    first, { ...first, name: "East Loop", finishDate: "2026-01-02", joinIndex: 12 },
  ]));
  vi.stubGlobal("fetch", fetcher);
  try {
    await act(async () => root.render(
      <SuggestedRoutes planId="current" date="2099-01-01" workoutId="pm" miles={5} units="metric" />
    ));
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => node.querySelector("button")!.click());
    expect(fetcher).toHaveBeenCalledWith("/api/plan/current/route-suggestions?date=2099-01-01&workoutId=pm",
      { cache: "no-store", headers: { "X-Route-Roads": "lookup" } });
    expect(node.textContent).toContain("Road names unavailable");
    expect(node.textContent).toContain("8.05 km");
    await act(async () => node.querySelectorAll("button")[2].click());
    expect(node.textContent).toContain("Map point 12");
    expect(node.textContent).toContain("2026-01-02");
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(Response.json([{ ...first, name: "Bay Road Loop", steps: [{
      road: "Bay Road", heading: "NE", start: 4, end: 44, meters: 1000,
      efforts: [{ date: "2026-01-02", secondsPerKm: 303 }, { date: "2026-01-01", secondsPerKm: 314 }],
    }] }]));
    const button = (label: string) => Array.from(node.querySelectorAll("button")).find(b => b.textContent?.includes(label))!;
    await act(async () => button("Retry road lookup").click());
    expect(fetcher.mock.calls[1][1].headers).toEqual({ "X-Route-Roads": "lookup" });
    expect(node.textContent).toContain("Bay Road Loop");
    expect(node.textContent).toContain("5:03 /km");
    expect(node.textContent).toContain("5:14 /km");
    await act(async () => button("NE · Bay Road").click());
    expect(node.textContent).toContain("Map point 4");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

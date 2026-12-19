"use client";

/** Load private history only when the runner requests a preview. */
import { useState } from "react";
import type { RouteSuggestion } from "@/lib/activities/route-suggestions";
import { elevationMetersForDisplay, elevationUnitAbbr, formatPaceWithUnit, KILOMETERS_PER_MILE, METERS_PER_MILE, paceUnitAbbr, type UnitSystem } from "@/lib/units/format";
import GarminActivityLeafletMap from "./GarminActivityLeafletMap";

interface Props {
  planId: string;
  date: string;
  workoutId: string;
  miles: number;
  units: UnitSystem;
}

export function SuggestedRoutes({ planId, date, workoutId, miles, units }: Props): React.ReactNode {
  const [open, setOpen] = useState(false);
  const [routes, setRoutes] = useState<RouteSuggestion[]>();
  const [failed, setFailed] = useState(false);
  const [roads, setRoads] = useState<"idle" | "loading" | "loaded" | "missing">("idle");
  const [selected, setSelected] = useState(0);
  const [point, setPoint] = useState<number | null>(null);
  const route = routes?.[selected];
  const elevation = point !== null ? route?.points[point]?.elevationMeters : null;
  const distance = (meters: number): string =>
    `${(meters / (units === "metric" ? 1000 : METERS_PER_MILE)).toFixed(2)} ${paceUnitAbbr(units)}`;

  async function load(lookup = false): Promise<void> {
    setOpen(true);
    setFailed(false);
    if (lookup) setRoads("loading");
    try {
      const query = new URLSearchParams({ date, workoutId });
      const response = await fetch(`/api/plan/${planId}/route-suggestions?${query}`, {
        cache: "no-store", ...(lookup && { headers: { "X-Route-Roads": "lookup" } }),
      });
      if (!response.ok) throw new Error();
      const results: RouteSuggestion[] = await response.json();
      if (lookup && !results.some(r => r.steps)) {
        setRoads("missing");
        return;
      }
      if (lookup) {
        setRoads("loaded");
        setSelected(0);
        setPoint(results[0].joinIndex ?? null);
      }
      setRoutes(results);
    } catch {
      if (lookup) setRoads("missing");
      else setFailed(true);
    }
  }

  return (
    <div className="my-3 text-xs text-slate-600">
      <button type="button" aria-expanded={open} className="font-semibold text-enduro-700 underline"
        disabled={open && !routes && !failed}
        onClick={() => open ? setOpen(false) : routes ? setOpen(true) : void load()}>
        {open ? "Hide suggested routes" : "Show suggested routes"}
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-lg border bg-white p-3">
          {failed ? <p role="alert">Couldn’t load routes. <button type="button" onClick={() => void load()} className="underline">Try again</button></p>
            : !routes ? <p role="status">Checking recent GPS runs…</p>
            : !route ? <p>No recent GPS routes or shared stretches close to {distance(miles * METERS_PER_MILE)}.</p>
            : <>
              <p>Planned: {distance(miles * METERS_PER_MILE)} · Choose a route to preview</p>
              <div className="flex flex-wrap gap-2">
                {routes.map((option, i) => (
                  <button key={i} type="button" aria-pressed={i === selected}
                    className={`rounded-md border p-2 text-left ${i === selected ? "border-enduro-600 bg-enduro-50" : ""}`}
                    onClick={() => { setSelected(i); setPoint(option.joinIndex ?? null); }}>
                    <strong>{option.name}</strong> · {distance(option.meters)}
                    <span className="block">{option.finishDate ? "New combination" : "Previously run"} · {option.date}</span>
                  </button>
                ))}
              </div>
              {roads === "loaded" ? (
                <p>Roads © <a className="underline" href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.
                  {" "}Combinations require a shared mapped road or trail.</p>
              ) : (
                <div className="rounded bg-slate-50 p-2">
                  <button type="button" className="font-semibold text-enduro-700 underline" disabled={roads === "loading"}
                    onClick={() => void load(true)}>
                    {roads === "loading" ? "Finding roads…" : "Find road names and past paces"}
                  </button>
                  <p>Looks up the general area via OpenStreetMap’s Overpass API. GPS tracks stay on our server for matching.</p>
                  {roads === "missing" && <p role="status">No road matches available. Showing GPS suggestions only.</p>}
                </div>
              )}
              {route.finishDate && <p>Start on the {route.date} route and follow the {route.finishDate} finish
                after the <button type="button" className="underline" onClick={() => setPoint(route.joinIndex ?? null)}>shared stretch</button>.
                {" "}Estimated distance. Check the connection and access before running.</p>}
              <div className="relative isolate overflow-hidden rounded-md">
                <GarminActivityLeafletMap samples={route.points} selectedIndex={point} onPointSelect={setPoint} />
              </div>
              <p>{point === null ? "Select a point to see elevation." :
                `Point ${point + 1} · ${elevation == null ? "Elevation unavailable" : `${Math.round(elevationMetersForDisplay(elevation, units))} ${elevationUnitAbbr(units)} elevation`}`}</p>
              {route.steps ? (
                <div>
                  <h4 className="font-semibold text-slate-800">Route outline</h4>
                  <p>Approximate headings and distances. Select a stretch to mark its start. Paces include stops.</p>
                  <ol className="mt-1 max-h-64 divide-y overflow-y-auto">
                    {route.steps.map(step => (
                      <li key={step.start} className="py-2">
                        <button type="button" className="text-left font-medium text-enduro-700 underline"
                          onClick={() => setPoint(step.start)}>
                          {step.heading} · {step.road ?? "Unmatched stretch"} · {distance(step.meters)}
                        </button>
                        {step.efforts.length > 0 && <p>
                          {step.efforts.length > 1 ? `${step.efforts.length} matching runs · Latest two: ` : "Recorded: "}
                          {step.efforts.slice(0, 2).map(e =>
                            `${e.date} ${formatPaceWithUnit(e.secondsPerKm * KILOMETERS_PER_MILE / 60, units)}`).join(" · ")}
                        </p>}
                      </li>
                    ))}
                  </ol>
                </div>
              ) : roads === "loaded" && <p>No named stretches found for this route.</p>}
            </>}
        </div>
      )}
    </div>
  );
}

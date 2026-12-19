"use client";

/** Load private history only when the runner requests a preview. */
import { useState } from "react";
import type { RouteSuggestion } from "@/lib/activities/route-suggestions";
import { elevationMetersForDisplay, elevationUnitAbbr, METERS_PER_MILE, paceUnitAbbr, type UnitSystem } from "@/lib/units/format";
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
  const [selected, setSelected] = useState(0);
  const [point, setPoint] = useState<number | null>(null);
  const route = routes?.[selected];
  const elevation = point !== null ? route?.points[point]?.elevationMeters : null;
  const distance = (meters: number): string =>
    `${(meters / (units === "metric" ? 1000 : METERS_PER_MILE)).toFixed(2)} ${paceUnitAbbr(units)}`;

  async function load(): Promise<void> {
    setOpen(true);
    setFailed(false);
    try {
      const query = new URLSearchParams({ date, workoutId });
      const response = await fetch(`/api/plan/${planId}/route-suggestions?${query}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setRoutes(await response.json());
    } catch {
      setFailed(true);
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
          {failed ? <p role="alert">Couldn’t load routes. <button type="button" onClick={load} className="underline">Try again</button></p>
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
              {route.finishDate && <p>Start on the {route.date} route and follow the {route.finishDate} finish
                after the <button type="button" className="underline" onClick={() => setPoint(route.joinIndex ?? null)}>shared stretch</button>.
                {" "}Estimated distance. Check the connection and access before running.</p>}
              <div className="relative isolate overflow-hidden rounded-md">
                <GarminActivityLeafletMap samples={route.points} selectedIndex={point} onPointSelect={setPoint} />
              </div>
              <p>{point === null ? "Select a point to see elevation." :
                `Point ${point + 1} · ${elevation == null ? "Elevation unavailable" : `${Math.round(elevationMetersForDisplay(elevation, units))} ${elevationUnitAbbr(units)} elevation`}`}</p>
            </>}
        </div>
      )}
    </div>
  );
}

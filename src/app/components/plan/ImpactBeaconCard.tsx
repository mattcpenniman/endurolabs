"use client";

// ============================================================
// EnduroLab — Impact Beacon Card
// ============================================================
// Shows where the athlete stands plan vs actual on the readiness
// metrics and highlights the largest behind-plan gap that the
// validation table allows to be presented as impact. Rejected
// metrics are shown as context only.
// ============================================================

import React, { useEffect, useState } from "react";
import type {
  ImpactBeaconEffortContribution,
  ImpactBeaconMetricStatus,
  ImpactBeaconReport,
  ImpactBeaconTargets,
} from "@/lib/analytics/impact-beacon";
import {
  formatComponentTarget,
  formatGoalPace,
  formatGoalTime,
  formatHeartRateTargets,
  formatPlanDelta,
  formatPowerTargets,
} from "@/app/components/plan/beacon-format";

interface ImpactBeaconCardProps {
  planId: string;
  refreshToken?: number;
}

const directionLabel: Record<ImpactBeaconMetricStatus["direction"], string> = {
  behind: "Behind",
  on_track: "On track",
  ahead: "Ahead",
  no_data: "No data",
};

const directionClass: Record<ImpactBeaconMetricStatus["direction"], string> = {
  behind: "bg-amber-50 text-amber-700",
  on_track: "bg-green-50 text-green-700",
  ahead: "bg-green-50 text-green-700",
  no_data: "bg-gray-100 text-gray-600",
};

const tierLabel: Record<ImpactBeaconMetricStatus["tier"], string> = {
  validated: "Validated",
  provisional: "Provisional",
  rejected: "Context only",
};

const tierClass: Record<ImpactBeaconMetricStatus["tier"], string> = {
  validated: "bg-emerald-50 text-emerald-700",
  provisional: "bg-sky-50 text-sky-700",
  rejected: "bg-gray-100 text-gray-500",
};

const unitLabel: Record<ImpactBeaconMetricStatus["unit"], string> = {
  miles: "mi",
  minutes: "min",
  count: "",
  weeks: "wk",
};

function formatValue(value: number | null, unit: ImpactBeaconMetricStatus["unit"]): string {
  if (value === null) return "—";
  const rounded = Number.isInteger(value) ? `${value}` : value.toFixed(1);
  return unitLabel[unit] ? `${rounded} ${unitLabel[unit]}` : rounded;
}

function formatPercent(ratio: number | null): string {
  return ratio === null ? "—" : `${Math.round(ratio * 100)}%`;
}

function formatDate(value: string): string {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default function ImpactBeaconCard({ planId, refreshToken = 0 }: ImpactBeaconCardProps) {
  const [report, setReport] = useState<ImpactBeaconReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);

  const toggleExpanded = (key: string): void => {
    setExpandedKeys((previous) => (
      previous.includes(key)
        ? previous.filter((entry) => entry !== key)
        : [...previous, key]
    ));
  };

  useEffect(() => {
    let active = true;
    fetch(`/api/plan/${planId}/impact-beacon`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: ImpactBeaconReport | null) => {
        if (!active) return;
        setReport(data);
        setFailed(data === null);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [planId, refreshToken]);

  if (failed) return null;

  const isOpeningBlock = report?.mode === "opening_block" && report.baseline !== null;

  if (report === null) {
    return (
      <div className="mb-6 rounded-lg border border-gray-200 bg-white px-5 py-4">
        <h3 className="text-lg font-semibold text-gray-900">Impact Beacon</h3>
        <p className="mt-1 text-sm text-gray-500">Loading plan-vs-actual readiness...</p>
      </div>
    );
  }

  return (
    <div className="mb-6 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="border-b border-gray-100 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold text-gray-900">Impact Beacon</h3>
          {isOpeningBlock && report.baseline && (
            <span className="rounded bg-sky-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-700">
              Pre-plan
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-gray-500">
          {isOpeningBlock && report.baseline
            ? `Plan starts ${formatDate(report.baseline.plannedStart)}. Comparing the plan's first `
              + `${report.baseline.weeks} week${report.baseline.weeks === 1 ? "" : "s"} with your `
              + `trailing ${report.baseline.weeks} week${report.baseline.weeks === 1 ? "" : "s"} `
              + `through ${formatDate(report.baseline.actualEnd)}.`
            : "Plan vs actual on the readiness metrics, beaming the largest gap that validation supports as impact."}
        </p>
      </div>

      <div className={`mx-5 mt-5 rounded-lg p-4 ${!report.planStarted ? "bg-gray-50" : report.beacon ? "bg-amber-50" : "bg-green-50"}`}>
        <div className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-xs font-bold uppercase tracking-wide ${!report.planStarted ? "bg-gray-100 text-gray-600" : report.beacon ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800"}`}>
            {!report.planStarted ? "Not started" : report.beacon ? "Largest gap" : "On track"}
          </span>
        </div>
        <p className={`mt-2 text-sm font-medium ${!report.planStarted ? "text-gray-700" : report.beacon ? "text-amber-900" : "text-green-900"}`}>
          {report.summary}
        </p>
        {report.beacon && (
          <p className="mt-1 text-xs text-amber-800">{report.beacon.evidence}</p>
        )}
      </div>

      <div className="mx-5 mt-4 grid gap-3 rounded-lg border border-gray-100 bg-gray-50 p-4 sm:grid-cols-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Goal</p>
          <p className="mt-1 text-sm font-medium text-gray-900">
            {report.targets.goalSeconds !== null ? formatGoalTime(report.targets.goalSeconds) : "—"}
            {report.targets.goalPaceMinutesPerMile !== null
              ? ` · ${formatGoalPace(report.targets.goalPaceMinutesPerMile)}`
              : ""}
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Heart rate</p>
          <p className="mt-1 text-sm text-gray-700">{formatHeartRateTargets(report.targets.heartRate)}</p>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Power</p>
          <p className="mt-1 text-sm text-gray-700">
            {report.targets.power
              ? formatPowerTargets(report.targets.power)
              : "Not configured on this plan"}
          </p>
          {report.targets.powerBasis?.source === "measured" && (
            <p className="mt-1 text-xs text-gray-500">{report.targets.powerBasis.note}</p>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-[1.8fr_1fr_1fr_1fr] gap-3 border-b border-gray-100 bg-gray-50 px-5 py-3 text-xs font-semibold uppercase text-gray-500">
        <span>Metric</span>
        <span>Plan</span>
        <span>Actual</span>
        <span>Status</span>
      </div>
      <div className="divide-y divide-gray-100">
        {report.metrics.map((metric) => {
          const isEffort = metric.key === "hr_effort" || metric.key === "power_effort";
          const isExpanded = isEffort && expandedKeys.includes(metric.key);
          const metricVariance = formatPlanDelta(metric.delta, metric.unit);
          return (
            <div key={metric.key}>
              <div className="grid grid-cols-[1.8fr_1fr_1fr_1fr] gap-3 px-5 py-3 text-sm">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-gray-900">{metric.label}</p>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tierClass[metric.tier]}`}>
                      {tierLabel[metric.tier]}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">{metric.evidence}</p>
                  {metric.components.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-xs text-gray-500">
                      {metric.components.map((component) => {
                        const target = component.zoneKey
                          ? formatComponentTarget(metric, component.zoneKey, report.targets)
                          : null;
                        const variance = formatPlanDelta(component.delta, component.unit);
                        return (
                          <li key={component.label}>
                            {component.label}
                            {target ? ` (${target})` : ""}: {formatValue(component.planned, component.unit)} plan /{" "}
                            {formatValue(component.actual, component.unit)} actual
                            {variance ? ` (${variance})` : ""}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {isEffort && (
                    <button
                      type="button"
                      onClick={() => toggleExpanded(metric.key)}
                      aria-expanded={isExpanded}
                      className="mt-1.5 text-xs font-semibold text-enduro-700 hover:text-enduro-800"
                    >
                      {isExpanded ? "Hide effort breakdown" : "Effort breakdown"}
                    </button>
                  )}
                </div>
                <p className="text-gray-700">{formatValue(metric.planned, metric.unit)}</p>
                <div>
                  <p className="text-gray-700">{formatValue(metric.actual, metric.unit)}</p>
                  {metricVariance && (
                    <p className="mt-0.5 text-xs text-gray-400">{metricVariance} vs plan</p>
                  )}
                </div>
                <div>
                  <span className={`rounded px-2 py-1 text-xs font-semibold ${!report.planStarted ? "bg-gray-100 text-gray-600" : directionClass[metric.direction]}`}>
                    {!report.planStarted && metric.direction === "behind" ? "Below opening block" : directionLabel[metric.direction]}
                  </span>
                  <p className="mt-2 text-xs text-gray-500">{formatPercent(metric.completionRatio)} of plan</p>
                </div>
              </div>
              {isExpanded && <EffortDrilldown metric={metric} targets={report.targets} />}
            </div>
          );
        })}
      </div>
      <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-400">
        Only validated or provisional metrics can be the beacon. Context-only rows are shown for
        transparency and are never presented as impact.
      </p>
    </div>
  );
}

function formatShortDate(value: string): string {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function formatMinutes(value: number): string {
  return Number.isInteger(value) ? `${value}` : value.toFixed(1);
}

function contributionTotal(entry: ImpactBeaconEffortContribution): number {
  return entry.marathonMinutes + entry.thresholdMinutes + entry.vo2Minutes;
}

/**
 * The effort drilldown behind an effort metric's actual side: the zone bands
 * the metric measures against, then every sampled run's recorded minutes per
 * zone, biggest contributor first. This is what lets a total like "486 min
 * marathon effort" be traced back to the specific runs that produced it.
 */
function EffortDrilldown({
  metric,
  targets,
}: {
  metric: ImpactBeaconMetricStatus;
  targets: ImpactBeaconTargets;
}) {
  const isHeartRate = metric.key === "hr_effort";
  const bands = isHeartRate
    ? formatHeartRateTargets(targets.heartRate)
    : targets.power
      ? formatPowerTargets(targets.power)
      : "Not configured on this plan";
  const definition = isHeartRate
    ? "Minutes recorded with heart rate inside each band, from stored run samples. Intervals longer than 30 seconds and stationary time are excluded."
    : "Minutes recorded with measured sensor power inside each band. Modeled power is never counted.";

  return (
    <div className="border-t border-gray-100 bg-gray-50 px-5 py-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Bands measured</p>
      <p className="mt-1 text-xs text-gray-700">{bands}</p>
      <p className="mt-1 text-xs text-gray-500">{definition}</p>
      {!isHeartRate && targets.powerBasis?.source === "measured" && (
        <p className="mt-1 text-xs text-gray-500">{targets.powerBasis.note}</p>
      )}

      <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
        Recorded minutes by run
        {metric.contributions.length > 0
          ? ` · ${metric.contributions.length} run${metric.contributions.length === 1 ? "" : "s"}`
          : ""}
      </p>
      {metric.contributions.length === 0 ? (
        <p className="mt-1 text-xs text-gray-500">
          No runs with {isHeartRate ? "heart-rate" : "measured power"} samples in the compared window.
        </p>
      ) : (
        <div className="mt-1 max-h-64 overflow-y-auto rounded border border-gray-100 bg-white">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-gray-50 text-gray-500">
              <tr>
                <th className="px-2 py-1.5 text-left font-semibold">Date</th>
                <th className="px-2 py-1.5 text-right font-semibold">Miles</th>
                <th className="px-2 py-1.5 text-right font-semibold">Marathon</th>
                <th className="px-2 py-1.5 text-right font-semibold">Threshold</th>
                <th className="px-2 py-1.5 text-right font-semibold">VO2</th>
                <th className="px-2 py-1.5 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {metric.contributions.map((entry, index) => (
                <tr key={`${entry.date}-${index}`}>
                  <td className="px-2 py-1 text-gray-700">
                    {formatShortDate(entry.date)}
                    {entry.race && (
                      <span className="ml-1 rounded bg-amber-50 px-1 text-[10px] font-semibold uppercase text-amber-700">Race</span>
                    )}
                  </td>
                  <td className="px-2 py-1 text-right text-gray-600">{entry.miles.toFixed(1)}</td>
                  <td className="px-2 py-1 text-right text-gray-700">{formatMinutes(entry.marathonMinutes)}</td>
                  <td className="px-2 py-1 text-right text-gray-700">{formatMinutes(entry.thresholdMinutes)}</td>
                  <td className="px-2 py-1 text-right text-gray-700">{formatMinutes(entry.vo2Minutes)}</td>
                  <td className="px-2 py-1 text-right font-medium text-gray-900">{formatMinutes(contributionTotal(entry))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

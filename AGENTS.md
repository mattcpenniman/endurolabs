# EnduroLab — Project Context for AI Agents

## What is this project?
A **science-backed marathon training planner** that generates personalized week-by-week training plans based on runner profiles, pace zones, and goal race times. Built around Daniels' Running Formula methodology with Apple Watch power data integration.

## Tech Stack
- **Framework:** Next.js 15 (App Router)
- **Language:** TypeScript (strict mode, `@/*` path alias to `src/`)
- **Styling:** Tailwind CSS 3.4 + `@tailwindcss/typography` plugin + custom CSS design tokens
- **Testing:** Vitest 3 + jsdom environment
- **Charts:** Recharts
- **Utilities:** dayjs (dates), ics (calendar export)
- **Fonts:** Inter (sans), JetBrains Mono (mono) — defined as CSS custom properties

## Architecture

```
src/
├── app/
│   ├── layout.tsx          # Root layout, metadata, minimal shell
│   ├── globals.css         # Tailwind directives, design tokens, base reset, utility components
│   ├── api/                # Plan, stats, auth, and Garmin integration routes
│   └── components/         # UI components organized by domain
│       ├── charts/         # Recharts visualizations (mileage trends, long run progression)
│       ├── layout/         # Header, navigation, containers
│       ├── onboarding/     # Runner profile input forms
│       └── plan/           # Plan display, weekly/daily views
├── lib/
│   ├── activities/         # Persisted activity API models
│   ├── analytics/          # Power/HR fitness and plan comparison models
│   ├── db/                 # Drizzle client and PostgreSQL schema
│   ├── garmin/             # Authentication, summary/detail mapping, ingestion
│   └── training/           # Core training logic (pure functions, no UI deps)
└── test/                   # Vitest domain, Garmin, analytics, and smoke tests
```

## Domain Models (key types)

| Type | Purpose |
|------|---------|
| `RunnerProfile` | User inputs: mileage history, PRs, goal time, race date, available days, injury history |
| `PaceZones` | Calculated training paces (easy range, marathon, threshold, VO2, recovery) + RPE descriptors |
| `PowerZones` | Optional Apple Watch power equivalents (watts) for each pace zone |
| `Workout` / `WorkoutSegment` | Single workout with structured segments (distance, pace, power, effort, reps) |
| `DailyPlan` / `WeeklyPlan` | Day and week structures within the generated plan |
| `MarathonPlan` | Complete plan: runner profile, zones, phases, weeks, goal assessment, risk warnings |
| `GoalAssessment` | Feasibility rating + reasoning for the runner's goal time |
| `TrainingPhase` | `base` → `marathon_build` → `peak_taper` |

### Persisted Running Data

| Table | Purpose |
|-------|---------|
| `run_activities` | Provider activity summaries, plan matching, analytics inclusion, quality score, and detail-ingestion status (`sample_count`, `samples_fetched_at`) |
| `activity_samples` | High-resolution activity metrics keyed by `(activity_id, elapsed_seconds)`: time, distance, HR, power, speed, elevation, grade, cadence, GPS, and temperature. **Not all columns are reliably populated** — real Garmin detail omits `distance_meters` and `grade` (null across samples); rely on `run_activities.distance_meters` for distance and derive slope from `elevation_meters` + `speed_meters_per_second` |
| `weight_measurements` | Timestamped body weight used for W/kg analytics |
| `fitness_snapshots` | Versioned plan-headline analytics cache keyed by user, time window, power source, and algorithm version |

## Garmin Data Ingestion

- Daily wellness steps are separate from activities: `/api/integrations/garmin/steps` loads/imports owner-scoped calendar totals in at most 28-day ranges, with nullable missing-day checkpoints and the existing connection lease. Saved plan weeks import lazily and show footprint badges (including rest days); steps never alter mileage/scores or public shares. Apply `scripts/add-garmin-daily-steps.sql` before deployment. `npm run steps:backfill -- --email EMAIL --since YYYY-MM-DD --through YYYY-MM-DD` previews a bounded historical import; `--apply` requires operational authorization. See `docs/garmin-daily-steps.md`.

- Running dynamics persist real per-sample traces plus supplemental summaries in nullable fractional cm/ms/percentage-point fields. LEFT balance is explicit; missing/zero/invalid metrics remain null and percentages are never multiplied by 100. `activity-detail.mjs` is shared with the standalone sample script; `running-dynamics.mjs` owns summary aliases/ranges. Apply `scripts/add-running-dynamics.sql` before compatible app/worker deployment. See `docs/running-dynamics.md`; historical production backfill is separate (VEC-1140/VEC-1138).

- Planned-run export is separate from activity ingestion: `POST /api/plan/[id]/garmin-workout` and `GarminWorkoutSyncButton` send one owned saved workout through the unofficial Garmin Connect workout service. Plan Settings also offers `GarminPlanSyncCard`: sequential full-plan export, primary then secondary on doubles (AM / first and PM / second labels), durable per-run status from GET on the same endpoint, change detection, and partial-batch resume. `plan-sync-status.ts` shares fingerprint construction with POST. `workout-sync.ts` persists write-ahead state and verified timestamps in `garmin_workout_exports`, uses the CLI's per-athlete advisory lock, updates the same remote workout ID, and moves existing schedules by schedule ID. Apply `scripts/add-garmin-workout-sync.sql` before deployment. Preserve unresolved checkpoints; never clear them or replay unknown writes. See `docs/garmin-workout-sync.md`. Workout editor resizing lives in the pure `training/workout-edit.ts` so displayed totals and executable steps change together.
- Summary sync: `src/app/api/integrations/garmin/sync/route.ts`
- Detail API: `src/app/api/integrations/garmin/samples/route.ts`
- Detail mapping: `src/lib/garmin/activity-detail.ts`
- Idempotent sample persistence: `src/lib/garmin/sample-ingestion.ts`
- Foreground refresh runs in order: incrementally upsert summaries, ingest recent missing detail, compute summary quality, then allow the stats read. Summary discovery uses `garmin_connections.last_sync_at` as a 15-minute TTL and fetches from the newest persisted Garmin activity through a captured current-time boundary.
- Detail rows upsert on `(activity_id, elapsed_seconds)`; do not replace this with duplicate inserts.
- Garmin fetches use the stored encrypted session and a fixed concurrency of 2 to limit proxy pressure.
- Background OAuth keep-alive: the existing `garmin:worker` polls protected `/api/internal/garmin-session-maintenance`, checks one due connected account with a fenced connection lease, and persists encrypted refreshed sessions independently of activity sync. Apply `scripts/add-garmin-session-maintenance.sql` before compatible app rollout. No background password login/MFA bypass or guaranteed one-year token lifetime; see `docs/garmin-session-maintenance.md`.
- Session lifetime is handled by `openGarminSession()` in `src/lib/garmin/client.ts`: it rotates the OAuth2 access token while it is still valid (within an hour of expiry) and always returns the newest session for the caller to persist, so active accounts never reach the expired-token path.
- "Remember me" (`garmin_connections.remember_me`) seals the Garmin password in `garmin_connections.encrypted_password` with the same `GARMIN_TOKEN_ENCRYPTION_KEY`. When a session can no longer be refreshed, sync and jobs re-authenticate with it; connections in `error` stay workable for those accounts.
- If that re-login needs a one-time code, `GarminMfaRequiredError` parks the connection at `status = 'mfa_required'` (durable jobs wait without burning retries) so the runner can forward the code into the existing verification form. Never log, return, or display the stored password.
- `garmin-connect-client` hardcodes `rememberMe: false` and `rememberMyBrowser: false` in Garmin's own login and MFA payloads; "Remember me" is implemented server-side with sealed credentials instead, so do not assume the vendor flag is set.
- `samples_fetched_at` records an attempted successful response; `sample_count = 0` can be valid when Garmin returns no time-series metrics.
- Empty detail responses are not terminal: Garmin can return no metrics while an activity is still processing, so activities from the last 14 days with `detail_fetch_status = 'empty'` and fewer than 4 attempts are refetched on a 2 h/6 h/12 h backoff (`src/lib/garmin/detail-retry.ts`).
- `quality_score` uses the versioned `detail-v1` formula in `src/lib/analytics/activity-quality.ts`: HR coverage, power coverage, GPS coverage, duration coverage, and steady-state share. The sample-analytics threshold is 60; empty detail scores 0.
- The Garmin detail payload does **not** reliably include per-sample distance or grade. Real stored detail has `activity_samples.distance_meters` null across samples and `grade` null, while `elevation_meters`, `speed_meters_per_second`, `latitude`/`longitude`, `heart_rate`, and `power` are ~98-99% populated.
- Do not read per-sample `distance_meters` or `grade` as if they were present. Use `run_activities.distance_meters` (the activity summary) for distance, with a speed×Δt integral as a fallback, and derive grade/slope from consecutive pairs: `slope = Δelevation_meters / (avg speed × Δt)`.
- The elevation/grade analytics (`src/lib/analytics/elevation-grade.ts`) buckets samples as flat (`|slope| < 2%`), climbing (`slope > 0`), or descending (`slope < 0`). Per-sample power is reported only when the caller explicitly marks it as measured sensor power; never present modeled speed-to-power as grade-specific power.
- `summarizeTimeAtEffort()` in `src/lib/analytics/time-at-effort.ts` buckets stored sample time into recovery/easy/marathon/threshold/VO2. Heart rate uses the linked plan's `heartRateZones` with cumulative upper ceilings; power buckets only when the activity carries measured sensor power (`power_source` not `estimated_*`) against `powerZones`, never modeled values. Intervals longer than 30 seconds and stationary intervals are dropped, and metric-missing time is reported as `unclassifiedSeconds`. `GET /api/activities/[id]` exposes it beside `splits`.
- The dev seed creates synthetic fixtures only. Production Garmin ingestion removes timestamp-inconsistent seed rows when real detail is imported.
- Historical summary import: `npm run garmin:history -- --since YYYY-MM-DD`
- Missing/all detail backfill: `npm run samples:backfill -- --only-missing` or `npm run samples:backfill`
- Dynamics-only historical refetch: `npm run dynamics:backfill -- --email EMAIL [--since YYYY-MM-DD] [--through YYYY-MM-DD] [--limit N]`; DB-only inventory by default, explicit `--apply`, versioned durable checkpoints, atomic dynamics-only patches and scoped before/after coverage. Apply `scripts/add-dynamics-backfill.sql` during authorized rollout first. See `docs/running-dynamics-backfill.md` for retries, lease recovery and cancellation. Old sample timestamps/summary values never establish dynamics completeness. Production execution remains VEC-1138.
- Detail-derived summary recompute: `npm run summaries:recompute` (preview with `npm run summaries:recompute -- --dry-run`; target a user with `--email runner@example.com`).
- `summaries:recompute` is DB-only and does not contact Garmin. It processes activities one at a time, always refreshes `sample_count` and `quality_score`, and rebuilds distance, duration, moving duration, average/max HR, average power, and cadence only when stored detail covers at least 95% of the original duration. Partial traces retain their provider summary metrics; valid empty responses score 0.
- Standalone Garmin scripts load `.env` and require `GARMIN_TOKEN_ENCRYPTION_KEY` to decrypt the existing connection. Never generate a replacement key while encrypted sessions remain in the DB.
- The summary recompute script only needs `DATABASE_URL`; unlike Garmin history/detail scripts, it does not decrypt or update Garmin sessions.
- Garmin sync owns `run_activities.average_power`; calculated summary power is stored independently in `calculated_power`. After each summary sync, the athlete-specific speed model refreshes `calculated_power` for every valid Garmin activity. API serializers prefer Garmin power and fall back to calculated power.

## Run Execution Scores

- `run-score-v3` (`src/lib/analytics/run-score.ts`) is an explainable execution coaching heuristic, not a validated readiness/fitness metric. Fixed weights: cadence 30%, prescribed effort 50%, planned distance 20%. Missing components are omitted and weights renormalized; badge/summary partial counts must stay visible.
- Cadence normalizes Garmin single-leg values, earns full credit at/above 180 spm, and falls linearly to zero at/below 170 spm. It uses time-weighted trace values when coverage passes, otherwise provider summary cadence.
- Effort grades measured sensor watts only against explicitly runner-anchored plan power (never modeled watts). Otherwise it uses Minetti grade-adjusted pace, deriving slope from a >=30-second elevation/speed window. No per-sample distance/grade columns are required. Effort needs >=2 minutes and >=50% coverage; intervals >30 seconds and stationary intervals are omitted.
- Work/recovery targets follow prescribed segment times, including repeated-interval recoveries; the UI labels this approximation. Full effort credit is earned at any pace at or below the band’s upper bound; only a pace above the upper bound loses credit, zero at 25% above it. Measured anchored watts keep the symmetric band rule. Distance earns full credit within 5% of the matched workout, zero at 50% deviation. Unmatched runs default to Easy, using the linked plan's zones or the athlete's owned current plan when no linked plan is usable; they never gain a distance target. The authenticated run Score tab saves `run_activities.effort_override` (recovery/easy/marathon_pace/threshold/vo2, or null for automatic), immediately refreshing run and aggregate scores. Apply `scripts/add-run-effort-override.sql` or `npm run db:push` before deployment. Missing zones leave the Easy label visible but effort unscored. Easy pace bounds are ordered numerically before grading (legacy zone min/max names run slow-to-fast).
- Scores persist in `activity_analytics`, unique by activity/version. `loadRunScores` fingerprints summary/detail metadata plus the matched workout and zones so plan edits and re-matching refresh the cache. Detail ingestion recomputes scores. Week and phase summaries are equal-run means, omitting missing scores and `excludedFromAnalytics` runs; they display scored/total and partial counts.
- DB-only historical backfill: `npm run scores:backfill -- [--email runner@example.com] [--apply] [--json]`. Default is preview of all stored runs; `--apply` upserts without contacting Garmin. The plan run rows and Run card Score tab expose the result; summary-only runs can open the card.

## Modeled Missing Power

- Newport Marathon 2026 has 21 measured-power activities from April 1-19, 2026 and 206 earlier null-power activities from November 17, 2025 through April 1, 2026.
- The athlete-specific summary model is `watts = -33.526863 + 117.849963 * speed_meters_per_second`. Speed is activity distance divided by moving duration, falling back to total duration.
- Do not reuse these coefficients for another athlete or plan. Refit and validate with `npm run power:analyze -- --plan-id UUID`; add `--apply` only after its accuracy gates pass.
- Newport summary validation: leave-one-run-out MAE 4.7 W, RMSE 6.0 W, bias 0.0 W, and R2 0.934. A 14-run near-term temporal holdout produced MAE 14.9 W, RMSE 16.4 W (5.1%), and bias 14.9 W.
- The 206 original Newport estimates range from 254-389 W. Summary estimates are stored only in `run_activities.calculated_power`; `average_power` remains Garmin-owned and `activity_samples.power` remains null so modeled data cannot be mistaken for sensor measurements.
- The stats page displays distance-weighted average power separately. A leading `~` and dashed chart lines indicate weeks containing modeled summaries.
- For modeled weekly Power @ 140, `src/lib/analytics/modeled-power.ts` refits the speed/power relationship from measured summaries. `loadModeledFitnessWindowData()` applies it to stored speed samples in memory, then the normal 30-second lagged-HR pipeline computes Power @ 140. Synthetic sample power is never persisted.
- Exact downstream Newport backtest: modeled versus measured plan headline Power @ 140 was 338.6 W versus 336.1 W (2.5 W error). Leave-one-week-out validation across three measured weeks produced MAE 10.1 W, RMSE 10.4 W, bias -4.6 W, and maximum absolute error 13.7 W; none of the three estimates extrapolated beyond the observed HR range.
- Per-activity modeled Power @ 140 is not approved: leave-one-activity-out MAE was 26.4 W, RMSE 34.0 W, and maximum error 64.7 W. Keep modeled Power @ 140 limited to weekly/plan trends and visually distinct from measured Power @ 140.
- Re-run the exact downstream validation with `npm run power:p140-backtest -- --plan-id UUID`.

## Race Performance Analysis

- Private race certificates/photos and online-results links live on `/races` in `RaceResourcesCard`. Apply `scripts/add-race-resources.sql` before deployment; `race_resources` and `race_attachments` store links and bounded base64 files in PostgreSQL. Resources are owner-only and separate from canonical prediction evidence/public shares. See `docs/race-resources.md` for API routes, limits, and backups.

- The next race-prediction workflow starts with the read-only CLI: `npm run race:analyze -- --email runner@example.com` or `npm run race:analyze -- --plan-id UUID`.
- The authenticated product UI is `/race-predictor`; its API is `GET /api/race-predictor`. The endpoint returns 5K, 10K, 10-mile, half-marathon, and marathon forecasts, or a custom forecast with `?distanceMiles=N` (0.5-100 miles).
- UI/API response construction lives in `src/lib/analytics/race-predictor.ts` and must reuse the same pure forecast functions as the CLI so displayed predictions and backtests cannot drift.
- The Race Predictor labels uncertainty as a `90% historical range`, not a calibrated confidence interval. Keep the explanatory disclaimer visible anywhere the range is displayed.
- Add `--as-of YYYY-MM-DD` for a historical cutoff, `--lookback-days N` for the training window (minimum 28, default 112), and `--json` for complete machine-readable feature rows.
- The CLI builds one leakage-aware row per tagged historical race and current plan target. It reports trailing mileage, consistency, long-run exposure, time at marathon-or-faster HR effort, elevation, HR/power coverage, plan intent/adherence, and a latest-prior-race Riegel baseline backtest.
- Feature construction lives in `src/lib/analytics/race-performance-analysis.ts`; keep it pure and reuse it for future forecast models rather than rebuilding SQL-specific features.
- The current `race-evidence-v1` candidate converts every eligible prior 5K-through-marathon result with Riegel, then takes a weighted median. Fixed weights use a 180-day recency half-life, exponential source/target-distance similarity, and a 1.5x same-distance multiplier; evidence older than five years is excluded.
- `race-execution-v1` (`src/lib/analytics/race-execution.ts`) classifies each race from its own samples: positive split, heart-rate/power/cadence fade, and closing-10K degradation. `recomputeRaceExecution` persists it per activity in `activity_analytics` during detail ingestion; backfill existing rows with `npm run execution:backfill` (add `--apply` to persist; the default is a preview).
- Evidence rows carry `executionQuality` and a fixed `executionWeight`. Down-weighting execution-limited races at 0.5 was tested and worsened the rolling-origin backtest (forecast MAE 5:48 -> 6:44, `forecastImprovedMedianAbsoluteError` false), so `FORECAST_EXECUTION_LIMITED_WEIGHT` stays 1 and the predictor labels those races as execution-limited instead. Do not enable a non-neutral weight without a passing gate.
- The candidate is evaluated with expanding-window rolling origins against the latest-prior-race baseline. On the current primary-athlete dataset (15 comparable historical predictions), candidate MAE is 5:40 versus 8:20, mean absolute error is 5.43% versus 7.37%, and candidate results are 8 wins, 5 ties, and 2 losses. Treat this as athlete-specific exploratory validation, not population evidence.
- Forecast ranges use the empirical 5th and 95th percentiles of strictly prior rolling log errors. They require at least five prior errors, are labeled low confidence below ten, and must be described as 90% historical-error ranges rather than calibrated prediction intervals.
- Training and plan features are context only in `race-evidence-v1`; they do not adjust the point prediction. Do not fit coefficients to mutable historical plan data or this small set of correlated races.
- All activity and log inputs must be strictly earlier than the prediction date. Never include the target race, future plan adherence, later fitness snapshots, current PR fields without an as-of date, or weather observed after a forecast was issued.
- `run_activities.event_type = 'race'` is a Garmin-tagged GPS activity, not an official result. The current analysis has no chip time, official distance, DNF/DNS, course identity, or verified race-day weather.
- Plan JSON and log rows are mutable. Historical rows expose `mutableAfterPrediction`; do not treat affected plan features as leakage-safe until immutable prediction snapshots exist.
- The Riegel output is an auditable baseline, not the product forecast. It does not account for marathon durability, course, weather, fatigue, or execution.
- `calculated_power` is derived from speed. The CLI reports its coverage separately but never uses it as independent evidence for a pace prediction.
- Validate future models with rolling-origin race backtests and athlete-held-out folds. Compare against goal time, PR, latest same-distance race, and Riegel equivalents; report MAE/RMSE, bias, interval coverage, and probability calibration.
- Do not display a goal-achievement probability until it is calibrated out of sample. The intended product output is predicted finish time, uncertainty interval, goal probability, confidence, and the strongest positive/negative drivers.
- Training features now include time at effort: `buildRaceTrainingFeatures` aggregates `hrEffortMinutes*` / `powerEffortMinutes*` at marathon-or-faster intensity from `activity_samples` (via `summarizeTimeAtEffort` and the activity-linked plan's zones). Power effort requires measured sensor power; modeled power is never bucketed. `race:analyze` loads samples by default (`--no-effort` skips it); the shared DB loader is `src/lib/analytics/race-analysis-loader.ts`.

## Readiness Metric Validation and the Impact Beacon

- `npm run readiness:validate -- [--email runner@example.com] [--as-of YYYY-MM-DD] [--lookback-days 112] [--horizons 7,28,84] [--json]` is the read-only ranking of the candidate readiness metrics (volume, long-run exposure, consistency, minutes at HR effort, minutes at power effort) with the rolling-origin race backtest and athlete-held-out folds. It pools pairs across horizons and reports MAE/RMSE/bias, wins/ties/losses, and the promotion decision.
- The harness, the fixed promotion policy, and the frozen promotion table live in `src/lib/analytics/readiness-metrics.ts` (`evaluateReadinessMetrics`, `evaluateReadinessPromotionGate`, `READINESS_METRIC_PROMOTIONS`, `beaconReadinessMetrics`). Do not hand-edit tiers from intuition; re-run validation and record the run.
- The plan-vs-actual impact beacon (VEC-341) may highlight only the metrics in `beaconReadinessMetrics()` (tier `validated` or `provisional`). Rejected metrics must not be rendered as impact reasons even when the plans differ on them.
- `GET /api/plan/[id]/impact-beacon` returns the `impact-beacon-v2` report for a user-owned plan: where the athlete stands plan vs actual on all five readiness metrics, plus the largest behind-plan gap among the beacon whitelist. The planned side is the plan's own schedule through today with the in-progress week pro-rated; the actual side merges the plan's Garmin activities with completed manual logs and computes time at effort from stored samples through each activity's linked plan zones. That is `mode: "plan_to_date"`.
- Before a plan starts, the report uses `mode: "opening_block"` for context only: the planned side is the plan's first `IMPACT_BEACON_BASELINE_WEEKS` (4) scheduled weeks and the actual side is the athlete's trailing 4 weeks of activities and completed manual logs, whichever plan those runs belong to. `baseline` carries both windows, but `gaps` is empty and `beacon` is null; the card and widget stay neutral and label shortfalls "Below opening block" rather than "Behind". Once the plan starts the `plan_to_date` behavior above applies.
- Races count in every actual-training metric — volume, long-run exposure, low-run counts, and time at effort — exactly like training runs, matching `buildRaceTrainingFeatures` in the validated readiness model. Do not re-add a race exclusion to the beacon's actual side; a marathon the athlete just ran is readiness evidence, not a metric blind spot.
- The pure builder is `src/lib/analytics/impact-beacon.ts` (`buildImpactBeacon`, `ImpactBeaconReport`, `planStartDate`, `impactBeaconBaselineWindow`, `impactBeaconComparisonWindow`, `resolveBeaconPower`); it consumes `summarizeTimeAtEffort` output and `beaconReadinessMetrics()`. `impactBeaconComparisonWindow` is the single definition of the compared actual window (plan-to-date or trailing opening block); the plan-scoped loader filters its derived power zones with it too, so the displayed targets and the effort buckets cannot drift. Rejected metrics are still reported with `impactEligible: false` and can never appear in `gaps`/`beacon`; only an explicit `beaconMetrics` override (tests, future validation runs) may whitelist one. The plan-scoped loader lives in `src/lib/analytics/plan-impact-beacon-loader.ts`; it passes `resolveBeaconPower(...).zones` to `loadTimeAtEffort` as a fallback for activities whose linked plan carries no power zones, so measured sensor power still buckets where the beacon already displays power targets. The validated readiness features (`buildRaceTrainingFeatures`) keep requiring plan power zones; that fallback is beacon-only.
- The plan page Score Card tab renders `ImpactBeaconCard`, which fetches the report and highlights the beacon; context-only rows must stay visibly labeled and never be presented as impact. Do not badge a rejected metric as an impact driver anywhere else.
- Every plan page tab also renders the floating `ImpactBeaconWidget` (lower right): `impactBeaconLevel()` is `neutral` while `planStarted` is false. After the start it is `red` when an eligible metric is behind, `amber` when only a context-only metric is behind, and `green` otherwise. Missing data alone never triggers an alert. It opens a popup with the same report and a shortcut to the Score Card tab. Both the card and widget fetch with `cache: "no-store"` and the route sends `Cache-Control: no-store`, because the report is request-time and must never be served stale.
- Both surfaces also show the plan's goal targets (`report.targets`): goal time and marathon pace, the HR bpm range for marathon/threshold/VO2 effort from `paceZones.heartRateZones`, and the power anchors for the same zones. Power precedence: explicit runner-provided anchors (`runnerProfile.appleWatchPowerData.marathonPower`, the only branch `calculatePowerZones` treats as anchored) win and report `powerBasis.source: "plan"`; otherwise the anchors are derived from the athlete's own measured run summaries with the same athlete-specific speed-to-power fit that powers `calculated_power` (`fitSpeedPowerModel`), evaluated at each plan pace zone, reported as `source: "measured"` with the measured-run count, and anchors outside the measured pace range carry `extrapolated: true` and render with a leading `~`; only when no measured fit exists does the plan's pace-estimated fallback `powerZones` show (also `source: "plan"`). Only say "Not configured on this plan" when none of the three exists. The measured fit uses only runs inside the beacon's compared window and never writes `average_power` or sample power. That one resolved zone set serves both the displayed anchors and the beacon's own power-effort buckets (a run may bucket its measured sensor power against the measured fit when its linked plan has no power zones); the validated readiness features still bucket power only against plan zones.
- Both beacon surfaces break the HR/power effort rows into their marathon/threshold/VO2 components (`zoneKey` on `ImpactBeaconComponent`): the Score Card shows planned/actual minutes per zone with the zone's bpm or watt anchor (`formatComponentTarget` in `beacon-format.ts`) plus the plan-vs-actual variance, and the widget lists each zone as planned → actual (variance), including zones the plan scheduled no work for but the athlete recorded time in. Every component and metric carries `delta` (actual − planned, null when either side is missing), rendered by `formatPlanDelta`; the widget also appends the metric-level variance beside "actual · planned". Keep the displayed anchor and the bucketing boundary from the same `resolveBeaconPower` resolution.
- The Score Card's effort rows carry an `EffortDrilldown` toggle: the zone bands the metric measures against (the same `report.targets`, plus the measured-fit note) and every sampled run's recorded minutes per zone, biggest contributor first, so a total like "486 min marathon effort" traces back to specific runs. Data is `ImpactBeaconMetricStatus.contributions` (`ImpactBeaconEffortContribution`: date, miles, race flag, per-zone minutes), computed by `effortContributions()` for effort metrics only and only for runs whose samples bucketed for that source; it is empty when no run has samples, and runs after the cutoff never appear. The widget popup keeps the compact summary and the Score Card shortcut.
- User-level power anchors live in `users.power_zone_defaults` (jsonb, validated by the pure `src/lib/training/power-anchors.ts`). The Profile page's Power zones form is the only writer: saving stores the defaults, applies them to the current plan via `applyPowerZoneDefaultsToCurrentPlan` (`src/lib/profile/power-zone-plan.ts`) and recomputes pace/power zones. `POST /api/plan/generate` merges stored anchors into a new plan when the runner asked for power but supplied no anchors (`mergePowerZoneDefaults`), the onboarding power checkbox is preselected from the stored `hasPower`, and `planner:recommend --create` merges them too. These are the explicit anchors the beacon reports as `powerBasis.source: "plan"`; save into this column rather than adding another power-settings store.
- The metric effects stay fixed and unfitted in `computeReadinessAdjustment` (`race-performance-analysis.ts`); validation decides which metrics are promoted, never fits coefficients. `DEFAULT_READINESS_METRICS` (the incumbent `race-training-readiness-v1`) does not change when a metric is promoted, so the product forecast cannot shift silently.
- Promotion policy: at least 8 common rolling-origin pairs; MAE improvement ≥ 0.15% of mean actual time; wins > losses; the median absolute error improves on the pairs the metric actually moves; marathon-only MAE regression ≤ 0.1%; metric coverage ≥ 50% of pairs. Athlete-held-out folds are required for a `validated` tier; with one athlete the tier is `provisional` and must be labeled athlete-specific.
- 2026-09-28 run (1 athlete, 13 races, 34 pooled pairs, as-of 2026-09-28): base `race-evidence-v1` MAE 5:31, RMSE 7:28, bias +2:08. Promoted: long-run exposure (MAE 5:18, −14 s / 0.19%, 7W/4L) and volume (5:20, −11 s / 0.15%, 11W/6L), both provisional. Rejected: consistency (2 s worse), HR effort (94% coverage, MAE 14 s worse, 3W/13L, marathon-only +36 s), power effort (0% coverage — no stored plan carries power zones). Re-run after a second athlete has race history or after power zones exist.
- `race:analyze` and `readiness:validate` both read through `loadRaceAnalysisDataset`, which normalizes legacy double-encoded `plan_data` (those plans used to be dropped from coverage) and computes per-activity time at effort in bounded sample batches.

## Goal-Directed Planner CLI

- `planner:recommend --pace-history` implies `--history` and adds read-only `pace-history-v1` evidence. Actual recorded run paces and completed blocks are primary: JSON includes every run's provider-distance moving/elapsed pace, sample raw-pace/HR/GAP distributions, measured watts, coverage, and longest sustained near-goal blocks. Human output lists long runs and strongest raw-speed blocks. Actual classification never uses prescribed workout labels. Fixed selected-plan reference zones make cycles comparable but are not historical physiological thresholds; prescribed named segments remain a separate intent comparison. GAP and sustained raw blocks smooth speed/elevation over >=60 seconds; raw accumulated target time is unsmoothed. Power zones require explicit runner anchors; sensor averages remain available without anchors and modeled watts are excluded. Reject impossible moving summaries in favor of valid elapsed time; report pace distance coverage. Future final-112-day windows have no observed days; the separate recent window supplies current context. Pure analysis: `src/lib/planner/pace-history.ts`; bounded read-only sample loader: `pace-history-loader.ts`. Do not combine this mode with `--create`/`--apply`.
- Add `--history` to `planner:recommend` for goal-directed historical marathon analysis: all prior race cycles, matched final-112-day scheduled/actual mileage and long-run counts, race-execution labels and result provenance, same-race alternative drafts, and evidence-linked coaching recommendations. The pure builder is `src/lib/planner/plan-history.ts`; JSON includes the versioned `history` report. It is read-only and cannot be combined with `--create`.
- `planner:recommend --email` selects `users.current_plan_id`, falling back to the newest created plan; use `--plan-id` to analyze a draft. It uses `loadRaceAnalysisDataset` for canonical-result deduplication and prediction exclusions. Activities on/after `--as-of` are excluded; historical schedules are current mutable snapshots, not leakage-safe forecast features. Actual cycle volume is activity-only (manual-only runs may be missing). The displayed 28-day weekly average is the total divided by four.
- `npm run planner:recommend -- --email runner@example.com` (or `--plan-id UUID`) is the Phase 1 read-only analysis: forecast, goal gap, training state, limiting factors, recommendations, and safety gates. `--as-of YYYY-MM-DD` sets a leakage-safe cutoff and `--json` emits the versioned `planner-v1-alpha` payload.
- `--create` generates a fresh plan for a target race from the athlete's most recent stored plan (or the `--plan-id` plan):
  `npm run planner:recommend -- --email runner@example.com --create --race-date 2027-04-17 --goal 2:59:59 --name "Newport Marathon 2027" --weeks 28`
- Creation requires `--race-date` and `--goal` and currently supports marathon plans only. `--name` labels the race; `--weeks N` (14-28) overrides the auto-derived length; `--max-weekly-mileage`, `--max-long-run`, `--days Mon,Wed,...` (sets the training-day count), `--long-run-day`, `--no-doubles`, and `--reset-weekly-overrides` apply constraints. Without `--reset-weekly-overrides` the base plan's per-week mileage and intensity overrides carry over.
- `--create` is preview-only until `--apply`; `--apply --set-current` inserts the new plan row and points `users.current_plan_id` at it. It refuses to apply when any calendar or safety gate returns `refuse` and never overwrites an existing plan.
- Calendar gates require the generated plan to start today or later, match the requested race date, cover race week, and stay within 14-28 weeks. The race week is the final plan week; a Saturday race therefore ends the plan on Sunday.
- Profile merging and calendar validation live in the pure `src/lib/planner/plan-creation.ts` (`buildCreateProfile`, `validateCreateOptions`, `validatePlanCalendar`, `summarizePlan`); keep them pure and tested instead of adding logic to the script.
- The audited proposal/version tables from `reference/PLANNER_TODO.md` (Phase 3) are not implemented, so `--apply` writes no audit record and create only (not adjust) is supported. Add those tables before implementing `--adjust --apply`.
- JSONB writes through standalone postgres.js clients must use `sql.json(value)`. `${JSON.stringify(value)}::jsonb` double-encodes with their default JSON serializer and corrupts `plan_data`; this bug previously affected `plan:rebuild-week --apply`. The app's shared `conn` is different: Drizzle replaces its JSON serializers with identity functions, so raw SQL on that client must pass serialized JSON directly. `saveWorkoutSyncState` documents and integration-tests that exception; do not use `conn.json(object)` for its checkpoints (VEC-1115).
- Run `npm run planner:recommend -- ... --create --json` for a machine-readable proposal (`profile`, `forecast`, `summary`, `calendarGates`, `safetyGates`, `planId` when applied).
- `npm run plan:compare -- --email runner@example.com` compares the current plan with the previous race cycle; `--plan-id A [--against B]` compares explicit plans. It reports planned volume, time near peak, long-run exposure, threshold/marathon-pace/VO2 mileage, recovery weeks, and taper reduction in human or `--json` (`plan-compare-v1`) form. Plans are labeled Before/After by creation time.
- Without `--against`, the counterpart is the same athlete's plan with the latest race date before the subject plan's race, falling back to the most recently created other plan. `plan:compare` tolerates legacy `plan_data` stored as a JSON string; it does not mutate rows.
- Plan summaries and the comparison live in the pure `src/lib/planner/plan-comparison.ts` (`summarizePlanTraining`, `comparePlanTraining`); keep metric definitions there so CLI and JSON output cannot drift.

## Conventions

### Code Style
- **Strict TypeScript** — no `any`, explicit return types on exported functions
- **JSDoc block headers** on file-level modules (see existing `models.ts`, `zone-calculator.ts`)
- **Descriptive interface names** with inline comments for non-obvious fields
- **Pure functions** in `lib/training/` — no side effects, no UI dependencies
- **Time stored as minutes** (numbers), formatted only at the UI layer via `formatTime()` / `formatPace()`

### Styling
- **Custom Tailwind colors:** `enduro.*` (brand green palette), `intensity.*` (workout type colors)
- **CSS custom properties** for theming (`--color-bg`, `--color-text`, etc.)
- **Utility classes** in `globals.css` (`.container-narrow`, `.section-padding`, `.scrollbar-thin`)
- Prefer Tailwind utility classes over custom CSS for component-level styling

### Component Organization
- Components live under `src/app/components/` grouped by domain (charts, layout, onboarding, plan)
- API routes under `src/app/api/` for server-side plan generation
- Keep UI imports one-directional: components → lib, never lib → components

### Testing
- Vitest with jsdom, globals enabled
- Tests belong in `src/test/`
- Test pure domain logic in `lib/training/` first (zone calculator, models, time utilities)
- Test Garmin payload mapping as pure logic; DB idempotency requires an integration test against PostgreSQL.

## Key Configuration

- Read-only quality-session review: `npm run plan:details -- --plan-id UUID --quality [--week N | --date YYYY-MM-DD] [--json]` (or `--email` for the current plan). Includes quality inside long/easy runs, secondary workouts and text-prescribed strides; excludes ordinary easy runs and the race. Reports source-cited documentation comparisons and weekly omissions without regenerating the plan. See `docs/quality-workout-audit.md`; pure report construction is `scripts/quality-workout-audit.mjs`.
- `package.json` scripts include app lifecycle, `db:push`, user/plan utilities, `seed:dev`, `garmin:history`, `samples:backfill`, `summaries:recompute`, `execution:backfill`, `race:analyze`, `readiness:validate`, `planner:recommend`, `plan:compare`, `plan:rebuild-week`, and Vitest commands
- `plan:rebuild-week` (`scripts/rebuild-plan-week.ts`) regenerates one stored plan week from the current generator and splices it back in, leaving every other week untouched. Defaults to the final (race) week; use `--week N` for another. Preview-first (`--apply` persists) and it refuses when the stored week start date no longer lines up or when activities/run logs already reference the replaced week's workouts.
- `tsconfig.json`: strict mode, `@/*` → `./src/*`, ES2017 target, bundler module resolution
- `vitest.config.ts`: jsdom environment, React plugin, globals true
- `next.config.js`: default (empty) config
- `tailwind.config.ts`: custom `enduro` and `intensity` color palettes, typography plugin

## Science Behind the Zones
Zone calculation uses a **VDOT approximation** derived from race times (marathon PR → half PR → goal time fallback), then applies **Daniels'-derived pace factors**:
- Easy: ~1.55× marathon pace (faster runners get lower multiplier)
- Recovery: ~1.1× easy pace
- Threshold: ~1.18× marathon pace
- VO2: ~1.3× marathon pace

Apple Watch power data is supported as optional anchors for power-based training zones.

## Periodization & Taper

- `buildMileageCurve` in `src/lib/training/plan-generator.ts` builds one mileage curve per plan; `dividePhases`, the recovery flags, and the taper all read that same curve, so they cannot drift.
- The build ramp steps current → peak in three-week blocks. Low-volume recovery weeks are flagged `isDownWeek` and drive the UI badge and safety gates. Following the elite reference, they retain scaled Q2 threshold work but use a steady-E Q1 long run (never an automatic MP finish).
- The last pre-race weeks taper to the documented percent of peak: 70% at three and two weeks out and 60% one week out (`docs/elite-training-plan.md`). Race week is built around the race itself and its training runs are excluded from the race total.
- If the documented percent is not below the previous week (a runner starting far below peak), the taper steps the previous week down by 10% instead, so every taper week still reduces.
- `runSafetyGates` compares a rebound after a down week with the pre-recovery week, not the down week itself, so the normal recovery/reload cycle does not warn.
- Both the UI (`POST /api/plan/generate`) and `planner:recommend --create` call `generatePlan`; do not add a second planning engine.

### Reference-aligned marathon sessions

- `src/lib/training/marathon-sessions.ts` maps the Q1/Q2 families in `docs/elite-training-plan.md` to weeks remaining until race day. A 24-week plan has six aerobic base weeks (strides after week 3), then the specific rotation; longer plans extend base, shorter plans retain at least three base weeks. Q1 occupies the long-run slot: M/T alternations, T/E/T endurance runs, or steady E. Q2 is separated by at least two calendar days and uses scaled threshold cruise intervals or I intervals. Elite threshold ladders/continuous blocks are adapted to capped cruise intervals; standalone R repetitions are not synthesized as VO2 work.
- Q1 is at most 25% of scheduled weekly mileage and **160 prescribed segment minutes** (VEC-1089's explicit extension of the reference's 150-minute E limit). Build the actual E/M/T segments first, sum unrounded duration (including repetitions and explicit timed recoveries), and shrink/rebuild in quarter-mile steps only if over 160; do not size mixed sessions by treating every mile as E. `longRunDistance`, day/weekly totals and Q2's remaining T budget must follow the rebuilt session. `docs/training-types-reference.md` supplies the other caps: total weekly T at most 10% of mileage/60 min, shared by Q1 and Q2, with each rep at most 15 min and cruise rest one-fifth of work time; M at most 16 mi/90 min; I at most 8% of mileage/10 km, each rep at most 5 min with no longer jog recovery. Distances round down to quarter miles at caps. Race week's explicitly documented 4 × ~1,200 m T sharpener five days out is separate from ordinary weekly percentage caps, with 2 mi E on each side.
- Taper retains scaled Q1/Q2 quality instead of becoming two all-easy weeks. Phase long-run ranges come from the resulting schedule. Q1 intensity labels reflect their segments. Default requested I volume is 5% (only used in I weeks), below the 8% maximum; explicit targets remain requests and cannot bypass session caps or base preparation.
- Recovery policy overrides an I slot when a compressed/extended plan's mileage cycle shifts: steady-E Q1 plus scaled T Q2. M-only Q1 retains easy bookends when no T inserts are requested. Ordinary-day ceilings round down to quarter miles, never up. The saved-vs-fresh Newport 2027 review and intentional volume-based I-dose plateaus are documented in `docs/quality-workout-audit.md` (VEC-1099).
- Doubles remain easy and at most 6 mi. Recovery runs cap at 60 min, other simple runs at 150 min, and ordinary daily load at max(8 mi, 20% of weekly mileage). The 12% adjacent-long-run target is a redistribution preference, not an absolute limit. If mileage cannot fit the selected days/runs, the generator rebuilds at feasible volume, recomputes long-run/quality limits, and reports reduced volume in `riskWarnings`; it never forces residual miles into a giant recovery run. `calculatedMileage` retains the original curve target.
- Easy/recovery paces use current race-derived VDOT when supplied, even if the goal is faster; explicit pace anchors retain precedence. Without race/pace evidence, goal-time fallback remains an estimate. No historical PR or pace is injected automatically.
- Generator changes affect new/regenerated plans. They do not mutate saved plans or workout IDs already referenced by activity/log rows. Regression coverage lives in `src/test/marathon-sessions.test.ts` and the generator/zone tests.

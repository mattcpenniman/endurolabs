/** Export/update a single owned, saved planned run using Garmin Connect. */
import { NextRequest, NextResponse } from "next/server";
import { isDeepStrictEqual } from "node:util";
import { createFromSession } from "garmin-connect-client";
import type { PersistedSession } from "garmin-connect-client";
import { getCurrentUser } from "@/lib/auth";
import { conn } from "@/lib/db/client";
import { decryptGarminTokens } from "@/lib/garmin/crypto";
import { selectPlannedRun, workoutCalendarDate } from "@/lib/garmin/workout-export";
import { buildPlanSyncReport, plannedWorkoutVersion, type SavedWorkoutExport } from "@/lib/garmin/plan-sync-status";
import { isValidRequestOrigin } from "@/lib/request-origin";
import { syncGarminWorkout } from "@/lib/garmin/workout-sync";
import { saveWorkoutSyncState } from "@/lib/garmin/workout-sync-persistence";
import type { WorkoutSyncState, WorkoutSyncTransport } from "@/lib/garmin/workout-sync";
import type { MarathonPlan } from "@/lib/training/models";

export const runtime = "nodejs";

/** Log allowlisted runtime diagnostics, never arbitrary errors, queries or tokens. */
function syncFailure(error: unknown, stage: string): string {
  const failure = error as { code?: unknown; name?: unknown; message?: unknown; stack?: unknown } | null;
  const code = failure?.code;
  const sqlState = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "unknown";
  const errorType = ["Error", "TypeError", "ReferenceError", "SyntaxError", "RangeError", "PostgresError"].includes(String(failure?.name))
    ? String(failure?.name) : "unknown";
  const runtimeCode = ["UNDEFINED_VALUE", "INVALID_ARG_TYPE", "ERR_INVALID_ARG_TYPE", "CONNECTION_CLOSED", "CONNECT_TIMEOUT"].includes(String(code))
    ? String(code) : "unknown";
  // Only structural JS messages are admitted; arbitrary error text stays private.
  const detail = typeof failure?.message === "string" &&
    /^(?:Cannot read properties of (?:undefined|null) \(reading '[A-Za-z_$][\w$]{0,40}'\)|[A-Za-z_$][\w$.[\]]{0,80} is not a function)$/.test(failure.message)
    ? failure.message : undefined;
  const callsite = typeof failure?.stack === "string"
    ? failure.stack.match(/\/app\/(?:\.next|src|node_modules)\/[A-Za-z0-9_./\[\]-]+:\d+:\d+/)?.[0] : undefined;
  console.error("Garmin workout sync failed", { stage, sqlState, errorType, runtimeCode, detail, callsite });
  if (sqlState === "42P01") return "Workout sync database migration is missing. Ask the server administrator to apply scripts/add-garmin-workout-sync.sql.";
  if (stage === "credentials") return "Garmin credentials could not be opened. Ask the server administrator to check the existing encryption key; do not replace it.";
  return "Workout sync unavailable. Check the server configuration and database migration.";
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Save this plan before syncing" }, { status: 400 });
  const target = request.nextUrl.searchParams.get("target") ?? "pace";
  if (target !== "pace" && target !== "power") return NextResponse.json({ error: "Invalid target" }, { status: 400 });
  const sql = await conn.reserve();
  try {
    const [row] = await sql<Array<{ plan_data: MarathonPlan | string }>>`
      select plan_data from plans where id=${id} and user_id=${user.id}`;
    if (!row) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
    const plan: MarathonPlan = typeof row.plan_data === "string" ? JSON.parse(row.plan_data) : row.plan_data;
    const exports = await sql<SavedWorkoutExport[]>`
      select source_workout_id, state, updated_at from garmin_workout_exports where user_id=${user.id} and plan_id=${id}`;
    return NextResponse.json(buildPlanSyncReport(user.id, id, plan, exports, target), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: syncFailure(error, "status") }, { status: 503 });
  } finally { sql.release(); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  // Same-origin browser writes only; native clients without Origin remain authenticated.
  if (!isValidRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Save this plan before syncing" }, { status: 400 });
  }
  let body: { workoutId?: string; date?: string; expectedWorkout?: unknown; target?: "pace" | "power"; resyncOnly?: boolean };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  if (!body || typeof body.workoutId !== "string" || !body.workoutId || body.workoutId.length > 255 ||
      typeof body.date !== "string" || ![undefined, "pace", "power"].includes(body.target)) {
    return NextResponse.json({ error: "Select a saved running workout and pace or power target" }, { status: 400 });
  }
  const sql = await conn.reserve();
  let locked = false;
  let stage = "database";
  try {
    const [lock] = await sql`select pg_try_advisory_lock(hashtext(${`garmin-export:${user.id}`})) as ok`;
    locked = lock.ok === true;
    if (!locked) return NextResponse.json({ error: "Another workout sync is active. Try again shortly." }, { status: 409 });
    const [row] = await sql<Array<{ plan_data: MarathonPlan | string }>>`
      select plan_data from plans where id=${id} and user_id=${user.id}`;
    if (!row) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
    const plan: MarathonPlan = typeof row.plan_data === "string" ? JSON.parse(row.plan_data) : row.plan_data;
    const matches = plan.weeks.flatMap((week) => week.days.flatMap((day) =>
      ([false, true] as const).filter((secondary) =>
        (secondary ? day.secondaryWorkout : day.workout)?.id === body.workoutId
      ).map((secondary) => ({ day, secondary }))));
    if (matches.length !== 1) return NextResponse.json({ error: "Saved workout not found or ambiguous. Reload the plan." }, { status: 409 });
    const { day, secondary } = matches[0];
    const date = workoutCalendarDate(day.date);
    const workout = selectPlannedRun(day, secondary);
    if (date !== body.date || !isDeepStrictEqual(workout, body.expectedWorkout)) {
      return NextResponse.json({ error: "Plan has unsaved or newer changes. Save and reload before syncing." }, { status: 409 });
    }
    const [existing] = await sql<Array<{ state: WorkoutSyncState }>>`
      select state from garmin_workout_exports where user_id=${user.id} and plan_id=${id} and source_workout_id=${workout.id}`;
    let state = existing?.state ?? {};
    let target = body.target ?? "pace";
    if (body.resyncOnly) {
      if (state.pending || state.creation) return NextResponse.json({ error: "Needs reconciliation" }, { status: 409 });
      if (!state.confirmed) return NextResponse.json({ skipped: true });
      target = state.confirmed.payload.workoutSegments.some(segment =>
        segment.workoutSteps.some(step => step.targetType.workoutTargetTypeKey === "power.zone")) ? "power" : "pace";
    }
    const { payload, fingerprint } = plannedWorkoutVersion(user.id, id, workout, date, secondary, target, state,
      Boolean(day.secondaryWorkout && !["rest", "strength", "cross_training"].includes(day.secondaryWorkout.type)), true, true, plan.paceZones?.easy);
    if (body.resyncOnly && state.confirmed?.fingerprint === fingerprint) return NextResponse.json({ skipped: true });
    const [connection] = await sql<Array<{ encrypted_tokens: string; status: string }>>`
      select encrypted_tokens, status from garmin_connections where user_id=${user.id}`;
    if (!connection || connection.status !== "connected") {
      return NextResponse.json({ error: "Connect Garmin in Profile before syncing workouts." }, { status: 409 });
    }
    stage = "credentials";
    const auth = decryptGarminTokens<{ kind: string; session: PersistedSession }>(connection.encrypted_tokens);
    if (auth.kind !== "session" || !auth.session.oauth2Token.expires_at || auth.session.oauth2Token.expires_at <= Date.now() / 1000) {
      return NextResponse.json({ error: "Refresh or reconnect Garmin in Profile, then sync this workout again." }, { status: 409 });
    }
    stage = "client";
    const client = createFromSession(auth.session) as unknown as {
      httpClient: WorkoutSyncTransport & {
        client: { defaults: { timeout: number }; interceptors: { response: { clear(): void } } };
      };
    };
    client.httpClient.client.defaults.timeout = 30_000;
    client.httpClient.client.interceptors.response.clear(); // Never replay a write after token refresh.
    stage = "provider";
    const transport: WorkoutSyncTransport = {
      get: async <T,>(url: string): Promise<T> => { stage = "provider_read"; return client.httpClient.get<T>(url); },
      post: async <T,>(url: string, value: unknown): Promise<T> => { stage = "provider_create"; return client.httpClient.post<T>(url, value); },
      put: async <T,>(url: string, value: unknown): Promise<T> => { stage = "provider_update"; return client.httpClient.put<T>(url, value); },
    };
    const result = await syncGarminWorkout(transport, {
      read: async () => state,
      async save(next): Promise<void> {
        stage = "checkpoint";
        // Autocommit each checkpoint BEFORE dispatch; rolling back would lose uncertain writes.
        await saveWorkoutSyncState(sql, user.id, id, workout.id, next);
        state = next;
        stage = "provider";
      },
    }, { payload, date, fingerprint });
    return NextResponse.json({ ...result, url: `https://connect.garmin.com/modern/workout/${result.workoutId}` },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // Provider errors contain tokens/config: never log or serialize them.
    const provider = error as { response?: unknown; isAxiosError?: boolean };
    const message = provider.response || provider.isAxiosError
      ? "Garmin request failed. Sync the same saved version again to reconcile; unresolved writes will not be repeated."
      : error instanceof Error ? error.message : "Workout sync failed";
    // Database/internal errors must not leak query values or connection details.
    const safe = /^(Garmin |A previous sync |Previous |Old Garmin |Invalid Garmin |Ambiguous Garmin |Workout library |Workout date |Multiple matching |Journal and remote |Prescription changed|Selected entry |Not a running |Non-running segment |Segment has |Repetitions must |Recovery seconds must |Ambiguous aggregate |Export exceeds |Distance must |Duration must |Estimated duration must |pace must |power must )/.test(message);
    return NextResponse.json({ error: safe ? message : syncFailure(error, stage) }, { status: 409 });
  } finally {
    try { if (locked) await sql`select pg_advisory_unlock(hashtext(${`garmin-export:${user.id}`}))`; }
    finally { sql.release(); }
  }
}

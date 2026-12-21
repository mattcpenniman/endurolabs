/** Private, on-demand GPS previews for a saved workout scheduled today or later. */
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { conn } from "@/lib/db/client";
import { loadImpactBeaconPlan } from "@/lib/analytics/plan-impact-beacon-loader";
import { suggestRoutes, type LoggedRoute } from "@/lib/activities/route-suggestions";
import { METERS_PER_MILE } from "@/lib/units/format";
import { loadRoads } from "@/lib/activities/osm-roads";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { id } = await params;
  if (user.currentPlanId !== id) return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  const plan = await loadImpactBeaconPlan(user.id, id);
  const date = request.nextUrl.searchParams.get("date");
  const workoutId = request.nextUrl.searchParams.get("workoutId");
  const today = new Date().toISOString().slice(0, 10);
  const day = plan?.weeks?.flatMap(week => week.days ?? []).find(d => d.date?.slice(0, 10) === date);
  const workout = [day?.workout, day?.secondaryWorkout].find(w => w?.id === workoutId);
  if (!date || date < today || !workout || workout.type === "race" || !(workout.totalDistance > 0)) {
    return NextResponse.json({ error: "Workout not found" }, { status: 404 });
  }

  const target = workout.totalDistance * METERS_PER_MILE;
  // Bound history and thin traces in Postgres before transferring coordinates.
  const history = await conn<LoggedRoute[]>`
    WITH recent AS (
      SELECT id, local_date, distance_meters, start_time_gmt FROM run_activities
      WHERE user_id = ${user.id} AND NOT excluded_from_analytics
        AND activity_type ILIKE '%run%' AND sample_count > 0
        AND start_time_gmt < now() AND distance_meters BETWEEN 300 AND 50000
      ORDER BY start_time_gmt DESC, id LIMIT 60
    ), candidates AS (
      SELECT * FROM recent
      ORDER BY abs(distance_meters - ${target}::float8), start_time_gmt DESC, id LIMIT 24
    )
    SELECT c.local_date AS date, c.distance_meters AS meters,
      json_agg(json_build_object('latitude', p.latitude, 'longitude', p.longitude,
        'elevationMeters', p.elevation_meters, 'elapsedSeconds', p.elapsed_seconds) ORDER BY p.elapsed_seconds) AS points
    FROM candidates c CROSS JOIN LATERAL (
      SELECT DISTINCT ON (elapsed_seconds / 5) elapsed_seconds, latitude, longitude, elevation_meters
      FROM activity_samples WHERE activity_id = c.id AND latitude IS NOT NULL AND longitude IS NOT NULL
      ORDER BY elapsed_seconds / 5, elapsed_seconds LIMIT 5000
    ) p
    GROUP BY c.id, c.local_date, c.distance_meters, c.start_time_gmt
    ORDER BY c.start_time_gmt DESC, c.id`;
  let routes = suggestRoutes(history, target);
  if (request.headers.get("X-Route-Roads") === "lookup") {
    const roads = await loadRoads(routes);
    if (roads) {
      const matched = suggestRoutes(history, target, roads);
      if (matched.some(route => route.steps)) routes = matched;
    }
  }
  const previews = routes.map(route => ({
    ...route, points: route.points.map(({ latitude, longitude, elevationMeters }) => ({ latitude, longitude, elevationMeters })),
  }));
  return NextResponse.json(previews, { headers: { "Cache-Control": "private, no-store" } });
}

/** Recheck the current plan and persisted mileage under a plan row lock. */
import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { plans, planRunLogs, runActivities, users } from "@/lib/db/schema";
import { isValidRequestOrigin } from "@/lib/request-origin";
import type { MarathonPlan } from "@/lib/training/models";
import { adjustSunday } from "@/lib/training/sunday-adjustment";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!isValidRequestOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const today = body?.today;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(body?.weekNumber) ||
      typeof today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(today) ||
      !(Date.parse(today) <= Date.now() + 14 * 3600000 && Date.parse(today) > Date.now() - 36 * 3600000)) {
    return NextResponse.json({ error: "Invalid week or local date" }, { status: 400 });
  }
  const result = await db.transaction(async tx => {
    const [row] = await tx.select({ plan: plans.planData }).from(plans)
      .innerJoin(users, eq(users.currentPlanId, plans.id))
      .where(and(eq(plans.id, id), eq(plans.userId, user.id), eq(users.id, user.id))).for("update", { of: plans });
    if (!row) return null;
    const plan = row.plan as MarathonPlan;
    const week = plan.weeks.find(w => w.weekNumber === body.weekNumber);
    if (!week) return null;
    const logs = await tx.select().from(planRunLogs).where(and(eq(planRunLogs.userId, user.id),
      eq(planRunLogs.planId, id), eq(planRunLogs.weekNumber, week.weekNumber)));
    const updated = adjustSunday(week, logs.map(log => ({
      ...log, completed: log.completed === 1, isAdditionalRun: log.isAdditionalRun === 1,
      actualMileage: log.actualMileage / 100,
    })), today);
    if (!updated) return null;
    const sunday = updated.days.find(day => day.dayOfWeek === "Sunday")!;
    const [activity] = await tx.select({ id: runActivities.id }).from(runActivities)
      .where(and(eq(runActivities.userId, user.id), eq(runActivities.localDate, sunday.date.slice(0, 10)))).limit(1);
    if (activity) return null;
    const weeks = plan.weeks.map(w => w === week ? updated : w);
    const peakWeeklyMileage = Math.max(...weeks.map(w => w.totalMileage));
    await tx.update(plans).set({ planData: { ...plan, weeks, peakWeeklyMileage }, updatedAt: new Date() })
      .where(and(eq(plans.id, id), eq(plans.userId, user.id)));
    return { week: updated, peakWeeklyMileage };
  });
  return NextResponse.json(result);
}

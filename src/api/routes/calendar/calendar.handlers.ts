import { and, asc, eq, gt, isNotNull, or, sql } from "drizzle-orm";
import type { Context } from "hono";

import {
  calendarFeedToken,
  project,
  task,
  user,
  workspace,
  workspaceMember,
} from "../../../db/schema";
import { generateICS, type ICSEvent } from "../../../shared/lib/ics";
import type { AppEnv } from "../../env";
import { memberProjectsFilter } from "../../lib/access";
import {
  CALENDAR_FEED_TOKEN_PREFIX,
  hashToken,
  mintToken,
  requireTokenHashPepper,
} from "../../lib/api-tokens";
import { deferWork } from "../../lib/defer";
import { errorResponse, throwWithContext } from "../../lib/error-response";
import { logError } from "../../lib/log-path";
import { requireParam } from "../../lib/params";

const DAY_MS = 24 * 60 * 60 * 1000;

export const COMPLETED_RETENTION_MS = 30 * DAY_MS;

export const FEED_TASK_LIMIT = 500;

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function appBaseUrl(c: Context<AppEnv>): string {
  return (c.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
}

function bumpFeedLastUsedAt(c: Context<AppEnv>, feedTokenId: string): void {
  deferWork(c, async () => {
    try {
      const db = c.get("db");
      await db
        .update(calendarFeedToken)
        .set({ lastUsedAt: new Date() })
        .where(eq(calendarFeedToken.id, feedTokenId));
    } catch (error) {
      logError(
        "Failed to record calendar feed use",
        { handler: "getCalendarFeed", op: "bumpFeedLastUsedAt", feedTokenId },
        error,
        c
      );
    }
  });
}

export async function getCalendarFeed(c: Context<AppEnv>) {
  const db = c.get("db");
  const rawToken = requireParam(c, "token");
  const plaintext = rawToken.endsWith(".ics") ? rawToken.slice(0, -".ics".length) : rawToken;

  if (!plaintext.startsWith(CALENDAR_FEED_TOKEN_PREFIX)) {
    return errorResponse(c, "Not found", 404);
  }

  const pepper = requireTokenHashPepper(c.env.TOKEN_HASH_PEPPER);
  const tokenHash = await hashToken(plaintext, pepper);

  const [row] = await db
    .select({
      feedToken: calendarFeedToken,
      workspaceName: workspace.name,
      workspaceSlug: workspace.slug,
      membership: workspaceMember,
    })
    .from(calendarFeedToken)
    .innerJoin(user, eq(user.id, calendarFeedToken.userId))
    .innerJoin(workspace, eq(workspace.id, calendarFeedToken.workspaceId))
    .leftJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, calendarFeedToken.workspaceId),
        eq(workspaceMember.userId, calendarFeedToken.userId)
      )
    )
    .where(eq(calendarFeedToken.tokenHash, tokenHash))
    .limit(1);

  if (!row || !row.membership) {
    return errorResponse(c, "Not found", 404);
  }

  bumpFeedLastUsedAt(c, row.feedToken.id);

  const { userId, workspaceId } = row.feedToken;
  const completedCutoff = new Date(Date.now() - COMPLETED_RETENTION_MS);

  const taskRows = await db
    .select({
      id: task.id,
      title: task.title,
      completed: task.completed,
      startDate: task.startDate,
      dueDate: task.dueDate,
      updatedAt: task.updatedAt,
      projectId: project.id,
      projectName: project.name,
    })
    .from(task)
    .innerJoin(project, eq(project.id, task.projectId))
    .where(
      and(
        eq(task.assigneeId, userId),
        eq(project.workspaceId, workspaceId),
        memberProjectsFilter(db, { userId, role: row.membership.role }, project.id),
        or(isNotNull(task.dueDate), isNotNull(task.startDate)),
        or(eq(task.completed, false), gt(task.completedAt, completedCutoff))
      )
    )
    .orderBy(asc(sql`coalesce(${task.dueDate}, ${task.startDate})`))
    .limit(FEED_TASK_LIMIT);

  const baseUrl = appBaseUrl(c);
  const events: ICSEvent[] = [];
  for (const t of taskRows) {
    if (!t.dueDate && !t.startDate) continue;
    const lastDay = t.dueDate ?? t.startDate!;
    const firstDay =
      t.startDate && t.startDate.getTime() < lastDay.getTime() ? t.startDate : lastDay;
    const taskUrl = `${baseUrl}/w/${row.workspaceSlug}/projects/${t.projectId}/board?task=${t.id}`;
    events.push({
      uid: `task-${t.id}@cadence`,
      summary: t.title,
      description: `Project: ${t.projectName}\n${taskUrl}`,
      url: taskUrl,
      startDate: toDateOnly(firstDay),
      endDateExclusive: toDateOnly(new Date(lastDay.getTime() + DAY_MS)),
      dtstamp: t.updatedAt,
      ...(t.completed ? { status: "COMPLETED" as const } : {}),
    });
  }

  const ics = generateICS({
    calendarName: `Cadence — ${row.workspaceName}`,
    events,
  });

  c.header("Content-Type", "text/calendar; charset=utf-8");
  c.header("Cache-Control", "private, max-age=300");
  return c.body(ics);
}

export async function getCalendarFeedStatus(c: Context<AppEnv>) {
  const db = c.get("db");
  const me = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");

  const [row] = await db
    .select({
      createdAt: calendarFeedToken.createdAt,
      lastUsedAt: calendarFeedToken.lastUsedAt,
    })
    .from(calendarFeedToken)
    .where(and(eq(calendarFeedToken.userId, me.id), eq(calendarFeedToken.workspaceId, workspaceId)))
    .limit(1);

  if (!row) {
    return c.json({ exists: false, createdAt: null, lastUsedAt: null });
  }
  return c.json({
    exists: true,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  });
}

export async function createCalendarFeed(c: Context<AppEnv>) {
  const db = c.get("db");
  const me = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");

  const pepper = requireTokenHashPepper(c.env.TOKEN_HASH_PEPPER);
  const { plaintext, hash } = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, pepper);
  const now = new Date();

  try {
    await db
      .insert(calendarFeedToken)
      .values({
        id: crypto.randomUUID(),
        userId: me.id,
        workspaceId,
        tokenHash: hash,
        createdAt: now,
        lastUsedAt: null,
      })
      .onConflictDoUpdate({
        target: [calendarFeedToken.userId, calendarFeedToken.workspaceId],
        set: { tokenHash: hash, createdAt: now, lastUsedAt: null },
      });
  } catch (error) {
    throwWithContext(error, "createCalendarFeed");
  }

  return c.json({ url: `${appBaseUrl(c)}/api/calendar/feed/${plaintext}` }, 201);
}

export async function deleteCalendarFeed(c: Context<AppEnv>) {
  const db = c.get("db");
  const me = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");

  await db
    .delete(calendarFeedToken)
    .where(
      and(eq(calendarFeedToken.userId, me.id), eq(calendarFeedToken.workspaceId, workspaceId))
    );

  return c.json({ ok: true });
}

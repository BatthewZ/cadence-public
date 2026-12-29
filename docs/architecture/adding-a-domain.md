# How to add a new domain

This page adds notes to a project, from the table to the screen: people who can open the project read its notes, and people who can edit it write them.

Each block starts with the file it goes in. Do the steps in order; each one builds on the last.

| Step                                                               | What it gives you                                    |
| ------------------------------------------------------------------ | ---------------------------------------------------- |
| [1. Table](#1-table)                                               | Somewhere to store notes                             |
| [2. Request and response schemas](#2-request-and-response-schemas) | One definition of what the API takes and sends       |
| [3. Handlers](#3-handlers)                                         | The logic                                            |
| [4. Routes](#4-routes)                                             | Scope, access guard and documentation                |
| [5. Tests](#5-tests)                                               | Proof that the guards and the documentation are true |
| [6. Reading in the browser](#6-reading-in-the-browser)             | A cached query                                       |
| [7. Writing in the browser](#7-writing-in-the-browser)             | A write that shows at once and works offline         |
| [8. Page](#8-page)                                                 | A route in the app                                   |

## 1. Table

```ts
// src/db/schema/note.ts
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./auth";
import { project } from "./project";

export const note = sqliteTable(
  "note",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    authorId: text("authorId").references(() => user.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("note_project_idx").on(table.projectId, table.createdAt)]
);
```

Export it from `src/db/schema/index.ts` with `export * from "./note";`, then make the migration and run it:

```bash
bun run db:generate
bun run db:migrate:local
```

## 2. Request and response schemas

What a client sends goes in `src/shared/schemas/`. The browser imports these too, so they use plain `zod`:

```ts
// src/shared/schemas/note.ts
import { z } from "zod";

import { clientIdSchema } from "./client-id";

export const createNoteSchema = z.object({
  id: clientIdSchema,
  body: z.string().trim().min(1, "Write something first").max(5000),
});
```

`clientIdSchema` lets the browser choose the ID, so that a note written offline can be used before the server has seen it.

What the server sends goes in `src/shared/schemas/responses/`, one file per domain. These use `z` from `@hono/zod-openapi`, which adds `.openapi()`:

```ts
// src/shared/schemas/responses/notes.ts
import { z } from "@hono/zod-openapi";

import { isoTimestamp } from "./fields";

export const noteSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    authorId: z.string().nullable().openapi({
      description: "Null once the author's account is deleted.",
    }),
    body: z.string(),
    createdAt: isoTimestamp,
  })
  .openapi("Note");

export const listNotesResponseSchema = z
  .object({ notes: z.array(noteSchema) })
  .openapi("ListNotesResponse");

export const noteResponseSchema = z.object({ note: noteSchema }).openapi("NoteResponse");
```

The browser's name for the type goes in `src/shared/types/api.ts`:

```ts
// in src/shared/types/api.ts
import type { noteSchema } from "../schemas/responses/notes";

export type Note = z.infer<typeof noteSchema>;
```

Describe a field when its name and type leave a question: a unit, what null means, when it is missing.

## 3. Handlers

```ts
// src/api/routes/notes/notes.handlers.ts
import { desc, eq } from "drizzle-orm";
import type { Context } from "hono";

import { note } from "../../../db/schema/note";
import { createNoteSchema } from "../../../shared/schemas/note";
import type { AppEnv } from "../../env";
import { clientIdConflict } from "../../lib/client-id";
import { requireParam } from "../../lib/params";
import { validJson } from "../../lib/validated";

export async function listNotes(c: Context<AppEnv>) {
  const notes = await c
    .get("db")
    .select()
    .from(note)
    .where(eq(note.projectId, requireParam(c, "projectId")))
    .orderBy(desc(note.createdAt), note.id);

  return c.json({ notes });
}

export async function createNote(c: Context<AppEnv>) {
  const { id, body } = validJson(c, createNoteSchema);
  const conflict = await clientIdConflict(c, note, id);
  if (conflict) return conflict;

  const [created] = await c
    .get("db")
    .insert(note)
    .values({
      id: id ?? crypto.randomUUID(),
      projectId: requireParam(c, "projectId"),
      authorId: c.get("user")!.id,
      body,
      createdAt: new Date(),
    })
    .returning();

  return c.json({ note: created }, 201);
}
```

A handler doesn't check who is calling. The route's guards have done that before it runs.

D1 refuses a statement with more than 100 bound parameters. If a handler inserts many rows or filters by a list of IDs, use `runBatches` in `src/api/lib/d1-limits.ts` and `inIdList` in `src/api/lib/access.ts`.

## 4. Routes

```ts
// src/api/routes/notes/notes.routes.ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { createNoteSchema } from "../../../shared/schemas/note";
import {
  listNotesResponseSchema,
  noteResponseSchema,
} from "../../../shared/schemas/responses/notes";
import type { AppEnv } from "../../env";
import {
  requireAccess,
  requireReadScopeForResource,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  EDITORS,
  jsonBody,
  jsonResponse,
  pathParams,
  READERS,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import { createNote, listNotes } from "./notes.handlers";

const forbidden = refusal(
  "The caller has no access to the project or a role below the one required, or the token lacks the scope or the project"
);

const projectNotFound = refusal("Project not found");

const listNotesRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/notes",
  tags: ["Notes"],
  summary: "List a project's notes",
  description: `Returns every note in the project, newest first.

${READERS} **Token scope:** \`project:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(listNotesResponseSchema, "The notes"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const createNoteRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/notes",
  tags: ["Notes"],
  summary: "Write a note",
  description: `Adds a note by the caller. An optional client-generated \`id\` (UUID) becomes the note's id.

${EDITORS} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin", "member")],
  request: { params: pathParams("projectId"), body: jsonBody(createNoteSchema) },
  responses: {
    201: jsonResponse(noteResponseSchema, "Note added"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    409: refusal("The client-supplied `id` is already taken (`code: id_conflict`)"),
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

app.use(
  "/projects/:projectId/notes",
  requireReadScopeForResource("project"),
  requireWriteScopeForResource({ resource: "project", allowDelete: true })
);

registerRoute(app, listNotesRoute, listNotes);
registerRoute(app, createNoteRoute, createNote);

export default app;
```

Four things are on every route:

- **A scope.** It limits API tokens. Use the scope of the resource the data belongs to. If you need a new one, add it to `TOKEN_SCOPES` in `src/shared/constants/token-scopes.ts`.
- **An access guard.** `requireAccess` is for anything in a project: name the resource in the path, then the project roles that may call the route, or none for everyone who can open the project. For data that belongs to a workspace, use `requireWorkspaceMember()` or `requireWorkspaceRole(...)`.
- **A description with `**Who:**` and `**Token scope:**`.** Add `**Webhook event:**` or `**Rate limit:**` if the route has one. Write what a client needs to know and can't see from the fields.
- **Every status it can answer with.** `registerRoute` refuses to compile a handler that replies with JSON the route doesn't declare.

If a list covers several projects, the guard can't decide for each row. Filter it with `visibleProjectsFilter` from `src/api/middleware/authorize.ts`, which leaves out projects the person or the token may not see.

Now mount the routes in `src/api/routes/index.ts`, and describe the new area in `AREAS`. The order there is the order of the documentation:

```ts
import noteRoutes from "./notes/notes.routes";

app.route("/", noteRoutes);

// in AREAS
{ name: "Notes", description: "Text that belongs to a project rather than to a task." },
```

Then write the page of endpoints again:

```bash
bun run docs:endpoints
```

Never edit `docs/api/endpoints.md` by hand. A test fails while it differs from the definitions.

## 5. Tests

**Access.** Add each route to `ROUTES` in `src/api/routes/route-guards.test.ts`. The test calls the route as every kind of person and token, checks that nobody below `least` gets in, and that the documentation names the same scope:

```ts
"GET /projects/:projectId/notes": { least: "project viewer", scope: "project:read" },
"POST /projects/:projectId/notes": { least: "project member", scope: "project:write" },
```

**Replies.** Send one request that succeeds to each route, and list each rate limit. `itRepliesAsDeclared` throws if a reply has a field, or lacks one, or has a status that the route doesn't declare. It also fails if a route has no success or a declared `429` has no limit. Add a refusal only if nothing else covers it: `route-guards.test.ts` covers who may call a route, and `endpoint-docs.test.ts` fails when a field's limits change.

```ts
// src/api/routes/notes/responses.test.ts
/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  seedProject,
  seedUser,
  seedWorkspace,
} from "../../test-utils";
import noteRoutes from "./notes.routes";

const OWNER = makeTestUser("owner", "Owner");
const NOTES = "/projects/{projectId}/notes";
const note = { id: crypto.randomUUID(), body: "Launch is on Friday" };

const send = {} as Record<"owner", ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;
let here: { projectId: string };

beforeAll(async () => {
  const { d1, ...db } = await createTestD1();
  dispose = db.dispose;
  await seedUser(d1, OWNER);
  here = { projectId: await seedProject(d1, await seedWorkspace(d1, OWNER.id)) };
  send.owner = documentedApi(noteRoutes, fakeAuth(d1, OWNER));
});

afterAll(() => dispose());

describe("note replies are as declared", () => {
  itRepliesAsDeclared({
    routes: noteRoutes,
    send,
    here: () => here,
    cases: [
      [`POST ${NOTES} 201`, "with an id", () => ({ body: note }), { note }],
      [`POST ${NOTES} 409`, "for a taken id", () => ({ body: note }), { code: "id_conflict" }],
      [`GET ${NOTES} 200`, "with the new note", () => ({}), { notes: [note] }],
    ],
  });
});
```

If a route has a rate limit, pass `limits`, as `src/api/routes/search/responses.test.ts` does.

**Behaviour.** Test what the feature promises in a file of its own, such as the order of the list.

```bash
npx vitest run src/api/routes/notes src/api/routes/route-guards.test.ts src/api/routes/endpoint-docs.test.ts
```

## 6. Reading in the browser

Add a cache key under `projects` in `src/web/lib/query-keys.ts`, and a query to `src/web/lib/queries.ts`. Everything that reads or edits the cached notes goes through this query:

```ts
// in src/web/lib/query-keys.ts
notes: (id: string) => ["projects", id, "notes"] as const,
```

```ts
// in src/web/lib/queries.ts
import type { Note } from "@/shared/types/api";

export const projectNotesQuery = (id: string) =>
  sharedQuery<{ notes: Note[] }>(queryKeys.projects.notes(id), `/api/projects/${id}/notes`);
```

In browser code, import from `src/shared/schemas/responses/` with `import type` only. Importing a value would ship the documentation to the browser.

## 7. Writing in the browser

Add the endpoint to `Endpoints` in `src/web/lib/writes/endpoints.ts`:

```ts
"POST /api/projects/:projectId/notes": {
  body: z.input<typeof createNoteSchema>;
  reply: z.infer<typeof noteResponseSchema>;
};
```

Then define the write. A definition says how to send it, what to show before the answer, and what to load again afterwards:

```ts
// src/web/lib/writes/notes.ts
import type { Note } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { projectNotesQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import { addRow, listIn, rowsIn } from "./cached-rows";
import { defineWrite } from "./define-write";
import { request } from "./endpoints";

export type NewNoteInput = Pick<Note, "id" | "projectId" | "authorId" | "body">;

export const createNote = defineWrite({
  request: ({ projectId, id, body }: NewNoteInput) =>
    request("POST /api/projects/:projectId/notes", { projectId }, { id, body }, "Add note"),
  apply: (qc, input) =>
    addRow(qc, rowsIn<Note>(listIn(projectNotesQuery(input.projectId).queryKey, "notes")), {
      ...input,
      createdAt: new Date().toISOString(),
    }),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.note),
  stale: ({ projectId }) => [queryKeys.projects.notes(projectId)],
  refused: (error) => apiErrorMessage(error, "Failed to add the note."),
});
```

`useWrite(createNote)` gives a component a function to call. The note appears at once, waits in the queue while the device is offline, and is taken away with a message if the server refuses it. Lint refuses a write that calls the API directly. The exceptions, and how the queue works, are in [Offline mode](./offline.md).

## 8. Page

```tsx
// src/web/pages/ProjectNotes/ProjectNotes.tsx
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/web/components/ui/Button";
import { useProject } from "@/web/contexts/ProjectContext";
import { useSession } from "@/web/lib/auth/auth-client";
import { projectNotesQuery } from "@/web/lib/queries";
import { createNote } from "@/web/lib/writes/notes";
import { useWrite } from "@/web/lib/writes/use-write";

export default function ProjectNotes() {
  const { project } = useProject();
  const { data: session } = useSession();
  const { data, isError } = useQuery({
    ...projectNotesQuery(project?.id ?? ""),
    enabled: Boolean(project),
  });
  const addNote = useWrite(createNote);
  const [text, setText] = useState("");

  if (!project || !session) return null;
  if (isError) return <p role="alert">The notes couldn't be loaded.</p>;

  return (
    <section aria-label="Notes">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setText("");
          void addNote({
            id: crypto.randomUUID(),
            projectId: project.id,
            authorId: session.user.id,
            body: text.trim(),
          });
        }}
      >
        <textarea aria-label="New note" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={!text.trim()}>
          Add note
        </Button>
      </form>
      <ul>
        {data?.notes.map((note) => (
          <li key={note.id}>{note.body}</li>
        ))}
      </ul>
    </section>
  );
}
```

Add its route in `src/web/App.tsx`, next to the other pages of a project. They share the guards and the project data of the routes around them:

```tsx
const ProjectNotes = lazy(() => import("./pages/ProjectNotes/ProjectNotes"));

<Route path="notes" element={<ProjectNotes />} />;
```

A viewer can't add a note, so hide the form from them with `useProjectPermissions` from `src/web/hooks/use-permissions.ts`. Style the page with the [UI components](../ui/ui.md), and [look at it in a browser](../guides/browser.md) before you call it done.

## Before you finish

```bash
bun run typecheck
bun run lint:changed
```

If the domain changes what people can do, update the [user guide](../guides/user-guide.md). If a token limited to selected projects can reach it in a new way, update [API tokens](../api/api-tokens.md).

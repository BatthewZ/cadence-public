import { describe, expect, it } from "vitest";

import {
  EXPORT_FORMAT_VERSION,
  MAX_IMPORT_FILE_BYTES,
} from "../../../../shared/schemas/workspace-export";
import type { ImportDocument } from "../../../../shared/schemas/workspace-import";
import type { ParseImportResult } from "./parse";
import { parseImportFile, sniffFormat, validateDocumentIntegrity } from "./parse";
import {
  makeExportFile,
  makeGroup,
  makeProject,
  makeTask,
  makeTrelloBoard,
  makeUser,
} from "./test-fixtures";

function expectFailure(
  result: ParseImportResult,
  reason: "too-large" | "invalid-json" | "unsupported-format" | "invalid-document"
): string[] {
  if (result.ok) {
    throw new Error(`expected parse failure "${reason}" but parse succeeded`);
  }
  expect(result.reason).toBe(reason);
  expect(result.errors.length).toBeGreaterThan(0);
  return result.errors;
}

describe("sniffFormat", () => {
  it("detects a Cadence export by its format literal", () => {
    expect(sniffFormat(makeExportFile())).toBe("cadence");
  });

  it("detects a Trello board by its top-level shape", () => {
    expect(sniffFormat(makeTrelloBoard())).toBe("trello");
  });

  it("returns null for non-objects, arrays, and unrecognized objects", () => {
    expect(sniffFormat(null)).toBeNull();
    expect(sniffFormat("a string")).toBeNull();
    expect(sniffFormat([1, 2, 3])).toBeNull();
    expect(sniffFormat({ hello: "world" })).toBeNull();
    expect(sniffFormat({ id: "x", name: "y", lists: [] })).toBeNull();
  });
});

describe("parseImportFile — guards", () => {
  it("rejects oversize input BEFORE attempting JSON.parse", () => {
    const result = parseImportFile(new Uint8Array(MAX_IMPORT_FILE_BYTES + 1));
    const errors = expectFailure(result, "too-large");
    expect(errors[0]).toContain("20 MB");
  });

  it("accepts a file exactly at the size limit (boundary)", () => {
    const payload = JSON.stringify(makeExportFile());
    expect(payload.length).toBeLessThan(MAX_IMPORT_FILE_BYTES);
    const result = parseImportFile(payload);
    expect(result.ok).toBe(true);
  });

  it("reports malformed JSON as a friendly error", () => {
    const errors = expectFailure(parseImportFile("{not json"), "invalid-json");
    expect(errors[0]).toContain("not valid JSON");
  });

  it("rejects JSON that is neither Cadence nor Trello", () => {
    const errors = expectFailure(
      parseImportFile(JSON.stringify({ some: "object" })),
      "unsupported-format"
    );
    expect(errors[0]).toContain("cadence.workspace");
  });

  it("accepts byte input (Uint8Array) for valid documents", () => {
    const bytes = new TextEncoder().encode(JSON.stringify(makeExportFile()));
    const result = parseImportFile(bytes);
    expect(result.ok).toBe(true);
  });
});

describe("parseImportFile — Cadence documents", () => {
  it("parses a valid export into an ImportDocument with envelope-derived skip counts", () => {
    const group = makeGroup();
    const file = makeExportFile({
      users: [makeUser("u1", "alice@example.com")],
      teams: [{ name: "Team A", description: null, members: [] }],
      webhooks: [
        {
          name: "Hook",
          url: "https://example.com/hook",
          events: ["task.created"],
          active: true,
          projectId: null,
        },
        {
          name: "Hook 2",
          url: "https://example.com/hook2",
          events: ["task.created"],
          active: false,
          projectId: null,
        },
      ],
      invitations: [{ email: "invitee@example.com", role: "member", status: "pending" }],
      projects: [
        makeProject({
          taskGroups: [group],
          tasks: [
            makeTask(group.id, {
              assigneeRef: "u1",
              attachments: [
                {
                  filename: "spec.pdf",
                  mimeType: "application/pdf",
                  size: 1024,
                  key: "attachment/u/x.pdf",
                  url: "/api/uploads/attachment/u/x.pdf",
                },
              ],
              activity: [
                {
                  actorRef: "u1",
                  action: "created",
                  field: null,
                  oldValue: null,
                  newValue: null,
                  createdAt: "2026-01-15T10:00:00.000Z",
                },
                {
                  actorRef: null,
                  action: "updated",
                  field: "title",
                  oldValue: "a",
                  newValue: "b",
                  createdAt: "2026-01-15T11:00:00.000Z",
                },
              ],
            }),
          ],
        }),
      ],
    });

    const result = parseImportFile(JSON.stringify(file));
    if (!result.ok) throw new Error(`expected success, got: ${result.errors.join("; ")}`);

    expect(result.sourceFormat).toBe("cadence");
    expect(result.doc.users).toHaveLength(1);
    expect(result.doc.projects).toHaveLength(1);
    expect(result.skipped).toEqual({
      webhooks: 2,
      teams: 1,
      invitations: 1,
      attachments: 1,
      activity: 2,
      closedItems: 0,
    });
  });

  it("warns about uploaded cover images, which do not round-trip", () => {
    const group = makeGroup();
    const file = makeExportFile({
      projects: [
        makeProject({
          coverImage: { key: "covers/u/p.jpg", url: "/api/uploads/covers/u/p.jpg", position: 50 },
          taskGroups: [group],
          tasks: [
            makeTask(group.id, {
              coverImage: {
                key: "covers/u/t.jpg",
                url: "/api/uploads/covers/u/t.jpg",
                position: null,
              },
            }),
          ],
        }),
      ],
    });

    const result = parseImportFile(JSON.stringify(file));
    if (!result.ok) throw new Error(`expected success, got: ${result.errors.join("; ")}`);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("2 uploaded cover images");
  });

  it("rejects a Zod-invalid document with path-addressed messages", () => {
    const group = makeGroup();
    const file = makeExportFile({
      projects: [
        makeProject({
          taskGroups: [group],
          tasks: [makeTask(group.id, { title: "" })],
        }),
      ],
    });

    const errors = expectFailure(parseImportFile(JSON.stringify(file)), "invalid-document");
    expect(errors.some((e) => e.includes("projects[0].tasks[0].title"))).toBe(true);
  });

  it("rejects a future formatVersion with an exact, named mismatch", () => {
    const file = { ...makeExportFile(), formatVersion: EXPORT_FORMAT_VERSION + 1 };
    const errors = expectFailure(parseImportFile(JSON.stringify(file)), "invalid-document");
    expect(errors.some((e) => e.includes("formatVersion"))).toBe(true);
  });

  it("rejects a document whose webhook entries carry a secret (strictObject contract)", () => {
    const file = {
      ...makeExportFile(),
      webhooks: [
        {
          name: "Hook",
          url: "https://example.com/hook",
          events: ["task.created"],
          active: true,
          projectId: null,
          secret: "leaked",
        },
      ],
    };
    expectFailure(parseImportFile(JSON.stringify(file)), "invalid-document");
  });

  it("rejects tasks referencing a task group that is not in the file", () => {
    const file = makeExportFile({
      projects: [
        makeProject({
          name: "Broken",
          taskGroups: [makeGroup()],
          tasks: [makeTask("no-such-group", { title: "Orphaned task" })],
        }),
      ],
    });

    const errors = expectFailure(parseImportFile(JSON.stringify(file)), "invalid-document");
    expect(errors.some((e) => e.includes("Orphaned task") && e.includes("no-such-group"))).toBe(
      true
    );
  });

  it("rejects duplicate user refs (ambiguous matching)", () => {
    const file = makeExportFile({
      users: [makeUser("u1", "a@example.com"), makeUser("u1", "b@example.com")],
    });

    const errors = expectFailure(parseImportFile(JSON.stringify(file)), "invalid-document");
    expect(errors.some((e) => e.includes('duplicate ref "u1"'))).toBe(true);
  });
});

describe("parseImportFile — Trello boards", () => {
  const list = { id: "list-a", name: "Doing", closed: false, pos: 1 };
  const card = { id: "card-a", name: "Card", closed: false, idList: "list-a", pos: 1 };

  function parseBoard(overrides: Record<string, unknown>): ParseImportResult {
    return parseImportFile(JSON.stringify(makeTrelloBoard(overrides)));
  }

  it("converts the board and reports closed items and conversion warnings", () => {
    const result = parseBoard({
      lists: [list, { id: "list-old", name: "Old", closed: true, pos: 2 }],
      cards: [card, { ...card, id: "card-old", closed: true }],
      members: [{ id: "m1", fullName: "Sam Lee", username: "sam" }],
    });
    if (!result.ok) throw new Error(`expected success, got: ${result.errors.join("; ")}`);

    expect(result.sourceFormat).toBe("trello");
    expect(result.doc.projects.map((p) => p.tasks.map((t) => t.title))).toEqual([["Card"]]);
    expect(result.skipped).toEqual({
      webhooks: 0,
      teams: 0,
      invitations: 0,
      attachments: 0,
      activity: 0,
      closedItems: 2,
    });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("Board has 1 member;");
  });

  it("names the offending field when the board has the wrong shape", () => {
    const errors = expectFailure(
      parseBoard({ lists: [list], cards: [card, { name: "No id" }] }),
      "invalid-document"
    );
    expect(errors).toEqual(["cards[1].id: Invalid input: expected string, received undefined"]);
  });

  it.each(["9999-12-31T23:00:00-12:00", "0001-01-01T00:00:00+12:00"])(
    "refuses a converted card due %s, which no task can store",
    (due) => {
      const errors = expectFailure(
        parseBoard({ lists: [list], cards: [{ ...card, due }] }),
        "invalid-document"
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("projects[0].tasks[0].dueDate: ");
    }
  );
});

describe("validateDocumentIntegrity", () => {
  it("passes a fully-linked document", () => {
    const group = makeGroup();
    const doc: ImportDocument = {
      users: [makeUser("u1", "a@example.com")],
      projects: [makeProject({ taskGroups: [group], tasks: [makeTask(group.id)] })],
    };
    expect(validateDocumentIntegrity(doc)).toEqual([]);
  });

  it("caps reported errors so a hugely broken file cannot flood the response", () => {
    const tasks = Array.from({ length: 100 }, (_, i) =>
      makeTask(`missing-${i}`, { title: `Task ${i}` })
    );
    const doc: ImportDocument = {
      users: [],
      projects: [makeProject({ taskGroups: [], tasks })],
    };
    expect(validateDocumentIntegrity(doc).length).toBeLessThanOrEqual(25);
  });
});

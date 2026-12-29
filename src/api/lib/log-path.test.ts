import { DrizzleQueryError } from "drizzle-orm/errors";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppBindings, AppEnv } from "../env";
import routes from "../routes";
import { createAuth } from "./auth";
import {
  logError,
  loggableError,
  loggablePath,
  logInfo,
  logLibraryReport,
  logWarning,
  redactCredentials,
} from "./log-path";

const SECRET = "Zk39-fQ7w_LmX2vB8nRt4Yp6";

const IDENTIFIER_PARAMS = new Set([
  "attachmentId",
  "commentId",
  "filename",
  "id",
  "labelId",
  "projectId",
  "purpose",
  "subtaskId",
  "taskGroupId",
  "taskId",
  "teamId",
  "tokenId",
  "userId",
  "viewId",
  "webhookId",
  "workspaceId",
]);

const PARAM = /:(\w+)(?:\{[^}]*\})?\??/g;

function betterAuthPaths(): string[] {
  const auth = createAuth({
    DB: {},
    BETTER_AUTH_URL: "http://localhost:8787",
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-to-use",
  } as unknown as AppBindings);
  return Object.values(auth.api)
    .map((endpoint) => (endpoint as { path?: string }).path)
    .filter((path) => path !== undefined)
    .map((path) => `/api/auth${path}`);
}

function pathParams(paths: string[]) {
  return paths.flatMap((path) =>
    [...path.matchAll(PARAM)].map(([placeholder, name]) => ({
      name,
      route: path,
      url: path.replace(placeholder, SECRET).replace(PARAM, "some-id"),
    }))
  );
}

async function inRequest<T>(url: string, read: (c: Parameters<typeof loggablePath>[0]) => T) {
  let result: { value: T } | undefined;
  const app = new Hono<AppEnv>();
  app.all("*", (c) => {
    result = { value: read(c) };
    return c.body(null);
  });
  await app.request(url);
  if (!result) throw new Error(`no handler ran for ${url}`);
  return result.value;
}

describe("every route parameter is a known identifier or is kept out of logs", () => {
  const apiPaths = [...new Set(routes.routes.map(({ path }) => `/api${path}`))];
  const params = pathParams([...apiPaths, ...betterAuthPaths()]);
  const secretParams = params.filter(({ name }) => !IDENTIFIER_PARAMS.has(name));

  it("finds the routes known to carry a credential", () => {
    expect([...new Set(secretParams.map(({ route }) => route))].sort()).toEqual(
      expect.arrayContaining([
        "/api/auth/reset-password/:token",
        "/api/calendar/feed/:token",
        "/api/invitations/:token",
      ])
    );
  });

  it.each(secretParams)("$route logs no $name", async ({ url }) => {
    expect(await inRequest(url, loggablePath)).not.toContain(SECRET);
  });
});

describe("loggablePath", () => {
  it.each([
    "/",
    "/api/tasks/5f0c6b0e-8a53-4f0f-9d43-3f1f5a1a2b3c",
    "/api/projects/p1/members/aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF",
    "/api/invitations/pending",
    "/api/invitations/accept",
    "/api/workspaces/w1/invitations/i1/link",
    "/w/invite/projects/p1/board",
  ])("leaves %s as it is", async (path) => {
    expect(await inRequest(path, loggablePath)).toBe(path);
  });

  it.each([
    ["a web invitation link", `/invite/${SECRET}`, "/invite/:token"],
    [
      "a segment after a public name",
      `/api/invitations/pending/${SECRET}`,
      "/api/invitations/:token",
    ],
    [
      "one of our tokens on an unrelated route",
      `/api/tasks/cdn_pat_${SECRET}`,
      "/api/tasks/[redacted]",
    ],
    ["an email address", "/api/members/alice@example.com", "/api/members/[email]"],
  ])("hides %s", async (_, path, logged) => {
    expect(await inRequest(path, loggablePath)).toBe(logged);
  });
});

describe("redactCredentials", () => {
  it.each([
    ["as written", "\n"],
    ["escaped inside JSON", "\\n"],
  ])("drops everything after a failed query's SQL when only its text is left, %s", (_, newline) => {
    const text = `Failed query: select 1${newline}params: first${newline}${newline}at the clinic,${SECRET}`;

    expect(redactCredentials(text)).toBe(`Failed query: select 1${newline}params: [redacted]`);
  });

  it.each([
    "?token",
    "/",
    "/api/invitations/",
    "&code=",
    "Failed query: ",
    "a",
    "a@",
    "@",
    "@a",
    "@[a",
    "a%40",
    "%25",
    "1.",
    "a.",
    '"',
    '"a',
    "'",
    "cdn_",
  ])("stays quick on 100,000 characters of %j", (repeated) => {
    const filler = repeated.repeat(Math.ceil(100_000 / repeated.length));
    const start = performance.now();

    for (const text of [filler, `a@${filler}`, `"${filler}`, `${filler}@`]) redactCredentials(text);

    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    ["a sentence", "no user alice@example.com.", "no user [email]."],
    ["a mailbox", "Alice <alice.b+tag@mail.example.co.uk>", "Alice <[email]>"],
    ["a list", "alice@example.com,bob@example.com", "[email],[email]"],
    ["JSON", '{"to":["alice@example.com"]}', '{"to":["[email]"]}'],
    ["escaped JSON", '{\\"to\\":\\"alice@example.com\\"}', '{\\"to\\":\\"[email]\\"}'],
    ["single quotes", "to 'alice@example.com'", "to '[email]'"],
    ["an apostrophe", "to o'brien@example.com", "to [email]"],
    ["a quoted name", 'to "alice smith"@example.com', "to [email]"],
    ["other alphabets", "to jörg@bücher.example", "to [email]"],
    ["a mail link", "mailto:alice@example.com", "mailto:[email]"],
    ["a bounce address", "bounce+alice=example.com@mail.example", "[email]"],
    ["a path", "/members/alice@example.com/tasks", "/members/[email]/tasks"],
    ["an encoded query value", "/find?a=1&to=alice%40example.com&b=2", "/find?a=1&[email]&b=2"],
    ["a twice-encoded value", "/go?next=x%253Dalice%2540example.com", "/go?[email]"],
    ["a host without a dot", "to alice@localhost", "to [email]"],
    ["a numeric host", "to alice@[192.0.2.1]", "to [email]"],
    ["a very long name", `to ${"a".repeat(5_000)}@example.com`, "to [email]"],
  ])("masks an email address in %s", (_, text, masked) => {
    expect(redactCredentials(text)).toBe(masked);
  });

  it.each([
    "at run (node_modules/.bun/better-auth@1.5.6+3a9b/node_modules/better-auth/dist/index.mjs:1:2)",
    "at run (node_modules/@hono/zod-openapi/dist/index.js:10:5)",
    "Meet @ 5pm, 3 @ $4",
  ])("leaves %j readable", (text) => {
    expect(redactCredentials(text)).toBe(text);
  });

  it("hides credentials in links and query strings quoted in a sentence", () => {
    const text = `GET "https://x.test/api/calendar/feed/${SECRET}.ics" then https://x.test/reset-password?a=1&token=${SECRET}&b=2`;

    expect(redactCredentials(text)).toBe(
      'GET "https://x.test/api/calendar/feed/:token" then https://x.test/reset-password?a=1&token=[redacted]&b=2'
    );
  });
});

describe("loggableError", () => {
  it.each([
    ["a secret path segment", `/api/invitations/${SECRET}`],
    ["an encoded path segment", `/api/invitations/${SECRET.replace("-", "%2D")}`],
    ["a feed address ending in .ics", `/api/calendar/feed/${SECRET}.ics`],
    ["a query value under any name", `/api/tasks?with=${SECRET}`],
    ["an encoded query value", `/api/tasks?with=${SECRET.replace("-", "%2D")}`],
  ])("hides %s wherever the error repeats it", async (_, url) => {
    const error = new Error(`rejected ${SECRET}`, { cause: new Error(`saw ${SECRET}`) });

    const logged = await inRequest(url, (c) => loggableError(error, c));

    expect(logged.error).toBe("rejected [redacted]");
    expect(logged.cause).toBe("Error: saw [redacted]");
    expect(logged.stack).toContain("log-path.test.ts");
    expect(JSON.stringify(logged)).not.toContain(SECRET);
  });

  it("leaves an error alone when short query values happen to appear in it", async () => {
    const logged = await inRequest("/api/tasks?page=1&sort=name", (c) =>
      loggableError(new Error("column 1 has no name"), c)
    );

    expect(logged.error).toBe("column 1 has no name");
  });

  it("hides the whole of a query value that also contains an address", async () => {
    const typed = `alice@example.com ${SECRET} tail`;

    const logged = await inRequest(`/api/search?q=${encodeURIComponent(typed)}`, (c) =>
      loggableError(new Error(`no match for ${typed}`), c)
    );

    expect(logged.error).toBe("no match for [redacted]");
  });

  it("reports a thrown value that is not an Error", () => {
    expect(loggableError("just text")).toEqual({ error: "just text" });
  });
});

describe("a failed query", () => {
  const SQL = "update task set description = ?, title = ? where id = ?";
  const PRIVATE = "PRIVATE";
  const SHOWN = `Failed query: ${SQL}\nparams: [redacted]`;

  const hostileValues = [
    ["a pasted stack trace", `Crash:\n    at save (app.ts:1:1)\n    at ${PRIVATE} (app.ts:2:2)`],
    ["a blank line, then 'at'", `Notes\n\nat the clinic, ${PRIVATE}`],
    ["what looks like another failed query", `Failed query: x\nparams: y\n    at ${PRIVATE}`],
    ["what looks like a redacted value", `[redacted]\n    at ${PRIVATE}`],
  ];

  function lineFrom(report: () => void): string {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    report();
    const [[line]] = spy.mock.calls as [[string]];
    spy.mockRestore();
    return line;
  }

  const failure = (value: string, cause = new Error("D1_ERROR: database is locked")) =>
    new DrizzleQueryError(SQL, [value, `${PRIVATE} title`, "t1"], cause);

  it.each(hostileValues)("logs its SQL and frames but no value, given %s", (_, value) => {
    const line = lineFrom(() => logError("Failed to save", { taskId: "t1" }, failure(value)));

    const logged = JSON.parse(line) as { error: string; stack: string; cause: string };
    expect(logged.error).toBe(SHOWN);
    expect(logged.stack.startsWith(`Error: ${SHOWN}\n    at `)).toBe(true);
    expect(logged.stack).toContain("log-path.test.ts");
    expect(logged.cause).toBe("Error: D1_ERROR: database is locked");
    expect(line).not.toContain(PRIVATE);
    expect(line).not.toContain("app.ts");
  });

  it.each(hostileValues)("inside a library's details logs the same, given %s", (_, value) => {
    const line = lineFrom(() =>
      logLibraryReport("some-lib", "error", "Broke", [{ failure: failure(value) }])
    );

    expect(line).toContain(JSON.stringify(SHOWN));
    expect(line).toContain("log-path.test.ts");
    expect(line).not.toContain(PRIVATE);
  });

  it.each(hostileValues)("behind an error that quotes it logs no value, given %s", (_, value) => {
    const cause = failure(value);
    const logged = loggableError(new Error(`Import stopped: ${cause.message}`, { cause }));

    expect(logged.error).toBe(`Import stopped: ${SHOWN}`);
    expect(logged.cause).toBe(`Error: ${SHOWN}`);
    expect(logged.stack).toContain("log-path.test.ts");
    expect(JSON.stringify(logged)).not.toContain(PRIVATE);
  });

  it("logs no value from its original stack after its message is replaced", () => {
    const error = failure(hostileValues[0][1]);
    expect(error.stack).toContain(PRIVATE);
    error.message = `Failed query: ${SQL}`;

    expect(JSON.stringify(loggableError(error))).not.toContain(PRIVATE);
  });

  it("logs no value the database repeats in its reason", () => {
    const value = `${PRIVATE} notes about someone`;
    const logged = loggableError(failure(value, new Error(`D1_TYPE_ERROR: bad value '${value}'`)));

    expect(logged.cause).toBe("Error: D1_TYPE_ERROR: bad value '[redacted]'");
  });

  it("is still recognised when a value repeats its opening words", async () => {
    const typed = `Failed query: ${SQL.slice(0, 12)}`;
    const logged = await inRequest(`/api/search?q=${encodeURIComponent(typed)}`, (c) =>
      loggableError(failure(typed), c)
    );

    expect(JSON.stringify(logged)).not.toContain(PRIVATE);
  });

  it("stays quick with 100 values of 100,000 characters in all", () => {
    const values = Array.from({ length: 100 }, (_, i) => `${i}\n    at a@`.padEnd(1_000, "a@"));
    const error = new DrizzleQueryError(SQL, values, new Error("a@".repeat(50_000)));
    const start = performance.now();

    loggableError(error);

    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("log lines", () => {
  const failedQuery = () =>
    new DrizzleQueryError(
      "update account set password = ? where password = ?",
      [SECRET, `old-${SECRET}`],
      new Error("D1_ERROR: database is locked")
    );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function linesFrom(method: "log" | "info" | "warn" | "error", report: () => void): unknown[] {
    const spy = vi.spyOn(console, method).mockImplementation(() => {});
    report();
    return spy.mock.calls.map((args) => {
      expect(args).toHaveLength(1);
      return JSON.parse(args[0] as string) as unknown;
    });
  }

  it.each([
    ["error", logError],
    ["warn", logWarning],
  ] as const)("at level %s carry the message, the fields and the redacted error", (level, log) => {
    const lines = linesFrom(level, () => log("Failed to save", { userId: "u1" }, failedQuery()));

    expect(lines).toEqual([
      {
        level,
        message: "Failed to save",
        userId: "u1",
        error:
          "Failed query: update account set password = ? where password = ?\nparams: [redacted]",
        stack: expect.stringContaining("log-path.test.ts") as string,
        cause: "Error: D1_ERROR: database is locked",
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain(SECRET);
  });

  it("need no error", () => {
    expect(linesFrom("log", () => logInfo("Swept", { count: 3 }))).toEqual([
      { level: "info", message: "Swept", count: 3 },
    ]);
    expect(linesFrom("error", () => logError("Refused", { status: 429 }))).toEqual([
      { level: "error", message: "Refused", status: 429 },
    ]);
  });

  it("say so when the thrown value was undefined", () => {
    expect(linesFrom("error", () => logError("Failed", {}, undefined))).toEqual([
      { level: "error", message: "Failed", error: "undefined" },
    ]);
  });

  it("hide a credential in a field, and one the error repeats from the request", async () => {
    const lines = await inRequest(`/api/invitations/${SECRET}`, (c) =>
      linesFrom("error", () =>
        logError("Failed", { url: `https://x.test/go?token=${SECRET}` }, `saw ${SECRET}`, c)
      )
    );

    expect(lines).toEqual([
      {
        level: "error",
        message: "Failed",
        url: "https://x.test/go?token=[redacted]",
        error: "saw [redacted]",
      },
    ]);
  });

  it("mask an address wherever a library puts it", () => {
    const address = "alice@example.com";
    const lines = linesFrom("error", () =>
      logLibraryReport("some-lib", "error", `No user ${address}`, [
        { email: address, nested: [{ [address]: 1 }] },
        new URL(`https://x.test/?to=${address}`),
        new Error("Refused", { cause: new Error(`unknown recipient ${address}`) }),
      ])
    );

    expect(lines).toEqual([
      {
        level: "error",
        lib: "some-lib",
        message: "No user [email]",
        details: [
          { email: "[email]", nested: [{ "[email]": 1 }] },
          "https://x.test/?[email]",
          expect.objectContaining({
            error: "Refused",
            cause: "Error: unknown recipient [email]",
          }),
        ],
      },
    ]);
  });

  it("redact errors a library nests inside its details", () => {
    const lines = linesFrom("error", () =>
      logLibraryReport("some-lib", "error", "Broke", [{ failure: failedQuery() }])
    );

    expect(lines).toEqual([
      expect.objectContaining({ level: "error", lib: "some-lib", message: "Broke" }),
    ]);
    expect(JSON.stringify(lines)).toContain("database is locked");
    expect(JSON.stringify(lines)).not.toContain(SECRET);
  });
});

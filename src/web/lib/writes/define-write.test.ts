import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { type Applied, defineWrite, type WriteDefinition } from "./define-write";
import { type BodyOf, request, type TypedRequest } from "./endpoints";

const outbox = vi.hoisted(() => ({
  answers: [] as (() => Promise<unknown>)[],
  sent: [] as unknown[][],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) => {
    outbox.sent.push(requests);
    return requests.map(() => outbox.answers.shift()?.());
  },
}));

type Reply = { task: { title: string } };
interface Rename {
  id: string;
  title: string;
}

const thing = (id: string) => ["thing", id];
let qc: QueryClient;
let settled: string[];

const rename = defineWrite({
  request: ({ id, title }: Rename) =>
    request("PATCH /api/tasks/:taskId", { taskId: id }, { title }, `Rename “${title}”`),
  apply: (client, { id, title }) => {
    const before = client.getQueryData<string>(thing(id));
    client.setQueryData(thing(id), title);
    return { undo: () => client.setQueryData(thing(id), before), before };
  },
  settle: (client, { reply, input, applied }) => {
    settled.push(`${applied.before} → ${reply.task.title}`);
    client.setQueryData(thing(input.id), reply.task.title);
  },
  stale: ({ id }, answer) => [["stale", answer, id]],
  refused: "Couldn't rename",
  texts: { title: { name: "Title", max: 10 } },
});

const sent = (title: string) => () =>
  Promise.resolve({ status: "sent", data: { task: { title } } });
const queued = () => Promise.resolve({ status: "queued" });
const refused = () => Promise.reject(new Error("No"));
const titleOf = (id: string) => qc.getQueryData(thing(id));
const isStale = (key: unknown[]) => qc.getQueryState(key)?.isInvalidated;

beforeEach(() => {
  qc = new QueryClient();
  settled = [];
  outbox.answers = [];
  outbox.sent = [];
  for (const id of ["a", "b"]) {
    qc.setQueryData(thing(id), "old");
    qc.setQueryData(["stale", "sent", id], 1);
    qc.setQueryData(["stale", "refused", id], 1);
  }
});

afterEach(() => qc.clear());

describe("defineWrite", () => {
  it("changes the cache before the answer, then applies the reply", async () => {
    outbox.answers = [sent("new (server)")];
    const performing = rename.perform(qc, [{ id: "a", title: "new" }]);
    expect(titleOf("a")).toBe("new");

    expect(await performing).toEqual([
      { status: "sent", reply: { task: { title: "new (server)" } } },
    ]);
    expect(titleOf("a")).toBe("new (server)");
    expect(settled).toEqual(["old → new (server)"]);
    expect(isStale(["stale", "sent", "a"])).toBe(true);
    expect(isStale(["stale", "refused", "a"])).toBe(false);
  });

  it("keeps the change and refetches nothing when queued", async () => {
    outbox.answers = [queued];
    expect(await rename.perform(qc, [{ id: "a", title: "new" }])).toEqual([{ status: "queued" }]);
    expect(titleOf("a")).toBe("new");
    expect(settled).toEqual([]);
    expect(isStale(["stale", "sent", "a"])).toBe(false);
  });

  it("refuses text the server would refuse for its length, before anything changes or is sent", async () => {
    const [outcome] = await rename.perform(qc, [{ id: "a", title: "x".repeat(11) }]);
    expect(outcome.status).toBe("refused");
    expect(rename.refusalMessage(outcome.status === "refused" && outcome.error)).toBe(
      "Title can be 10 characters at most. This one is 11."
    );
    expect(titleOf("a")).toBe("old");
    expect(outbox.sent.flat()).toEqual([]);
  });

  it("sends the rest of a bulk action when one text is too long", async () => {
    outbox.answers = [sent("fits")];
    const outcomes = await rename.perform(qc, [
      { id: "a", title: "x".repeat(11) },
      { id: "b", title: "fits" },
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual(["refused", "sent"]);
    expect([titleOf("a"), titleOf("b")]).toEqual(["old", "fits"]);
    expect(outbox.sent).toMatchObject([[{ body: { title: "fits" } }]]);
  });

  it("undoes only the refused write of a bulk action, sent as one", async () => {
    outbox.answers = [refused, sent("new")];
    const outcomes = await rename.perform(qc, [
      { id: "a", title: "new" },
      { id: "b", title: "new" },
    ]);
    expect(outcomes.map((o) => o.status)).toEqual(["refused", "sent"]);
    expect(titleOf("a")).toBe("old");
    expect(titleOf("b")).toBe("new");
    expect(isStale(["stale", "refused", "a"])).toBe(true);
    expect(outbox.sent).toHaveLength(1);
    expect(outbox.sent[0]).toHaveLength(2);
  });

  it("does not take a failure to apply the reply for a refusal", async () => {
    const broken = defineWrite({
      request: ({ id, title }: Rename) =>
        request("PATCH /api/tasks/:taskId", { taskId: id }, { title }, "Rename"),
      apply: (client, { id, title }) => {
        client.setQueryData(thing(id), title);
        return { undo: () => client.setQueryData(thing(id), "undone") };
      },
      settle: () => {
        throw new Error("Bad reply");
      },
      stale: () => [],
      refused: "Couldn't rename",
    });
    outbox.answers = [sent("new")];
    await expect(broken.perform(qc, [{ id: "a", title: "new" }])).rejects.toThrow("Bad reply");
    expect(titleOf("a")).toBe("new");
  });
});

describe("what the compiler refuses", () => {
  it("a definition without an undo or a settle", () => {
    type Definition = WriteDefinition<Rename, Reply, Applied>;
    expectTypeOf<() => void>().not.toExtend<Definition["apply"]>();
    expectTypeOf<Omit<Definition, "settle">>().not.toExtend<Definition>();
  });

  it("a body that isn't the endpoint's", () => {
    type EditBody = BodyOf<"PATCH /api/tasks/:taskId">;
    expectTypeOf<{ priority: "high" }>().toExtend<EditBody>();
    expectTypeOf<{ priority: "highest" }>().not.toExtend<EditBody>();
    expectTypeOf<{ position: string }>().not.toExtend<BodyOf<"PATCH /api/tasks/:taskId/move">>();
    expectTypeOf<{ method: "PATCH"; path: string; label: string }>().not.toExtend<
      TypedRequest<Reply>
    >();
  });
});

import { expect, it } from "vitest";

import { TASK_PRIORITIES } from "@/shared/types/roles";

import { priorityRank } from "./task-display";

it("ranks priorities from most to least urgent, and none not at all", () => {
  expect(TASK_PRIORITIES.map((p) => [p, priorityRank(p)])).toEqual([
    ["urgent", 0],
    ["high", 1],
    ["medium", 2],
    ["low", 3],
    ["none", null],
  ]);
});

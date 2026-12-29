import { expect, it } from "vitest";

import { generateKeyBetween } from "./fractional-index";
import { mergedPosition } from "./merged-positions";

const positions = (last: string | null, count: number) =>
  Array.from({ length: count }, (_, i) => mergedPosition(last, i + 1));

it.each([null, "a3", "zz"])("puts 500 tasks after %s, in the order they were ranked", (last) => {
  const merged = positions(last, 500);
  expect([...merged].sort()).toEqual(merged);
  expect(new Set(merged).size).toBe(500);
  expect(merged[0] > (last ?? "")).toBe(true);
});

it("leaves room to move a task between any two of them", () => {
  const [first, second] = positions("a3", 2);
  const between = generateKeyBetween(first, second);
  expect(first < between && between < second).toBe(true);
});

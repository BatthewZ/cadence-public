import { expect, it } from "vitest";

import { centsIn, costText, problemWithCost } from "./cost-text";

it.each([
  ["12.5", 1250],
  [" 40 ", 4000],
  [".99", 99],
  ["7.", 700],
  ["12,50", 1250],
  ["1,250", 125_000],
  ["1,250,000.75", 125_000_075],
  ["", null],
  ["  ", null],
])("reads “%s”", (text, cents) => {
  expect(centsIn(text)).toBe(cents);
  expect(problemWithCost(text)).toBeNull();
});

it.each(["12e", "-", "-5", "1.2.3", "1,2,3", "ten", ".", "9".repeat(20)])(
  "doesn't read “%s” as an amount, nor as none",
  (text) => {
    expect(centsIn(text)).toBeNaN();
    expect(problemWithCost(text)).not.toBeNull();
  }
);

it.each([null, 0, 5, 1250])("writes %s cents so that it reads back the same", (cents) => {
  expect(centsIn(costText(cents))).toBe(cents);
});

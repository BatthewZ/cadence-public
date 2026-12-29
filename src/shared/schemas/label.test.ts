import { describe, expect, it } from "vitest";

import { createLabelSchema, updateLabelSchema } from "./label";

describe.each([
  ["creating", createLabelSchema],
  ["renaming", updateLabelSchema],
])("%s a label", (_, schema) => {
  const nameFrom = (name: string) => schema.safeParse({ name, color: "#3366ff" }).data?.name;

  it("refuses a name that is only spaces", () => {
    expect(nameFrom("  ")).toBeUndefined();
  });

  it("counts the name's length without the spaces around it", () => {
    expect(nameFrom(` ${"x".repeat(30)} `)).toBe("x".repeat(30));
    expect(nameFrom("x".repeat(31))).toBeUndefined();
  });
});

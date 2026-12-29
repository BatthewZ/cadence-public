import { describe, expect, it } from "vitest";

import { DEFAULT_EMAIL_FROM, resolveEmailFrom } from "./from";

describe("resolveEmailFrom", () => {
  it("returns a configured EMAIL_FROM unchanged", () => {
    expect(resolveEmailFrom({ EMAIL_FROM: "hello@cadence.app" })).toBe("hello@cadence.app");
  });

  it("falls back when EMAIL_FROM is absent", () => {
    expect(resolveEmailFrom({})).toBe(DEFAULT_EMAIL_FROM);
    expect(resolveEmailFrom({ EMAIL_FROM: undefined })).toBe(DEFAULT_EMAIL_FROM);
  });

  it("falls back on empty and whitespace-only values", () => {
    expect(resolveEmailFrom({ EMAIL_FROM: "" })).toBe(DEFAULT_EMAIL_FROM);
    expect(resolveEmailFrom({ EMAIL_FROM: "   " })).toBe(DEFAULT_EMAIL_FROM);
    expect(resolveEmailFrom({ EMAIL_FROM: "\n\t" })).toBe(DEFAULT_EMAIL_FROM);
  });

  it("trims a padded address rather than rejecting it", () => {
    expect(resolveEmailFrom({ EMAIL_FROM: "  ops@cadence.app\n" })).toBe("ops@cadence.app");
  });

  it("uses a reserved domain as the default", () => {
    expect(DEFAULT_EMAIL_FROM).toBe("noreply@example.com");
  });
});

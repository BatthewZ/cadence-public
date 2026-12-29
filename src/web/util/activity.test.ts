import { afterEach, describe, expect, it, vi } from "vitest";

import { type ActivityItem, formatActivityMessage, formatTokenAttribution } from "./activity";

describe("formatActivityMessage for dates", () => {
  afterEach(() => vi.unstubAllEnvs());

  const dateChange = (action: string, newValue: string) =>
    formatActivityMessage({ action, newValue, oldValue: null } as ActivityItem, []);

  const zones = ["America/New_York", "UTC", "Australia/Sydney"];
  const stored = ["2026-03-08", "2026-03-08T00:00:00.000Z"];
  const cases = zones.flatMap((zone) => stored.map((value) => ({ zone, value })));

  it.each(cases)("names the day that was set: $value in $zone", ({ zone, value }) => {
    vi.stubEnv("TZ", zone);
    expect(dateChange("due_date_changed", value)).toBe("set due date to Mar 8, 2026");
    expect(dateChange("start_date_changed", value)).toBe("set start date to Mar 8, 2026");
  });

  it("names no day when the stored value isn't a calendar day", () => {
    expect(dateChange("due_date_changed", "2026-03-08T09:30:00+10:00")).toBe(
      "changed the due date"
    );
    expect(dateChange("start_date_changed", "soon")).toBe("changed the start date");
  });
});

describe("formatTokenAttribution", () => {
  it("returns '(via <name>)' when both apiTokenId and tokenName are present", () => {
    expect(formatTokenAttribution({ apiTokenId: "tok_1", tokenName: "Slackbot" })).toBe(
      "(via Slackbot)"
    );
  });

  it("returns '(via deleted token)' when apiTokenId is set but tokenName is null", () => {
    expect(formatTokenAttribution({ apiTokenId: "tok_1", tokenName: null })).toBe(
      "(via deleted token)"
    );
  });

  it("returns '(via deleted token)' when tokenName is empty/whitespace", () => {
    expect(formatTokenAttribution({ apiTokenId: "tok_1", tokenName: "   " })).toBe(
      "(via deleted token)"
    );
  });

  it("returns null when apiTokenId is missing (cookie auth)", () => {
    expect(formatTokenAttribution({ apiTokenId: null, tokenName: null })).toBeNull();
  });

  it("returns null when apiTokenId is undefined (cookie auth)", () => {
    expect(formatTokenAttribution({ tokenName: "Stale" })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "./safe-redirect";

describe("safeRedirectPath", () => {
  it("accepts a same-origin path", () => {
    expect(safeRedirectPath("/invite/abc123")).toBe("/invite/abc123");
  });

  it("preserves query and hash on an accepted path", () => {
    expect(safeRedirectPath("/w/acme/projects?tab=board#task-1")).toBe(
      "/w/acme/projects?tab=board#task-1"
    );
  });

  it("falls back when the parameter is absent", () => {
    expect(safeRedirectPath(null)).toBe("/");
    expect(safeRedirectPath(undefined)).toBe("/");
    expect(safeRedirectPath("")).toBe("/");
  });

  it("rejects an absolute URL", () => {
    expect(safeRedirectPath("https://evil.example/phish")).toBe("/");
    expect(safeRedirectPath("http://evil.example")).toBe("/");
  });

  it("rejects a scheme-relative URL", () => {
    expect(safeRedirectPath("//evil.example")).toBe("/");
    expect(safeRedirectPath("//evil.example/login")).toBe("/");
  });

  it("rejects a backslash-disguised scheme-relative URL", () => {
    expect(safeRedirectPath("/\\evil.example")).toBe("/");
    expect(safeRedirectPath("/\\/evil.example")).toBe("/");
  });

  it("rejects a scheme-relative URL disguised with stripped whitespace", () => {
    expect(safeRedirectPath("/\t/evil.example")).toBe("/");
    expect(safeRedirectPath("/\n/evil.example")).toBe("/");
    expect(safeRedirectPath("/\r/evil.example")).toBe("/");
    expect(safeRedirectPath("/\t\t//evil.example")).toBe("/");
    expect(safeRedirectPath("/dashboard\n")).toBe("/");
  });

  it("rejects non-http schemes that do not start with a slash", () => {
    expect(safeRedirectPath("javascript:alert(1)")).toBe("/");
    expect(safeRedirectPath("data:text/html,<script>alert(1)</script>")).toBe("/");
  });

  it("honours an explicit fallback", () => {
    expect(safeRedirectPath("https://evil.example", "/workspaces")).toBe("/workspaces");
  });
});

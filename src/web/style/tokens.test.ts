import { globSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { compile } from "tailwindcss";
import { beforeAll, describe, expect, it } from "vitest";

const webDir = path.resolve(__dirname, "..");
const tailwindEntry = createRequire(__filename).resolve("tailwindcss/index.css");
const notComponentCode = /\.test\.tsx?$|test-(setup|fixtures)|util\/style\/style\.ts$/;
const themeClass =
  /^(?:\S+:)?(?:text|bg|border|ring|outline|fill|shadow|rounded|animate|slide)-[a-z][\w-]*(?:\/\d+)?$/;

let css = "";
let words: string[] = [];
let everything = "";
let defined = new Set<string>();

const captured = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((match) => match[1] ?? ""));

beforeAll(async () => {
  const source = globSync("**/*.{ts,tsx}", { cwd: webDir })
    .filter((file) => !notComponentCode.test(file))
    .map((file) => readFileSync(path.join(webDir, file), "utf8"))
    .join("\n");
  words = [...new Set(source.split(/[\s"'`]+/))];
  const tailwind = await compile(readFileSync(path.join(__dirname, "app.css"), "utf8"), {
    base: __dirname,
    loadStylesheet: async (id, base) => {
      const file = id === "tailwindcss" ? tailwindEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: await readFile(file, "utf8") };
    },
  });
  css = tailwind.build(words);
  everything = `${css}\n${source}`;
  defined = captured(everything, /(--[\w-]+)["']?\s*:/g);
});

describe("theme tokens and classes", () => {
  it("defines every token used without a fallback", () => {
    const used = captured(everything, /var\(\s*(--[\w-]+)\s*\)/g);
    expect([...used].filter((token) => !defined.has(token))).toEqual([]);
  });

  it("generates every theme class a component names", () => {
    const generated = captured(css.replaceAll("\\", ""), /\.(\S+) \{/g);
    const named = words.filter((word) => themeClass.test(word));
    expect(named.filter((name) => !generated.has(name))).toEqual([]);
  });

  it("has no theme token that styles nothing", () => {
    const read = captured(everything, /(?:var\(\s*|getPropertyValue\(")(--[\w-]+)/g);
    const themeTokens = [...defined].filter((token) => /^--[A-Z]/.test(token));
    expect(themeTokens.filter((token) => !read.has(token))).toEqual([]);
  });
});

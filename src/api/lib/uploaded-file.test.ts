import { Hono } from "hono";
import { expect, it } from "vitest";

import type { AppEnv } from "../env";
import { uploadedFile } from "./uploaded-file";

const app = new Hono<AppEnv>()
  .post("/", async (c) => c.json({ name: (await uploadedFile(c))?.name ?? null }))
  .onError((error, c) => c.json({ failed: error.message }, 500));

const upload = async (body: BodyInit, headers?: HeadersInit) => {
  const init = { method: "POST", body, headers, duplex: "half" };
  const res = await app.request(new Request("http://localhost/", init));
  return res.json();
};
const formWith = (value: File | string) => {
  const form = new FormData();
  form.append("file", value);
  return form;
};

it("finds the file sent in the file field", async () => {
  expect(await upload(formWith(new File(["a"], "a.png")))).toEqual({ name: "a.png" });
});

it.each<[string, BodyInit, HeadersInit?]>([
  ["a form without a file", new FormData()],
  ["text in the file field", formWith("a.png")],
  ["a form without its boundary", "file=a", { "Content-Type": "multipart/form-data" }],
  ["a form cut short", "--x\r\nCon", { "Content-Type": "multipart/form-data; boundary=x" }],
  ["JSON", "{}", { "Content-Type": "application/json" }],
])("finds none in %s", async (_, body, headers) => {
  expect(await upload(body, headers)).toEqual({ name: null });
});

it("doesn't blame the caller when the body can't be read", async () => {
  const broken = new ReadableStream({ start: (stream) => stream.error(new Error("disk")) });
  const headers = { "Content-Type": "multipart/form-data; boundary=x" };
  expect(await upload(broken, headers)).toEqual({ failed: "disk" });
});

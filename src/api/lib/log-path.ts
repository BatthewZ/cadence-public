import { DrizzleQueryError } from "drizzle-orm/errors";
import type { Context } from "hono";
import { tryDecode } from "hono/utils/url";

import type { AppEnv } from "../env";

declare const loggable: unique symbol;
export type LoggablePath = string & { readonly [loggable]: true };

type SecretRoute = { prefix: string; publicSiblings?: readonly string[] };

const SECRET_ROUTES: readonly SecretRoute[] = [
  { prefix: "/api/calendar/feed" },
  { prefix: "/api/invitations", publicSiblings: ["pending", "accept"] },
  { prefix: "/api/auth/reset-password" },
  { prefix: "/invite" },
];

const REDACTED = "[redacted]";
const SHORTEST_CREDENTIAL = 16;
const SLASH = "(?:/|%2F)";

function secretRoutePattern({ prefix, publicSiblings = [] }: SecretRoute, rest: string): string {
  const route = prefix.split("/").filter(Boolean).join(`${SLASH}+`);
  const siblings = publicSiblings.map((name) => `(?!${name}(?:[\\s"'?#]|$))`).join("");
  return `${SLASH}${route}${SLASH}+${siblings}${rest}`;
}

const SECRET_PATHS = SECRET_ROUTES.map((route) => ({
  prefix: route.prefix,
  wholePath: new RegExp(`^${SLASH}*${secretRoutePattern(route, "(.+)")}$`, "is"),
  insideText: new RegExp(secretRoutePattern(route, "[^\\s\"'?#]+"), "gi"),
}));

const FAILED_QUERY = "Failed query: ";
const QUERY_VALUES = "params: ";
const PREFIXED_TOKEN = /cdn_[a-z]+_[\w-]{8,}/g;
const QUERY_PAIR = /([?&])([^?=&\s]{1,64})=[^&\s"'#]+/g;
const SECRET_NAME = /token|secret|password|code|key|signature|state/i;

const MASKED_EMAIL = "[email]";
const NAME_CHAR = String.raw`[^\s@<>()[\]\\,;:"/?&]`;
const HOST_CHAR = String.raw`[\p{L}\p{M}\p{N}_-]`;
// Not without the lookbehind: a long run with no @ is then rescanned from every character.
const EMAIL_NAME = String.raw`(?:"[^"\n]*"|(?<!${NAME_CHAR})${NAME_CHAR}+)`;
const EMAIL_HOST = String.raw`(?:(?:${HOST_CHAR}+\.)*\p{L}${HOST_CHAR}*|\[[^\s@[\]]+\])`;
const EMAIL = new RegExp(`${EMAIL_NAME}(?:@|%(?:25)*40)${EMAIL_HOST}`, "gu");
const OPENING_PUNCTUATION = /^['`{]*/;

function maskEmails(text: string): string {
  return text.replace(
    EMAIL,
    (address) => `${OPENING_PUNCTUATION.exec(address)?.[0] ?? ""}${MASKED_EMAIL}`
  );
}

// Not up to the first stack frame: a value can hold a line that looks like one.
function hideQueryValues(text: string): string {
  const query = text.indexOf(FAILED_QUERY);
  const values = query === -1 ? -1 : text.indexOf(QUERY_VALUES, query);
  return values === -1 ? text : `${text.slice(0, values + QUERY_VALUES.length)}${REDACTED}`;
}

export function redactCredentials(text: string): string {
  const withoutPaths = SECRET_PATHS.reduce(
    (current, { prefix, insideText }) => current.replace(insideText, `${prefix}/:token`),
    hideQueryValues(text)
  );
  return maskEmails(
    withoutPaths
      .replace(PREFIXED_TOKEN, REDACTED)
      .replace(QUERY_PAIR, (pair, separator: string, name: string) =>
        SECRET_NAME.test(name) ? `${separator}${name}=${REDACTED}` : pair
      )
  );
}

export function loggablePath(c: Context<AppEnv>): LoggablePath {
  const { path } = c.req;
  const secret = SECRET_PATHS.find(({ wholePath }) => wholePath.test(path));
  const safe = secret
    ? `${secret.prefix}/:token`
    : maskEmails(path.replace(PREFIXED_TOKEN, REDACTED));
  return safe as LoggablePath;
}

function secretsInUrl(c: Context<AppEnv>): string[] {
  const { pathname, search } = new URL(c.req.url);
  const inPath = SECRET_PATHS.flatMap(
    ({ wholePath }) => wholePath.exec(pathname)?.[1].split("/") ?? []
  );
  const inQuery = search
    .slice(1)
    .split("&")
    .map((pair) => pair.slice(pair.indexOf("=") + 1));

  return [...inPath, ...inQuery]
    .flatMap((raw) => [raw, tryDecode(raw, decodeURIComponent)])
    .map((value) => value.replace(/\.ics$/, ""))
    .concat([...new URLSearchParams(search).values()]);
}

function failedQueryValues(error: unknown): string[] {
  const chain = new Set<unknown>();
  for (let link = error; link instanceof Error && !chain.has(link); link = link.cause) {
    chain.add(link);
  }
  return [...chain].flatMap((link) =>
    link instanceof DrizzleQueryError ? link.params.map(String) : []
  );
}

export type LoggableError = { error: string; stack?: string; cause?: string };

function asText(value: unknown): string {
  return value instanceof Error ? value.toString() : String(value);
}

function redactStack(stack: string, message: string, redact: (text: string) => string): string {
  const start = stack.indexOf(message);
  const heading = stack.slice(0, start);
  const frames = stack.slice(start + message.length);
  const holdsWholeMessage =
    start !== -1 && !heading.includes("\n") && /^(?:\n\s+at |$)/.test(frames);
  return holdsWholeMessage
    ? `${redact(heading)}${redact(message)}${redact(frames)}`
    : redact(stack);
}

export function loggableError(error: unknown, c?: Context<AppEnv>): LoggableError {
  const secrets = [...(c ? secretsInUrl(c) : []), ...failedQueryValues(error)]
    .filter((value) => value.length >= SHORTEST_CREDENTIAL)
    .sort((a, b) => b.length - a.length);
  // Not secrets first: one that repeats "Failed query: " would hide where the values begin.
  const redact = (text: string) =>
    redactCredentials(
      secrets.reduce(
        (current, secret) => current.replaceAll(secret, REDACTED),
        hideQueryValues(text)
      )
    );

  if (!(error instanceof Error)) return { error: redact(asText(error)) };
  return {
    error: redact(error.message),
    ...(error.stack && { stack: redactStack(error.stack, error.message, redact) }),
    ...(error.cause !== undefined && { cause: redact(asText(error.cause)) }),
  };
}

type LogLevel = "debug" | "info" | "warn" | "error";
type Caught = [] | [error: unknown, c?: Context<AppEnv>];

export type LogFields = {
  path?: LoggablePath;
  email?: never;
  error?: never;
  level?: never;
  message?: never;
} & { [field: string]: string | number | boolean | null | undefined };

const CONSOLE_METHOD = { debug: "debug", info: "log", warn: "warn", error: "error" } as const;

function choosesItsJson(value: object): value is { toJSON: () => unknown } {
  return "toJSON" in value && typeof value.toJSON === "function";
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactCredentials(value);
  if (value instanceof Error) return loggableError(value);
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(redactValue);
  if (choosesItsJson(value)) return redactValue(value.toJSON());
  return redactFields(value);
}

function redactFields(fields: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [redactCredentials(name), redactValue(value)])
  );
}

function writeLine(
  level: LogLevel,
  message: string,
  fields: Record<string, unknown>,
  caught?: LoggableError
): void {
  const line = { level, ...redactFields({ message, ...fields }), ...caught };
  console[CONSOLE_METHOD[level]](JSON.stringify(line));
}

function redactCaught(caught: Caught): LoggableError | undefined {
  return caught.length === 0 ? undefined : loggableError(...caught);
}

export function logError(message: string, fields: LogFields, ...caught: Caught): void {
  writeLine("error", message, fields, redactCaught(caught));
}

export function logWarning(message: string, fields: LogFields, ...caught: Caught): void {
  writeLine("warn", message, fields, redactCaught(caught));
}

export function logInfo(message: string, fields: LogFields): void {
  writeLine("info", message, fields);
}

export function logLibraryReport(
  lib: string,
  level: LogLevel,
  message: string,
  details: unknown[]
): void {
  writeLine(level, message, { lib, details });
}

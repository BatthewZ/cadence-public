import type { Context } from "hono";

import { webhook } from "../../../db/schema/webhook";
import type { AppEnv } from "../../env";

export type WebhookRow = typeof webhook.$inferSelect;

type ValidateUrlResult = { valid: true } | { valid: false; error: string };

export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

const BLOCKED_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "::"]);

function canonicaliseIPv4(hostname: string): string | null {
  const h = hostname.toLowerCase();

  if (/^\d+$/.test(h)) {
    const n = Number(h);
    if (!Number.isFinite(n) || n < 0 || n > 0xff_ff_ff_ff) return null;
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join(".");
  }

  if (/^0x[0-9a-f]+$/.test(h)) {
    const n = parseInt(h, 16);
    if (!Number.isFinite(n) || n < 0 || n > 0xff_ff_ff_ff) return null;
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join(".");
  }

  const parts = h.split(".");
  if (parts.length < 1 || parts.length > 4) return null;

  const nums: number[] = [];
  for (const p of parts) {
    if (p.length === 0) return null;
    let n: number;
    if (/^0x[0-9a-f]+$/.test(p)) {
      n = parseInt(p, 16);
    } else if (/^0[0-7]+$/.test(p)) {
      n = parseInt(p, 8);
    } else if (/^[0-9]+$/.test(p)) {
      n = parseInt(p, 10);
    } else {
      return null;
    }
    if (!Number.isFinite(n) || n < 0) return null;
    nums.push(n);
  }

  if (nums.length === 4) {
    if (nums.some((n) => n > 0xff)) return null;
    return nums.join(".");
  }
  if (nums.length === 1) {
    const n = nums[0];
    if (n > 0xff_ff_ff_ff) return null;
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join(".");
  }
  if (nums.length === 2) {
    const [a, b] = nums;
    if (a > 0xff || b > 0xff_ff_ff) return null;
    return [a, (b >>> 16) & 0xff, (b >>> 8) & 0xff, b & 0xff].join(".");
  }
  if (nums.length === 3) {
    const [a, b, c] = nums;
    if (a > 0xff || b > 0xff || c > 0xff_ff) return null;
    return [a, b, (c >>> 8) & 0xff, c & 0xff].join(".");
  }
  return null;
}

function isBlockedIPv6(hostname: string): { blocked: true; reason: string } | { blocked: false } {
  const h = hostname.toLowerCase();
  if (!h.includes(":")) return { blocked: false };

  if (h === "::1" || h === "::") {
    return { blocked: true, reason: "URL must not point to a local or loopback address" };
  }

  const mappedDotted = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedDotted) {
    const canonical = canonicaliseIPv4(mappedDotted[1]);
    if (!canonical) {
      return { blocked: true, reason: "URL contains a malformed IPv4-mapped IPv6 address" };
    }
    return ipv4PrivateCheck(canonical);
  }
  const mappedHex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const high = parseInt(mappedHex[1], 16);
    const low = parseInt(mappedHex[2], 16);
    if (
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      high < 0 ||
      high > 0xffff ||
      low < 0 ||
      low > 0xffff
    ) {
      return { blocked: true, reason: "URL contains a malformed IPv4-mapped IPv6 address" };
    }
    const canonical = [(high >>> 8) & 0xff, high & 0xff, (low >>> 8) & 0xff, low & 0xff].join(".");
    return ipv4PrivateCheck(canonical);
  }

  if (/^fc[0-9a-f]{0,2}:/.test(h) || /^fd[0-9a-f]{0,2}:/.test(h)) {
    return { blocked: true, reason: "URL must not point to a private or reserved IP address" };
  }
  if (/^fe[89ab][0-9a-f]?:/.test(h)) {
    return { blocked: true, reason: "URL must not point to a private or reserved IP address" };
  }

  return { blocked: false };
}

function ipv4PrivateCheck(
  canonicalIpv4: string
): { blocked: true; reason: string } | { blocked: false } {
  for (const pattern of PRIVATE_IPV4_PATTERNS) {
    if (pattern.test(canonicalIpv4)) {
      return { blocked: true, reason: "URL must not point to a private or reserved IP address" };
    }
  }
  return { blocked: false };
}

export function validateWebhookUrl(
  url: string,
  opts?: { allowInsecure?: boolean }
): ValidateUrlResult {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { valid: false, error: "Invalid URL format" };
  }

  if (parsed.protocol !== "https:" && !opts?.allowInsecure) {
    return { valid: false, error: "URL must use HTTPS" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, error: "URL must use HTTPS or HTTP" };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { valid: false, error: "URL must not include userinfo (user:password@)" };
  }

  if (opts?.allowInsecure) {
    return { valid: true };
  }

  let hostname = parsed.hostname.toLowerCase();
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    hostname = hostname.slice(1, -1);
  }

  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return { valid: false, error: "URL must not point to a local or loopback address" };
  }

  if (hostname.endsWith(".local")) {
    return { valid: false, error: "URL must not point to a .local address" };
  }

  if (hostname.includes(":")) {
    const ipv6Result = isBlockedIPv6(hostname);
    if (ipv6Result.blocked) {
      return { valid: false, error: ipv6Result.reason };
    }
    return { valid: true };
  }

  const canonical = canonicaliseIPv4(hostname);
  if (canonical) {
    const ipv4Result = ipv4PrivateCheck(canonical);
    if (ipv4Result.blocked) {
      return { valid: false, error: ipv4Result.reason };
    }
    return { valid: true };
  }

  return { valid: true };
}

export const MAX_WEBHOOKS_PER_WORKSPACE = 20;

export function isDevMode(c: Context<AppEnv>): boolean {
  const authUrl = c.env.BETTER_AUTH_URL ?? "";
  return authUrl.includes("localhost") || authUrl.includes("127.0.0.1");
}

export function omitSecret<T extends Record<string, unknown> & { secret: string }>(
  row: T
): Omit<T, "secret"> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== "secret")) as Omit<
    T,
    "secret"
  >;
}

export async function signPayload(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

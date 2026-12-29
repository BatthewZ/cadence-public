import type { Context, MiddlewareHandler } from "hono";

import type { AppEnv } from "../env";
import { errorResponse } from "../lib/error-response";

export const RATE_LIMIT_DEFAULTS = {
  COOKIE_WINDOW_SECONDS: 60,
  COOKIE_MAX: 120,
  PAT_WINDOW_SECONDS: 60,
  PAT_MAX: 600,
} as const;

type RateLimitOptions = {
  max: number;
  windowSeconds: number;
  keyFn?: (c: Context<AppEnv>) => string;
  prefix?: string;
};

type RateLimitEntry = {
  count: number;
  resetAt: number;
};

function getClientIp(c: Context<AppEnv>): string {
  return (
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

export function defaultRateLimitKey(c: Context<AppEnv>): string {
  const token = c.get("apiToken");
  if (token) return `pat:${token.id}`;
  const user = c.get("user");
  if (user) return `user:${user.id}`;
  return `ip:${getClientIp(c)}`;
}

function setRateLimitHeaders(c: Context<AppEnv>, max: number, remaining: number, resetAt: number) {
  c.header("X-RateLimit-Limit", String(max));
  c.header("X-RateLimit-Remaining", String(remaining));
  c.header("X-RateLimit-Reset", String(Math.ceil(resetAt / 1000)));
}

export function rateLimit(options: RateLimitOptions): MiddlewareHandler<AppEnv> {
  const { max, windowSeconds, prefix = "rl" } = options;
  const keyFn = options.keyFn ?? getClientIp;
  const store = new Map<string, RateLimitEntry>();
  let requestCount = 0;

  return async (c, next) => {
    const now = Date.now();
    const key = `${prefix}:${keyFn(c)}`;

    if (++requestCount % 100 === 0) {
      for (const [k, v] of store) {
        if (v.resetAt <= now) store.delete(k);
      }
    }

    const entry = store.get(key);
    const windowMs = windowSeconds * 1000;

    if (entry && entry.resetAt > now) {
      if (entry.count >= max) {
        const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
        c.header("Retry-After", String(retryAfter));
        setRateLimitHeaders(c, max, 0, entry.resetAt);
        return errorResponse(c, "Too many requests", 429, { retryAfter });
      }
      entry.count++;
      setRateLimitHeaders(c, max, max - entry.count, entry.resetAt);
    } else {
      const resetAt = now + windowMs;
      store.set(key, { count: 1, resetAt });
      setRateLimitHeaders(c, max, max - 1, resetAt);
    }

    await next();
  };
}

type RateLimitPatAwareOptions = {
  cookieMax: number;
  patMax: number;
  windowSeconds: number;
  prefix?: string;
};

export function rateLimitPatAware(options: RateLimitPatAwareOptions): MiddlewareHandler<AppEnv> {
  const { cookieMax, patMax, windowSeconds, prefix = "rl-pat-aware" } = options;

  const cookieLimiter = rateLimit({
    max: cookieMax,
    windowSeconds,
    keyFn: defaultRateLimitKey,
    prefix: `${prefix}:cookie`,
  });

  const patLimiter = rateLimit({
    max: patMax,
    windowSeconds,
    keyFn: defaultRateLimitKey,
    prefix: `${prefix}:pat`,
  });

  return async (c, next) => {
    const limiter = c.get("apiToken") ? patLimiter : cookieLimiter;
    return limiter(c, next);
  };
}

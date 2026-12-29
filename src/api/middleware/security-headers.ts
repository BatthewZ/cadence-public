import { createMiddleware } from "hono/factory";

const SHARED_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "X-XSS-Protection": "0",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const API_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

// 'unsafe-inline' for scripts: index.html sets the theme inline before anything loads.
const SPA_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "font-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com https://static.cloudflareinsights.com https://images.unsplash.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const PWA_CONTENT_TYPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/manifest\.webmanifest$/, "application/manifest+json"],
  [/^\/(?:sw|registerSW|workbox-[\w-]+)\.js$/, "text/javascript; charset=utf-8"],
];

function isHtml(response: Response): boolean {
  return response.headers.get("Content-Type")?.toLowerCase().startsWith("text/html") ?? false;
}

function isDocsPath(path: string): boolean {
  return path === "/api/docs" || path.startsWith("/api/docs/") || path === "/api/openapi.json";
}

const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com https://fonts.scalar.com",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "connect-src 'self' https://api.scalar.com https://cloudflareinsights.com https://static.cloudflareinsights.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

export const securityHeadersMiddleware = createMiddleware(async (c, next) => {
  await next();
  for (const [key, value] of Object.entries(SHARED_HEADERS)) {
    c.header(key, value);
  }
  c.header("Content-Security-Policy", isDocsPath(c.req.path) ? DOCS_CSP : API_CSP);
});

export function withSpaSecurityHeaders(response: Response, requestPath: string): Response {
  const isAsset = requestPath.startsWith("/assets/");
  const missingAsset = isAsset && isHtml(response);
  const headers = new Headers(
    missingAsset ? { "Content-Type": "text/plain; charset=utf-8" } : response.headers
  );
  for (const [key, value] of Object.entries(SHARED_HEADERS)) {
    headers.set(key, value);
  }
  headers.set("Content-Security-Policy", SPA_CSP);

  if (missingAsset) {
    void response.body?.cancel();
    headers.set("Cache-Control", "no-store");
    return new Response("Not Found", { status: 404, headers });
  }

  headers.set("Cache-Control", isAsset ? "public, max-age=31536000, immutable" : "no-cache");

  const pwaContentType = PWA_CONTENT_TYPES.find(([pattern]) => pattern.test(requestPath))?.[1];
  if (pwaContentType && response.ok && !isHtml(response)) {
    headers.set("Content-Type", pwaContentType);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

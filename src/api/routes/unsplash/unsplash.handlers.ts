import type { Context } from "hono";

import { unsplashCuratedQuerySchema, unsplashSearchSchema } from "../../../shared/schemas/unsplash";
import type { AppEnv } from "../../env";
import { errorResponse } from "../../lib/error-response";
import { logError } from "../../lib/log-path";
import { createUnsplashService, UnsplashError } from "../../lib/unsplash";
import { validQuery } from "../../lib/validated";

function mapUpstreamStatus(upstream: number): 429 | 502 {
  if (upstream === 429) return 429;
  return 502;
}

function handleUnsplashError(c: Context<AppEnv>, err: unknown, context: string) {
  if (err instanceof UnsplashError) {
    const status = mapUpstreamStatus(err.status);
    logError(`[Unsplash] ${context} upstream error`, {
      upstreamStatus: err.status,
      returnedStatus: status,
    });
    return errorResponse(c, "Unsplash request failed", status, {
      upstreamStatus: err.status,
    });
  }
  logError(`[Unsplash] ${context} unexpected error`, {}, err, c);
  return errorResponse(c, "Unsplash request failed", 502);
}

export async function unsplashSearch(c: Context<AppEnv>) {
  const service = createUnsplashService(c.env);
  if (!service) {
    return errorResponse(c, "Unsplash is not configured", 503);
  }

  const input = validQuery(c, unsplashSearchSchema);
  try {
    const response = await service.searchPhotos(input);
    return c.json(response);
  } catch (err) {
    return handleUnsplashError(c, err, "searchPhotos");
  }
}

export async function unsplashCurated(c: Context<AppEnv>) {
  const service = createUnsplashService(c.env);
  if (!service) {
    return errorResponse(c, "Unsplash is not configured", 503);
  }

  const input = validQuery(c, unsplashCuratedQuerySchema);
  try {
    const response = await service.listCurated(input);
    return c.json(response);
  } catch (err) {
    return handleUnsplashError(c, err, "listCurated");
  }
}

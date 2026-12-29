import type { Context } from "hono";

import type { AppEnv } from "../env";

export async function uploadedFile(c: Context<AppEnv>): Promise<File | null> {
  try {
    const { file } = await c.req.parseBody();
    return file instanceof File ? file : null;
  } catch (error) {
    const isMalformed = error instanceof TypeError;
    if (isMalformed) return null;
    throw error;
  }
}

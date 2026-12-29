import type { OpenAPIHono, RouteConfig, RouteHandler } from "@hono/zod-openapi";
import { z } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";

import {
  apiErrorResponseSchema,
  apiValidationErrorResponseSchema,
  rateLimitedResponseSchema,
} from "../../shared/schemas/responses/errors";
import type { AppEnv } from "../env";

export const tokenOrSession: Record<string, string[]>[] = [{ bearerAuth: [] }, { cookieAuth: [] }];
export const sessionOnly: Record<string, string[]>[] = [{ cookieAuth: [] }];
export const noAuth: Record<string, string[]>[] = [];

export const READERS = "**Who:** project members in any role, and workspace owners and admins.";
export const EDITORS = "**Who:** project admins and members, and workspace owners and admins.";
export const ADMINS = "**Who:** project admins, and workspace owners and admins.";

const pathParam = (name: string, description: string, example?: string) =>
  z.string().openapi({ param: { name, in: "path" }, description, ...(example && { example }) });

const PATH_PARAMS = {
  workspaceId: pathParam("workspaceId", "Workspace UUID", "550e8400-e29b-41d4-a716-446655440000"),
  projectId: pathParam("projectId", "Project UUID", "660e8400-e29b-41d4-a716-446655440000"),
  taskId: pathParam("taskId", "Task UUID", "770e8400-e29b-41d4-a716-446655440000"),
  webhookId: pathParam("webhookId", "Webhook UUID", "660e8400-e29b-41d4-a716-446655440000"),
  taskGroupId: pathParam("taskGroupId", "Task group ID"),
  subtaskId: pathParam("subtaskId", "Subtask ID"),
  commentId: pathParam("commentId", "Comment ID"),
  attachmentId: pathParam("attachmentId", "Attachment ID"),
  labelId: pathParam("labelId", "Label ID"),
  viewId: pathParam("viewId", "Saved view ID"),
  teamId: pathParam("teamId", "Team ID"),
  userId: pathParam("userId", "User ID"),
  tokenId: pathParam("tokenId", "API token ID (ULID)"),
};

type PathParam = keyof typeof PATH_PARAMS;

export function pathParams<const Names extends readonly PathParam[]>(...names: Names) {
  const shape = Object.fromEntries(names.map((name) => [name, PATH_PARAMS[name]]));
  return z.object(shape as Pick<typeof PATH_PARAMS, Names[number]>);
}

export const idParam = (description: string) => ({ id: pathParam("id", description) });

export const jsonResponse = <Schema extends z.ZodType>(schema: Schema, description: string) => ({
  content: { "application/json": { schema } },
  description,
});

export const jsonBody = <Schema extends z.ZodType>(schema: Schema) => ({
  content: { "application/json": { schema } },
  required: true,
});

export const refusal = (description: string) => jsonResponse(apiErrorResponseSchema, description);

export const unauthorized = refusal("Authentication required");

export const rateLimited = jsonResponse(
  rateLimitedResponseSchema,
  "Rate limit exceeded. See Retry-After header."
);

export const validationFailed = jsonResponse(apiValidationErrorResponseSchema, "Validation failed");

export const badRequest = (description: string) =>
  jsonResponse(z.union([apiValidationErrorResponseSchema, apiErrorResponseSchema]), description);

type Handler = (c: Context<AppEnv>) => unknown;

type EnumsAsStrings<T> = unknown extends T
  ? T
  : T extends string
    ? string
    : { [K in keyof T]: EnumsAsStrings<T[K]> };

type DeclaredBody<Declared> = Declared extends {
  content: { "application/json": { schema: infer Schema extends z.ZodType } };
}
  ? EnumsAsStrings<z.output<Schema>>
  : never;

type DeclaredJson<R extends RouteConfig, Status> = {
  [S in keyof R["responses"]]: S extends Status ? DeclaredBody<R["responses"][S]> : never;
}[keyof R["responses"]];

type UndeclaredBody<R extends RouteConfig, Reply> =
  Reply extends TypedResponse<infer Body, infer Status, "json">
    ? Body extends DeclaredJson<R, Status>
      ? never
      : Body
    : never;

type UndeclaredReply<R extends RouteConfig, H extends Handler> = UndeclaredBody<
  R,
  Awaited<ReturnType<H>>
>;

type RepliesAsDeclared<R extends RouteConfig, H extends Handler> = [UndeclaredReply<R, H>] extends [
  never,
]
  ? unknown
  : { replyTheRouteDoesNotDeclare: UndeclaredReply<R, H> };

export function registerRoute<R extends RouteConfig, H extends Handler>(
  app: OpenAPIHono<AppEnv>,
  route: R,
  handler: H & RepliesAsDeclared<R, H>
): void {
  app.openapi(route as RouteConfig, handler as unknown as RouteHandler<RouteConfig, AppEnv>);
}

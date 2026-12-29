export function fileUploadBody({
  types,
  maxBytes,
}: {
  types: readonly string[];
  maxBytes: number;
}) {
  const description = `At most ${maxBytes / (1024 * 1024)} MB. Accepted types: ${types.join(", ")}.`;
  return {
    required: true,
    content: {
      "multipart/form-data": {
        // Not a zod schema: zod-openapi would validate it and answer before the handler's own refusals.
        schema: {
          type: "object" as const,
          required: ["file"],
          properties: { file: { type: "string" as const, format: "binary", description } },
        },
      },
    },
  };
}

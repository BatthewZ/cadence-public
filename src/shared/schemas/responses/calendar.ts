import { z } from "@hono/zod-openapi";

export const calendarFeedStatusResponseSchema = z.object({
  exists: z.boolean().openapi({
    description: "Whether the calling user has a live feed for this workspace.",
    example: true,
  }),
  createdAt: z.string().nullable().openapi({
    description:
      "When the current feed token was minted (ISO 8601), or null when no feed exists. Reset on regenerate.",
    example: "2026-06-01T12:00:00.000Z",
  }),
  lastUsedAt: z.string().nullable().openapi({
    description:
      "When a calendar client last fetched the feed (ISO 8601), or null if never fetched / no feed exists.",
    example: "2026-06-11T08:30:00.000Z",
  }),
});

export const createCalendarFeedResponseSchema = z.object({
  url: z.string().openapi({
    description:
      "Absolute ICS subscription URL containing the feed token. Returned exactly once — the server stores only a hash. Regenerating replaces the token and kills this URL instantly.",
    example:
      "https://cadence.example.com/api/calendar/feed/cdn_cal_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  }),
});

import { z } from "zod";

export const UNSPLASH_DEFAULT_APP_NAME = "cadence";
export const UNSPLASH_UTM_MEDIUM = "referral";
export const MAX_PHOTO_DESCRIPTION = 500;

export const unsplashSearchSchema = z.object({
  query: z.string().trim().min(1).max(100),
  page: z.coerce.number().int().min(1).max(50).default(1),
  perPage: z.coerce.number().int().min(1).max(30).default(24),
  orientation: z.enum(["landscape", "portrait", "squarish"]).optional(),
});

export const unsplashCuratedQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(50).default(1),
  perPage: z.coerce.number().int().min(1).max(30).default(24),
});

export const unsplashCoverPayloadSchema = z.object({
  id: z.string().min(1).max(64).meta({ description: "Unsplash photo ID", example: "abc123" }),
  rawUrl: z.url().meta({
    description:
      "The photo at full size. Show this one: add `w` (width in pixels), `q` (quality), `auto=format` and `fit=max` to get the size you need.",
    example: "https://images.unsplash.com/photo-1501785888041?ixid=M3w",
  }),
  url: z.url().meta({
    description: "A fixed width of 1080 pixels, for when `rawUrl` is missing",
    example: "https://images.unsplash.com/photo-1501785888041?w=1080",
  }),
  thumbUrl: z.url().meta({
    description: "A fixed width of 200 pixels, for when `rawUrl` is missing",
    example: "https://images.unsplash.com/photo-1501785888041?w=200",
  }),
  blurHash: z.string().max(64).nullable().describe("BlurHash to show while the photo loads"),
  color: z.string().max(16).nullable().describe("The photo's main color, as hex"),
  description: z.string().max(MAX_PHOTO_DESCRIPTION).nullable(),
  width: z.number().int().positive().meta({ example: 4000 }),
  height: z.number().int().positive().meta({ example: 3000 }),
  photoUrl: z.url().meta({
    description:
      "The photo's page on Unsplash. It carries the attribution parameters Unsplash requires, so link to it unchanged.",
    example: "https://unsplash.com/photos/abc123?utm_source=cadence&utm_medium=referral",
  }),
  downloadLocation: z.url().meta({
    description:
      "The address the server calls when the photo becomes a cover, to report the download to Unsplash",
    example: "https://api.unsplash.com/photos/abc123/download?ixid=M3w",
  }),
  user: z.object({
    name: z.string().max(200).describe("The photographer, to credit next to the photo"),
    username: z.string().max(100).meta({ example: "janesmith" }),
    profileUrl: z.url().meta({
      description: "The photographer's page on Unsplash, with the attribution parameters",
      example: "https://unsplash.com/@janesmith?utm_source=cadence&utm_medium=referral",
    }),
  }),
});

export const storedUnsplashCoverPayloadSchema = unsplashCoverPayloadSchema.extend({
  rawUrl: unsplashCoverPayloadSchema.shape.rawUrl
    .optional()
    .describe(
      "The photo at full size, as in a search result. Missing on covers chosen before it was stored."
    ),
});

export const unsplashSearchResponseSchema = z.object({
  page: z.number().int().positive().meta({ example: 1 }),
  perPage: z.number().int().positive().meta({ example: 24 }),
  total: z.number().int().nonnegative().meta({ example: 1200 }),
  totalPages: z.number().int().nonnegative().meta({ example: 50 }),
  results: z.array(unsplashCoverPayloadSchema),
});

export type UnsplashSearchInput = z.infer<typeof unsplashSearchSchema>;
export type UnsplashCuratedInput = z.infer<typeof unsplashCuratedQuerySchema>;
export type UnsplashCoverPayload = z.infer<typeof unsplashCoverPayloadSchema>;
export type StoredUnsplashCoverPayload = z.infer<typeof storedUnsplashCoverPayloadSchema>;
export type UnsplashSearchResponse = z.infer<typeof unsplashSearchResponseSchema>;

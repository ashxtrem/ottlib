import { z } from 'zod';
import { castMemberSchema, outsideRatingSchema } from './index.js';

/** A film or show the library does not have, suggested from a title or a person in it. */
export const titleSuggestionSchema = z.object({
  tmdbId: z.string(),
  mediaType: z.enum(['movie', 'tv']),
  title: z.string(),
  year: z.number().int().nullable(),
  /** Cached on the server, as a server-relative path. */
  posterUrl: z.string().nullable(),
  /** The provider's viewer score out of 10. */
  rating: z.number().nullable(),
  /** The part a person plays in it; null for suggestions made from a title. */
  role: z.string().nullable()
});
export type TitleSuggestion = z.infer<typeof titleSuggestionSchema>;

/** GET /api/suggestions/:mediaType/:tmdbId: what there is to read about a title the library does not have. Images are server-relative paths. */
export const unownedTitleSchema = titleSuggestionSchema.omit({ role: true }).extend({
  overview: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  logoUrl: z.string().nullable(),
  genres: z.array(z.string()),
  directors: z.array(z.string()),
  /** `inLibrary`: someone a title in the library credits, so their page has something to show. */
  cast: z.array(z.lazy(() => castMemberSchema.extend({ inLibrary: z.boolean() }))),
  /** Minutes. */
  runtime: z.number().int().nullable(),
  /** Lazy, like the cast: these schemas live in index.ts, which re-exports this file. */
  ratings: z.array(z.lazy(() => outsideRatingSchema)),
  imdbId: z.string().nullable(),
  /** YouTube key of the trailer. */
  trailerKey: z.string().nullable()
});
export type UnownedTitle = z.infer<typeof unownedTitleSchema>;

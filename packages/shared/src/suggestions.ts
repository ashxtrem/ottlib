import { z } from 'zod';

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

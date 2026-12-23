import type { TitleSuggestion } from '@ottlib/shared';

/** What a card already knows about a title the library lacks, so its details page has something to show while the rest loads. */
export type TitlePreview = Pick<TitleSuggestion, 'mediaType' | 'tmdbId' | 'title' | 'year' | 'posterUrl'>;

/** Link props for the details page of a title the library does not have. */
export function previewLink({ mediaType, tmdbId, title, year, posterUrl }: TitlePreview): { to: string; state: { preview: TitlePreview } } {
  return { to: `/suggested/${mediaType}/${tmdbId}`, state: { preview: { mediaType, tmdbId, title, year, posterUrl } } };
}

/** The preview a card passed along; undefined on a direct visit. */
export function previewFromState(state: unknown, mediaType: string | undefined, tmdbId: string | undefined): TitlePreview | undefined {
  const preview = (state as { preview?: TitlePreview } | null)?.preview;
  return preview && typeof preview.title === 'string' && preview.mediaType === mediaType && preview.tmdbId === tmdbId ? preview : undefined;
}

import { describe, expect, it } from 'vitest';
import { previewFromState, previewLink } from './titlePreview';

const film = { mediaType: 'movie' as const, tmdbId: '1491', title: 'The Illusionist', year: 2006, posterUrl: null };

describe('titlePreview', () => {
  it('hands the card to the page through the link', () => {
    const link = previewLink({ ...film, ...{ role: 'Sophie' } });
    expect(link).toEqual({ to: '/suggested/movie/1491', state: { preview: film } });
    expect(previewFromState(link.state, 'movie', '1491')).toEqual(film);
  });

  it('ignores a missing preview and one of another title', () => {
    expect(previewFromState(null, 'movie', '1491')).toBeUndefined();
    expect(previewFromState({ fromLibrary: true }, 'movie', '1491')).toBeUndefined();
    expect(previewFromState({ preview: film }, 'tv', '1491')).toBeUndefined();
  });
});

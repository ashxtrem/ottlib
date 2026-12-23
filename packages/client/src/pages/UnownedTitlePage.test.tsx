import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { UnownedTitle } from '@ottlib/shared';
import { ToastProvider } from '../components/ToastProvider';
import { UnownedTitleView } from './UnownedTitlePage';

const card = { mediaType: 'movie' as const, tmdbId: '1491', title: 'The Illusionist', year: 2006, posterUrl: '/media/posters/a.jpg' };
const details: UnownedTitle = {
  ...card, rating: 7.3, overview: 'A magician in Vienna.', backdropUrl: null, logoUrl: null, genres: ['Drama'], directors: ['Neil Burger'], runtime: 110,
  cast: [{ name: 'Jessica Biel', photoUrl: null, inLibrary: true }, { name: 'Edward Norton', photoUrl: null, inLibrary: false }],
  ratings: [{ source: 'imdb', value: 7.6, max: 10 }], imdbId: 'tt0443543', trailerKey: 'abc'
};
const render = (props: Partial<ComponentProps<typeof UnownedTitleView>>) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><ToastProvider><MemoryRouter>
  <UnownedTitleView title={card} findMode="hashlark" onRetry={() => undefined} {...props} />
</MemoryRouter></ToastProvider></QueryClientProvider>);

describe('UnownedTitleView', () => {
  it('shows what there is to read, with Find and the trailer', () => {
    const markup = render({ details });
    for (const text of ['Not in your library', 'A magician in Vienna.', '1h 50m · Directed by Neil Burger', '7.6/10', 'Drama', 'Trailer', 'https://www.imdb.com/title/tt0443543/']) expect(markup).toContain(text);
    expect(markup).toMatch(/<button[^>]*>Find in Hashlark<\/button>/);
  });

  it('links only the cast the library knows', () => {
    const markup = render({ details });
    expect(markup).toContain('href="/library?actor=Jessica%20Biel"');
    expect(markup).toContain('Edward Norton');
    expect(markup).not.toContain('actor=Edward');
  });

  it('offers Find from the card while the details load, and when they fail', () => {
    const loading = render({});
    expect(loading).toContain('The Illusionist');
    expect(loading).toContain('Loading details…');
    expect(loading).toContain('Find in Hashlark');
    const failed = render({ problem: "TMDb didn't answer." });
    expect(failed).toContain('Try again');
    expect(failed).toContain('Find in Hashlark');
    expect(failed).not.toContain('Loading details…');
  });

  it('has no Find button while Find is off', () => {
    expect(render({ details, findMode: 'off' })).not.toContain('Find in Hashlark');
  });
});

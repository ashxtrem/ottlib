import { useId } from 'react';
import type { FindMode, TitleSuggestion } from '@ottlib/shared';
import { FindButton } from './FindButton';
import { NoArtworkCard } from './NoArtworkCard';
import { PosterImage } from './PosterImage';
import { focusRing, liftable } from './interactionStyles';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useFindMode } from '../hooks/useFindMode';
import { usePersonSuggestions, useTitleSuggestions } from '../hooks/useSuggestions';

/** "TV · 2017 · ★ 7.5" */
export function suggestionFacts({ mediaType, year, rating }: Pick<TitleSuggestion, 'mediaType' | 'year' | 'rating'>): string {
  return [mediaType === 'tv' ? 'TV' : null, year, rating ? `★ ${rating.toFixed(1)}` : null].filter(Boolean).join(' · ');
}

function SuggestionCard({ item, findMode }: { item: TitleSuggestion; findMode: FindMode }) {
  const poster = <span className="block aspect-[2/3] overflow-hidden rounded-xl bg-surface-raised ring-1 ring-border group-hover:ring-accent">
    {item.posterUrl ? <PosterImage src={item.posterUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <NoArtworkCard title={item.title} year={item.year} status="matched" />}
  </span>;
  const find = findMode === 'hashlark' ? 'Find in Hashlark' : 'Find';
  return <>
    {findMode === 'off' ? poster : <FindButton mode={findMode} query={{ title: item.title, year: item.year, mediaType: item.mediaType }} label={find} ariaLabel={`${find}: ${item.title}`}
      icon={<>{poster}<span aria-hidden="true" className="mt-2 block text-left text-xs font-medium text-accent group-hover:underline">{find}</span></>} className={`group relative block w-full rounded-xl ${liftable} ${focusRing}`} />}
    <p className="mt-1 line-clamp-2 break-words text-sm font-medium">{item.title}</p>
    <p className="text-xs text-muted">{suggestionFacts(item)}</p>
    {item.role && <p className="line-clamp-1 text-xs text-subtle">as {item.role}</p>}
  </>;
}

type SuggestionsViewProps = { heading: string; items: TitleSuggestion[]; findMode: FindMode; layout: 'row' | 'grid' };

/** Titles the library does not have; the whole poster is the Find button while Find is on. */
export function SuggestionsView({ heading, items, findMode, layout }: SuggestionsViewProps) {
  const headingId = useId();
  if (!items.length) return null;
  return <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface p-5">
    <h2 id={headingId} className="font-semibold">{heading}</h2>
    <ul className={`mt-4 gap-4 ${layout === 'row' ? 'flex overflow-x-auto pb-2' : 'grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]'}`}>
      {items.map((item) => <li key={`${item.mediaType}-${item.tmdbId}`} className={layout === 'row' ? 'w-36 shrink-0' : undefined}><SuggestionCard item={item} findMode={findMode} /></li>)}
    </ul>
  </section>;
}

export function TitleSuggestions({ movieId }: { movieId: string | number }) {
  const items = useTitleSuggestions(movieId).data ?? [];
  return <SuggestionsView heading="More like this, not in your library" items={items} findMode={useFindMode()} layout="row" />;
}

/** `name` may come straight from a filter box: it is looked up once typing pauses. */
export function PersonSuggestions({ name }: { name: string }) {
  const person = useDebouncedValue(name.trim());
  const items = usePersonSuggestions(person).data ?? [];
  const findMode = useFindMode();
  return person ? <div className="mt-8"><SuggestionsView heading={`More with ${person}, not in your library`} items={items} findMode={findMode} layout="grid" /></div> : null;
}

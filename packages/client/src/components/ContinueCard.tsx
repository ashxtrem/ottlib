import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MovieListItem } from '@ottlib/shared';
import { useHoverPreview } from '../hooks/useHoverPreview';
import { useOpenMovie } from '../hooks/useOpenMovie';
import { useMovie } from '../hooks/useMovies';
import { eagerRowCount, useLazyRow } from '../hooks/useLazyRow';
import { PosterHoverPreview } from './PosterHoverPreview';
import { timeLeftLabel } from './HomeHero';
import { playLabel } from './PlayButton';
import { focusRing } from './interactionStyles';

export function ContinueCard({ movie, onToggleWatched }: { movie: MovieListItem; onToggleWatched: () => void }) {
  const open = useOpenMovie(movie.id);
  const hover = useHoverPreview(true);
  const titleLink = useRef<HTMLAnchorElement>(null);
  const { ref, near } = useLazyRow(eagerRowCount);
  const detail = useMovie(near ? String(movie.id) : undefined).data;
  const [failed, setFailed] = useState<string[]>([]);
  const art = [detail?.backdropUrl, movie.posterUrl].find(url => url && !failed.includes(url));
  const duration = movie.durationMs ?? detail?.mediaInfo?.durationMs;
  const position = movie.resumePositionMs ?? 0;
  const progress = duration && duration > 0 ? Math.min(100, Math.max(0, position / duration * 100)) : undefined;
  const label = timeLeftLabel(position, duration) ?? (position ? playLabel(position) : 'Up next');
  return <>
    <article {...hover.cardHandlers} className="overflow-hidden rounded-xl bg-surface ring-1 ring-border hover:ring-accent focus-within:ring-accent">
      <div ref={ref} className="relative aspect-video bg-gradient-to-br from-accent/40 via-surface-raised to-surface">
        {art && <img key={art} alt="" src={art} onError={() => setFailed(list => [...list, art])} className="absolute inset-0 h-full w-full object-cover" />}
        <Link id={open.sourceId} ref={titleLink} to={open.to} state={open.state} onClick={open.onClick} className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black via-black/60 to-transparent p-4 text-white focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
          <span className="line-clamp-2 break-words font-semibold">{movie.title}</span>
          <span className="text-sm">{[movie.year, label].filter(Boolean).join(' · ')}</span>
        </Link>
        {progress !== undefined && <progress aria-label={movie.title + ' playback progress'} className="absolute inset-x-0 bottom-0 h-1.5 w-full accent-accent" max={100} value={progress} />}
      </div>
      <div className="flex justify-between gap-2 p-3 text-sm">
        <Link className={'font-semibold text-accent ' + focusRing} state={{intent:'resume'}} to={open.playTo} aria-label={playLabel(position) + ' ' + movie.title}>{playLabel(position)}</Link>
        <button type="button" aria-pressed={movie.watched} onClick={onToggleWatched} className={focusRing}>{movie.watched ? 'Mark unwatched' : 'Mark watched'}</button>
      </div>
    </article>
    <PosterHoverPreview movie={movie} preview={hover} open={open} returnFocus={titleLink} onToggleWatched={onToggleWatched} />
  </>;
}

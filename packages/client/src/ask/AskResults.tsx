import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import type { AskFeedback, AskPick, AskScope, AskStart } from '@ottlib/shared/ask';
import { Art, detailPath, minutes } from '../catalog/Cards';
import { SuggestionCard } from '../components/Suggestions';
import { useFindMode } from '../hooks/useFindMode';
import { useAskFeedback } from '../hooks/useAskData';
import { useAskViewer } from './context';
import { AskIcon } from './AskIcons';
import { pickTitle } from './reducer';

function AskVotes({ pick, onFollow, running }: { pick: AskPick; onFollow: () => void; running: boolean }) {
  const { session } = useAskViewer();
  const feedback = useAskFeedback();
  const [selected, setSelected] = useState(session.votes.get(pick.pickId));
  const submit = (value: AskFeedback['vote']) => {
    const vote = selected === value ? 'clear' : value;
    feedback.mutate({ pickId: pick.pickId, vote }, { onSuccess: () => {
      session.votes.set(pick.pickId, vote);
      setSelected(vote);
    } });
  };
  const title = pickTitle(pick);
  return <>
    <div className="flex flex-wrap items-center gap-1 text-muted">
      {(['like', 'dislike'] as const).map(value => {
        const text = value === 'like' ? 'I like this' : 'Not for me';
        return <button type="button" key={value} aria-pressed={selected === value} disabled={feedback.isPending}
          title={text} aria-label={text + ' · ' + title} onClick={() => submit(value)}
          className="grid size-9 place-items-center rounded-full hover:bg-surface-raised hover:text-foreground aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground disabled:opacity-60">
          <AskIcon name={value === 'like' ? 'liked' : 'dislike'} className="size-[18px]"/>
        </button>;
      })}
      <button type="button" disabled={running} aria-label={'More like ' + title} onClick={onFollow}
        className="min-h-9 rounded-lg px-1.5 text-xs font-medium hover:bg-surface-raised hover:text-foreground disabled:opacity-50">More like this</button>
    </div>
    {feedback.isError && <p role="alert" className="text-xs text-error-foreground">Couldn’t save feedback. Try again.</p>}
  </>;
}

function OwnedCard({ pick }: { pick: Extract<AskPick, { kind: 'library' }> }) {
  const { grouped } = useAskViewer();
  const item = pick.item;
  return <Link className="group block rounded-xl hover:text-accent" to={grouped ? detailPath(item) : '/movie/' + item.movieId}>
    <Art item={item}/>
    <h3 className="mt-2 line-clamp-2 break-words font-medium">{item.title}</h3>
    <p className="text-xs text-muted">{[item.year, item.kind === 'series' ? 'Series' : minutes(item.durationMs),
      item.watched ? 'Watched' : null].filter(Boolean).join(' · ')}</p>
  </Link>;
}

interface Props {
  picks: AskPick[];
  running: boolean;
  privateSearch: boolean;
  request?: AskStart;
  onReference: (pick: AskPick) => void;
}

function PickSection({ picks, running, privateSearch, request, onReference, section }: Props & { section: AskScope }) {
  const { session } = useAskViewer();
  const findMode = useFindMode();
  const library = section === 'library';
  const items = picks.filter(p => p.kind === section);
  if (!items.length && !(running && request?.scopes.includes(section))) return null;
  const remember = (event: MouseEvent<HTMLElement>, pick: AskPick, index: number) => {
    if (event.button || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const link = event.target instanceof Element && event.target.closest('a');
    if (!link || !/^\/(movie|series|titles|suggested)\//.test(link.pathname)) return;
    session.anchor = { path: link.pathname, pick, index, y: window.scrollY, top: event.currentTarget.getBoundingClientRect().top };
  };
  return <section aria-labelledby={'ask-' + section}>
    <div className="mb-4 flex flex-wrap items-center gap-2.5">
      <h2 className="text-xl font-semibold" id={'ask-' + section}>{library ? 'In my library' : 'Discover more'}</h2>
      {!!items.length && <span className="rounded-full bg-surface-raised px-2.5 py-1 text-xs font-semibold tabular-nums text-muted">{items.length}</span>}
    </div>
    {!items.length ? <p className="text-sm text-muted">{library ? 'Checking what you can watch now…' : 'Checking titles outside your library…'}</p> :
      <ul className="grid grid-cols-2 items-start gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {items.map((pick, index) => <li key={pick.pickId} data-ask-pick={pick.pickId} data-ask-row={section}
          onClickCapture={event => remember(event, pick, index)}
          className="min-w-0 animate-fade-in rounded-xl motion-reduce:animate-none">
          {pick.kind === 'library' ? <OwnedCard pick={pick}/> :
            <SuggestionCard item={pick.suggestion} findMode={findMode} transient />}
          <p className="my-2 break-words text-sm leading-relaxed text-muted">{pick.reason}</p>
          {!privateSearch && <AskVotes pick={pick} running={running} onFollow={() => onReference(pick)} />}
        </li>)}
      </ul>}
  </section>;
}

export function AskResults(props: Props) {
  const { session } = useAskViewer();
  const group = useRef<HTMLDivElement>(null);
  const positioned = useRef<{ element: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const anchor = session.anchor;
    if (anchor) {
      const row = Array.from(group.current?.querySelectorAll<HTMLElement>('[data-ask-row="' + anchor.pick.kind + '"]') ?? []);
      const card = row.find(item => item.dataset.askPick === anchor.pick.pickId) ?? row[Math.min(anchor.index, row.length - 1)];
      if (card) {
        window.scrollTo({ top: anchor.y, behavior: 'instant' });
        window.scrollBy({ top: card.getBoundingClientRect().top - anchor.top, behavior: 'instant' });
        card.querySelector('a')?.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      } else document.getElementById('ask-draft')?.focus();
      session.anchor = undefined;
    }
    const track = () => {
      const element = document.activeElement;
      positioned.current = element instanceof HTMLElement && group.current?.contains(element)
        ? { element, top: element.getBoundingClientRect().top } : null;
    };
    track();
    document.addEventListener('focusin', track);
    window.addEventListener('scroll', track, { passive: true });
    return () => {
      document.removeEventListener('focusin', track);
      window.removeEventListener('scroll', track);
    };
  }, [session]);
  // A new library row can grow above a focused external card. Preserve its place without stealing focus.
  useLayoutEffect(() => {
    const previous = positioned.current;
    if (previous && previous.element === document.activeElement) {
      const delta = previous.element.getBoundingClientRect().top - previous.top;
      if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
    }
  }, [props.picks]);
  return <div ref={group} className="space-y-9">
    <PickSection {...props} section="library"/>
    <PickSection {...props} section="discover"/>
  </div>;
}

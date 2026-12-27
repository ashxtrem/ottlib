import { Link } from 'react-router-dom';
import { AskShortcut } from '../ask/AskShortcut';
import { HomeAttentionCard } from '../components/HomeAttentionCard';
import { HomeHero } from '../components/HomeHero';
import { HomeRowSection, rowPlaceholderClass } from '../components/HomeRowSection';
import { useHiddenTitles } from '../hooks/useHiddenTitles';
import { useHomeHero } from '../hooks/useHomeHero';
import { coreRows, useHomeRow, useHomeRows, type RowSource } from '../hooks/useHomeRows';
import { eagerRowCount, useLazyRow } from '../hooks/useLazyRow';
import { useBrowseAnchor } from '../hooks/useBrowseAnchor';

type Status = { isFetching: boolean; isError: boolean; refetch: () => unknown };

function Retry({ title, query }: { title: string; query: Status }) {
  if (!query.isError) return null;
  return <p role="alert" className="py-3 text-sm">Couldn’t load {title}. <button type="button" className="text-accent underline" disabled={query.isFetching} onClick={() => query.refetch()}>Retry</button></p>;
}

function OptionalRow({ source, restore, target }: { source: RowSource; restore: boolean; target?: string }) {
  const { ref, near } = useLazyRow(eagerRowCount);
  const enabled = near || source.key === target;
  const query = useHomeRow(source, enabled);
  const { isHidden } = useHiddenTitles();
  const items = query.data?.filter(movie => !isHidden(movie));
  if (!enabled || query.isPending) return <div ref={ref} data-row-pending={source.key} className={rowPlaceholderClass} aria-busy="true">{source.title}</div>;
  return <>
    <Retry title={source.title} query={query} />
    {!!items?.length && <HomeRowSection row={{ ...source, items }} index={0} restoreOffset={restore} />}
  </>;
}

export function HomePage() {
  const { core, shelves, options, optional } = useHomeRows();
  const { isHidden } = useHiddenTitles();
  const rows = coreRows.map((source, i) => ({ ...source, items: core[i].data?.filter(movie => !isHidden(movie)) ?? [] }));
  const hero = useHomeHero(rows);
  const anchor = useBrowseAnchor();
  const restore = !!anchor;
  const empty = core.every(q => q.isSuccess) && !rows.some(row => row.items.length) && !optional.length && shelves.isSuccess && options.isSuccess;
  if (empty) return <div className="space-y-6"><AskShortcut /><section data-browse-empty className="rounded-xl border border-dashed border-border p-12 text-center"><h1 className="text-lg font-semibold">Nothing to show yet</h1><p className="mt-2 text-sm text-muted">Add folders and run a scan to fill your library.</p><div className="mt-5 flex justify-center gap-3"><Link to="/library" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:bg-accent-hover">Open library</Link><Link to="/settings" className="rounded-lg border border-border-strong px-4 py-2 text-sm font-medium hover:bg-surface-raised">Settings</Link></div></section></div>;
  return <div className="space-y-8">
    {core.every(q => q.isSuccess) && !rows.some(row => row.items.length) && <p className="text-muted">No visible titles in your main rows. <Link className="text-accent underline" to="/library">Open library</Link></p>}
    <HomeAttentionCard />
    <AskShortcut />
    <HomeHero hero={hero} />
    {rows.map((row, index) => {
      const query = core[index];
      if (!query.isPending && !query.isError && !row.items.length) return null;
      return <div key={row.key}>
        <Retry title={row.title} query={query} />
        {query.isPending && <div data-row-pending={row.key} aria-busy="true" className={index === 0 ? 'h-60' : rowPlaceholderClass}>{row.title}</div>}
        {!!row.items.length && <HomeRowSection row={row} index={index} restoreOffset={restore} />}
      </div>;
    })}
    <Retry title="shelves" query={shelves} />
    <Retry title="genres" query={options} />
    {shelves.isPending && <p data-row-pending="shelves" role="status">Loading shelves…</p>}
    {options.isPending && <p data-row-pending="genres" role="status">Loading genres…</p>}
    {optional.map(source => <OptionalRow key={source.key} source={source} restore={restore} target={anchor?.row} />)}
  </div>;
}

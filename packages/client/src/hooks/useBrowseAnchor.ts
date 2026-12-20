import { useLayoutEffect, useMemo } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { getLibraryRestoreScrollPosition } from './useBackToLibrary';

interface Anchor { y: number; row?: string; id?: string; index?: number; top?: number }

function readAnchor(key: string): Anchor | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (value && Number.isFinite(value.y)) return value;
  } catch { /* Browser storage may be unavailable. */ }
}

// A title can appear in several rows. The portal identifies the exact link that opened it.
export function sourceCard(target: Element): HTMLElement | undefined {
  const sourceId = target.closest<HTMLElement>('[data-preview-source]')?.dataset.previewSource;
  const source = sourceId ? target.ownerDocument.getElementById(sourceId) : target;
  return source?.closest<HTMLElement>('[data-card-id]') ?? undefined;
}

export function anchorIndex(ids: string[], anchor: Pick<Anchor, 'id' | 'index'>) {
  const index = anchor.id ? ids.indexOf(anchor.id) : -1;
  return index >= 0 ? index : Math.min(ids.length - 1, Math.max(0, anchor.index ?? 0));
}

/** Restore by card identity, even when a lazy shelf mounts after the rest of Home. */
export function useBrowseAnchor(scope="") {
  const { pathname, search, state, key } = useLocation();
  const action = useNavigationType();
  // Fresh tabs and direct loads share the default history key. Keep each section separate.
  const section = pathname.split('/')[1] || 'home';
  const storage = 'ottlib-anchor:' + (scope ? scope + ':' + section + ':' + key : pathname + search);
  const y: number | undefined = getLibraryRestoreScrollPosition(state) ?? state?.restoreShelfScrollY;
  const anchor = useMemo<Anchor | undefined>(() => action === 'POP' || y !== undefined
    ? readAnchor(storage) ?? (y !== undefined ? { y } as Anchor : undefined)
    : undefined, [action, storage, key, y]);

  useLayoutEffect(() => {
    let pending = anchor;
    let active: HTMLElement | undefined;
    let saved: Anchor = { y: window.scrollY };
    const cards = () => Array.from(document.querySelectorAll<HTMLElement>('main [data-card-id]'));
    const inRow = (row?: string) => cards().filter(el => el.dataset.cardRow === row);
    function save() {
      if (pending) return;
      saved.y = window.scrollY;
      if (active?.isConnected) saved.top = active.getBoundingClientRect().top;
      try { sessionStorage.setItem(storage, JSON.stringify(saved)); } catch { /* best effort */ }
    }
    function remember(event: Event) {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('dialog')) return;
      pending = undefined;
      active = sourceCard(event.target);
      const row = active?.dataset.cardRow;
      saved = { y: window.scrollY, row, id: active?.dataset.cardId, index: active ? inRow(row).indexOf(active) : undefined };
      save();
    }
    function restore() {
      if (!pending && active && !active.isConnected && document.activeElement === document.body) pending = saved;
      if (!pending) return;
      const { row, id, top } = pending;
      const siblings = inRow(row);
      if (!siblings.length && row && Array.from(document.querySelectorAll<HTMLElement>('[data-row-pending]')).some(el =>
        el.dataset.rowPending === row || (el.dataset.rowPending === 'shelves' && row.startsWith('shelf-')) ||
        (el.dataset.rowPending === 'genres' && row.startsWith('genre-')))) return;
      const candidates = siblings.length ? siblings : cards();
      if (document.querySelector('[data-loading-anchor]')) return;
      if (!candidates.length) {
        if (document.querySelector('[data-browse-empty]')) {
          pending = undefined;
          document.querySelector<HTMLElement>('header nav a')?.focus();
        }
        return;
      }
      window.scrollTo({ top: pending.y, behavior: 'auto' });
      const card = id ? candidates[anchorIndex(candidates.map(el => el.dataset.cardId!), pending)] : undefined;
      pending = undefined;
      if (!card) { saved.y = window.scrollY; return; }
      (card.matches('a') ? card : card.querySelector('a'))?.focus({ preventScroll: true });
      if (typeof top === 'number') window.scrollBy(0, card.getBoundingClientRect().top - top);
      card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const observer = new MutationObserver(restore);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-loading-anchor', 'data-browse-empty'] });
    document.addEventListener('focusin', remember);
    document.addEventListener('click', remember, true);
    window.addEventListener('scroll', save, { passive: true });
    restore();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', remember);
      document.removeEventListener('click', remember, true);
      window.removeEventListener('scroll', save);
    };
  }, [storage, anchor]);
  return anchor;
}

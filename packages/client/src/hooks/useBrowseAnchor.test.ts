import { expect, it } from 'vitest';
import { anchorIndex, sourceCard } from './useBrowseAnchor';

it('finds a moved title, then falls back to its nearest remaining sibling', () => {
  const anchor = { id: '3', index: 2 };
  expect(anchorIndex(['3', '1', '2'], anchor)).toBe(0);
  expect(anchorIndex(['1', '2'], anchor)).toBe(1);
  expect(anchorIndex([], anchor)).toBe(-1);
});

it.each(['shelf-41', undefined])('resolves a portal Details click to the original card in %s', row => {
  const card = { dataset: { cardId: '17', cardRow: row } };
  const link = { closest: (selector: string) => selector === '[data-card-id]' ? card : null };
  const details = {
    closest: (selector: string) => selector === '[data-preview-source]' ? { dataset: { previewSource: 'card-instance' } } : null,
    ownerDocument: { getElementById: (id: string) => id === 'card-instance' ? link : null }
  } as unknown as Element;
  expect(sourceCard(details)).toBe(card);
});

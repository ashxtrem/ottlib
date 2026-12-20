import { expect, it } from 'vitest';
import { anchorIndex } from './useBrowseAnchor';

it('finds a moved title, then falls back to its nearest remaining sibling', () => {
  const anchor = { id: '3', index: 2 };
  expect(anchorIndex(['3', '1', '2'], anchor)).toBe(0);
  expect(anchorIndex(['1', '2'], anchor)).toBe(1);
  expect(anchorIndex([], anchor)).toBe(-1);
});

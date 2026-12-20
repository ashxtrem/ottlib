import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog, metadataStub } from './catalog.mjs';

test('catalog changes stay local to the chosen library and leave provider results intact', async () => {
  const first = catalog().libraries;
  first.single[0].title = 'Changed';
  assert.equal(first.noArt[0].title, 'Copper');
  first.unmatched.pop();
  first.mixed[0].aliases.push('Changed');
  first.mixed[0].tmdb = 999;
  const second = catalog().libraries;
  assert.equal(second.single[0].title, 'Copper');
  assert.equal(second.unmatched.length, 2);
  assert.deepEqual(second.mixed[0].aliases, ['Écho']);
  const provider = metadataStub('tmdb');
  const row = await provider.search('Echo', 1978);
  assert.equal(row.id, 1);
  row.id = 444;
  assert.equal((await provider.search('Echo', 1978)).id, 1);
});

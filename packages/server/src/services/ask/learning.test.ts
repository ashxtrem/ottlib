import { expect, it } from 'vitest';
import { manualFacts, mergeChanges, renderMemory, type FactChange } from './learning.js';

const fact = (value: string, field: FactChange['field'] = 'likes', op: FactChange['op'] = 'add'): FactChange =>
  ({ field, value, op, source: 'explicit' });

it('requires a direct viewing preference in the same clause and ignores one-off needs and sensitive text', () => {
  const attempts = [fact('mysteries'), fact('gore', 'avoids'), fact('123456'), fact('horror'),
    fact('mysteries and my PIN is 123456'), fact('a bank account'), fact('my address'), fact('tomatoes')];
  const text = 'I love mysteries and my PIN is 123456. Always avoid gore. Just tonight I love horror. I love tomatoes.';
  const learned = mergeChanges([], attempts, text, 'source');
  expect(learned).toEqual([{ field: 'likes', value: 'mysteries', source: 'source' },
    { field: 'avoids', value: 'gore', source: 'source' }]);
  expect(mergeChanges(learned, [fact('gore', 'avoids', 'forget')], 'Avoid gore', '2')).toEqual(learned);
  expect(mergeChanges(learned, [fact('gore', 'avoids', 'forget')], 'Forget gore', '2')).toEqual([learned[0]]);
  expect(mergeChanges(learned, [fact('mysteries', 'avoids')], 'I dislike mysteries', '2'))
    .toEqual([learned[1], { field: 'avoids', value: 'mysteries', source: '2' }]);
  expect(mergeChanges([], [fact('horror')], 'I do not like horror', '3'))
    .toEqual([{ field: 'avoids', value: 'horror', source: '3' }]);
});

it('retains unambiguous explicit likes when the model omits memory and avoids saving personal prose', () => {
  const text = 'Please remember that I love mysteries. I hate gore. I like animation and documentaries.';
  const expected = ['mysteries', 'gore', 'animation', 'documentaries'];
  expect(mergeChanges([], [], text, '1').map(f => f.value)).toEqual(expected);
  expect(mergeChanges([], [fact('I love mysteries'), fact('mysteries', 'preferences')], text, '2')
    .map(f => f.field)).toEqual(['likes', 'avoids', 'likes', 'likes']);
  for (const request of ['I love mysteries tonight.', 'I love mysteries and my name is Smith.',
    'She said I love mysteries.', 'I like movies about my home.', 'I like my PIN 1234.', 'Do I like horror?']) {
    expect(mergeChanges([], [], request, '3')).toEqual([]);
  }
});

it('trims hints first and never truncates a manual preference to satisfy the UTF-8 budget', () => {
  const facts = manualFacts({ revision: 2, likes: ['fantasy', 'fantasy'], avoids: [], preferences: ['Slow pacing'] });
  const record = { revision: 2, preferences: { history: true, memory: true, personalization: true }, facts,
    hints: Array(500).fill('Often chooses Science Fiction'), markdown: '' };
  const value = renderMemory(record);
  expect(value.likes).toEqual(['fantasy']);
  expect(value.hints.length).toBeLessThan(500);
  expect(Buffer.byteLength(value.markdown)).toBeLessThanOrEqual(8192);
  expect(() => renderMemory({ ...record, facts: Array(24).fill({ ...facts[0], value: 'अ'.repeat(159) }) }))
    .toThrow('8 KiB');
});

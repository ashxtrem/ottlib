/** Insert at the saved cursor or replace the selected text. Preserve punctuation and every spoken word. */
export function insertDictation(draft: string, start: number, end: number, transcript: string) {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const gap = (left: string, right: string) => /\S$/u.test(left) && /^[^\s,.;:!?)}\]]/u.test(right) ? ' ' : '';
  const newText = before + gap(before, transcript) + transcript;
  return { value: newText + gap(transcript, after) + after, cursor: newText.length };
}

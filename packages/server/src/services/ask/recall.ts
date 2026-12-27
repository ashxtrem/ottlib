import type { AskPick, AskStart } from '@ottlib/shared/ask';
import type { SavedExchange, SavedPick } from '../../repositories/askExchangeRepository.js';
import type { AskViewer } from './access.js';
import type { AskLibrary } from './library.js';
import type { Recall } from './prompt.js';
import { pickIdentity } from './profileMemory.js';
import { AskError } from './errors.js';

const names = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth'];
const position = new RegExp('\\b(' + names.join('|') +
  ')\\b(?=\\s+(?:one|pick|option|movie|film|show|recommendation|title|suggestion|result)\\b|[?.!,]|$)' +
  '|\\b(\\d{1,2})(?:st|nd|rd|th)\\b|(?:\\bnumber\\s*|#)(\\d{1,2})\\b', 'u');

function ordinal(text: string) {
  const match = position.exec(text);
  if (!match) return;
  return match[1] ? names.indexOf(match[1]) : Number(match[2] ?? match[3]) - 1;
}

function earlier(input: AskStart, exchanges: SavedExchange[]) {
  const text = input.text.toLowerCase();
  const index = ordinal(text);
  if (index === undefined || !/\b(yesterday|earlier|last time|last night|suggested|recommended|like|again|what|which|previous|previously|remind|recall)\b/.test(text)) return;
  let rows = exchanges;
  if (/\b(yesterday|last night)\b/.test(text)) {
    const day = new Date();
    day.setDate(day.getDate() - 1);
    rows = exchanges.filter(e => new Date(e.createdAtMs).toDateString() === day.toDateString());
  } else if (input.conversationId) rows = rows.filter(e => e.conversationId === input.conversationId);
  const entry = rows[0];
  const failure = () => new AskError(404, 'REFERENCE_UNAVAILABLE', 'Choose another earlier result.');
  if (!entry) throw failure();
  const library = entry.picks.filter(p => p.kind === 'library')[index];
  const discover = entry.picks.filter(p => p.kind === 'discover')[index];
  const section = /\b(outside|discover|discovery|external|not in (?:my |the )?library)\b/.test(text) ? 'discover'
    : /\b(library|owned|watch now)\b/.test(text) ? 'library' : undefined;
  if (library && discover && !section) throw new AskError(409, 'REFERENCE_REQUIRED', 'Choose a row or select the earlier title.');
  const pick = section === 'discover' ? discover : section === 'library' ? library : library ?? discover;
  if (!pick) throw failure();
  return { pick, exact: !/\b(?:like|similar|instead|funnier|shorter|longer)\b/.test(text) };
}

export async function recall(input: AskStart, history: SavedExchange[], library: AskLibrary, viewer: AskViewer,
  recent: (id: string) => SavedPick | undefined): Promise<{ context: Recall; exact?: AskPick }> {
  const context: Recall = { previous: [] };
  if (input.private) return { context };
  const explicit = input.reference?.pickId;
  const requested = explicit ? undefined : earlier(input, history);
  const previous = explicit ? history.flatMap(e => e.picks).find(p => p.pickId === explicit) ?? recent(explicit) : requested?.pick;
  if (explicit || requested) {
    const pick = previous && await library.restore(viewer, previous, input.excludedKeys);
    if (!pick) throw new AskError(404, 'REFERENCE_UNAVAILABLE', 'Choose an available title.');
    if (requested?.exact && input.scopes.includes(pick.kind)) return { context, exact: pick };
    context.reference = pickIdentity(pick).title.slice(0, 160);
  }
  if (input.conversationId) {
    const entries = history.filter(e => e.conversationId === input.conversationId).slice(0, 2).reverse();
    for (const entry of entries) {
      const titles = [];
      for (const saved of entry.picks.slice(0, 5)) {
        const valid = await library.restore(viewer, saved, input.excludedKeys);
        if (valid) titles.push(pickIdentity(valid).title.slice(0, 100));
      }
      context.previous.push({ request: entry.text.slice(0, 300), picks: titles });
    }
  }
  return { context };
}

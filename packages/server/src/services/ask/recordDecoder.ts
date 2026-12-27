import { z } from 'zod';
import { askLimits } from '../../config/ask.js';
import { ProviderError } from '../../providers/recommendations/RecommendationProvider.js';
import { criteriaSchema } from './criteria.js';
import { factChangeSchema } from './learning.js';

const plainText = z.string().trim().min(1).max(180).regex(/^[^\p{C}<>]+$/u)
  .refine(t => !/https?:|www\.|file:|hashlark:|[a-z]:\\|(?:^|\s)\/\w+\/|(?:api|token)[_-]?key/i.test(t));
const recordSchema = z.discriminatedUnion('type', [
  criteriaSchema.extend({ type: z.literal('criteria') }),
  z.object({ type: z.literal('library'), ref: z.string().regex(/^c[1-9][0-9]?$/), why: plainText }).strict(),
  z.object({ type: z.literal('discover'), title: plainText, year: z.number().int().min(1800).max(2200),
    mediaType: z.enum(['movie', 'tv']), why: plainText }).strict(),
  z.object({ type: z.literal('memory'), changes: z.array(factChangeSchema).max(8) }).strict()
]);
export type RecordLine = z.infer<typeof recordSchema>;
const invalid = () => new ProviderError('protocol_error');

/** Adapter text has already passed incremental UTF-8 decoding. Never interpret an incomplete JSON value. */
export class RecordDecoder {
  private bytes = 0;
  private buffer = '';
  private header = false;
  private final = false;

  private parse(line: string) {
    if (Buffer.byteLength(line) > askLimits.recordBytes || this.final) throw invalid();
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { throw invalid(); }
    const parsed = recordSchema.safeParse(raw);
    if (!parsed.success) throw invalid();
    const record = parsed.data;
    if (this.header === (record.type === 'criteria')) throw invalid();
    this.header = true;
    if (record.type === 'memory') this.final = true;
    return record;
  }

  *push(delta: string) {
    this.bytes += Buffer.byteLength(delta);
    if (this.bytes > askLimits.outputBytes) throw invalid();
    this.buffer += delta;
    let end;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      if (line.trim()) yield this.parse(line);
    }
    if (Buffer.byteLength(this.buffer) > askLimits.recordBytes) throw invalid();
  }

  *end() {
    if (this.buffer.trim()) yield this.parse(this.buffer);
    this.buffer = '';
    if (!this.header) throw invalid();
  }
}

import { z } from 'zod';
import { browseItemSchema } from './catalog.js';
import { titleSuggestionSchema } from './suggestions.js';

const uuid = z.string().uuid();
const revision = z.number().int().nonnegative();
const label = z.string().trim().min(1).max(180);
const code = z.string().regex(/^[A-Z0-9_]{1,64}$/);
export const askProviderIdSchema = z.enum(['codex', 'claude', 'antigravity']);
export const askProviderStateSchema = z.enum([
  'not_installed', 'needs_login', 'unsupported_version', 'usage_unverified', 'limited', 'unavailable', 'ready'
]);
export const askModelSchema = z.object({
  id: label, name: label, isDefault: z.boolean(), efforts: z.array(label), defaultEffort: label.nullable()
}).strict();
export const askProviderInfoSchema = z.object({
  id: askProviderIdSchema, state: askProviderStateSchema, version: label.nullable(), models: z.array(askModelSchema)
}).strict();
export const askSettingsSchema = z.object({
  revision, enabled: z.boolean(), provider: askProviderIdSchema, model: label.nullable(), effort: label.nullable(),
  fallback: z.boolean(), libraryLimit: z.number().int().min(1).max(15), discoverLimit: z.number().int().min(1).max(10),
  allowedProfileIds: z.array(z.number().int().positive()).max(6)
}).strict();
export const askSettingsResponseSchema = z.object({
  settings: askSettingsSchema, providers: z.array(askProviderInfoSchema)
}).strict();
export const askScopeSchema = z.enum(['library', 'discover']);
export const askStatusSchema = z.object({
  enabled: z.boolean(), provider: askProviderIdSchema, model: label.nullable(), state: askProviderStateSchema,
  scopes: z.array(askScopeSchema)
}).strict();

export const ASK_TEXT_LIMIT = 1000;
export const askStartSchema = z.object({
  requestId: uuid, text: z.string().trim().min(1).max(ASK_TEXT_LIMIT),
  scopes: z.array(askScopeSchema).min(1).max(2).refine(values => new Set(values).size === values.length),
  unwatched: z.boolean(), private: z.boolean(), conversationId: uuid.optional(),
  reference: z.object({ pickId: uuid }).strict().optional(),
  excludedKeys: z.array(z.string().min(1).max(200)).max(2000).optional()
}).strict();
export const askRunSchema = z.object({ runId: uuid, conversationId: uuid, expiresAtMs: revision }).strict();
const library = z.object({ kind: z.literal('library'), pickId: uuid, reason: label, item: browseItemSchema }).strict();
const discovery = z.object({ kind: z.literal('discover'), pickId: uuid, reason: label, suggestion: titleSuggestionSchema }).strict();
export const askPickSchema = z.discriminatedUnion('kind', [library, discovery]);
const envelope = { v: z.literal(1), runId: uuid, seq: z.number().int().positive() };
export const askEventSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelope, kind: z.literal('progress'), stage: z.enum(['preparing', 'library', 'ranking', 'discovery', 'finishing']) }).strict(),
  library.extend(envelope), discovery.extend(envelope),
  z.object({ ...envelope, kind: z.literal('notice'), code, requestedModel: label.optional(), effectiveModel: label.optional() }).strict(),
  z.object({ ...envelope, kind: z.literal('finished'), outcome: z.enum(['complete', 'partial', 'cancelled', 'failed']),
    libraryCount: revision, discoverCount: revision, code: code.optional(), retryable: z.boolean() }).strict()
]);

export const askPreferencesSchema = z.object({
  memory: z.boolean(), history: z.boolean(), personalization: z.boolean()
}).strict();
const fact = z.string().trim().min(1).max(160).regex(/^[^\p{C}]+$/u);
export const askMemoryUpdateSchema = z.object({
  revision, likes: z.array(fact).max(24), avoids: z.array(fact).max(24), preferences: z.array(fact).max(24)
}).strict();
export const askMemorySchema = askMemoryUpdateSchema.extend({
  markdown: z.string(), hints: z.array(fact)
});
export const askFeedbackSchema = z.object({ pickId: uuid, vote: z.enum(['like', 'dislike', 'clear']) }).strict();
export const askHistoryEntrySchema = z.object({
  id: uuid, conversationId: uuid, createdAtMs: revision, text: z.string(), libraryCount: revision, discoverCount: revision
}).strict();
export const askHistorySchema = z.object({ entries: z.array(askHistoryEntrySchema) }).strict();
export const askHistoryDetailSchema = z.object({ entry: askHistoryEntrySchema, picks: z.array(askPickSchema) }).strict();
export const askResetSchema = z.object({ confirm: z.literal(true) }).strict();

export type AskProviderId = z.infer<typeof askProviderIdSchema>;
export type AskProviderState = z.infer<typeof askProviderStateSchema>;
export type AskModel = z.infer<typeof askModelSchema>;
export type AskProviderInfo = z.infer<typeof askProviderInfoSchema>;
export type AskSettings = z.infer<typeof askSettingsSchema>;
export type AskSettingsResponse = z.infer<typeof askSettingsResponseSchema>;
export type AskScope = z.infer<typeof askScopeSchema>;
export type AskStatus = z.infer<typeof askStatusSchema>;
export type AskStart = z.infer<typeof askStartSchema>;
export type AskRun = z.infer<typeof askRunSchema>;
export type AskPick = z.infer<typeof askPickSchema>;
export type AskEvent = z.infer<typeof askEventSchema>;
export type AskPreferences = z.infer<typeof askPreferencesSchema>;
export type AskMemory = z.infer<typeof askMemorySchema>;
export type AskMemoryUpdate = z.infer<typeof askMemoryUpdateSchema>;
export type AskFeedback = z.infer<typeof askFeedbackSchema>;
export type AskHistoryEntry = z.infer<typeof askHistoryEntrySchema>;
export type AskHistory = z.infer<typeof askHistorySchema>;
export type AskHistoryDetail = z.infer<typeof askHistoryDetailSchema>;

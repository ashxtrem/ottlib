import { z } from 'zod';
import { movieSchema } from './index.js';

const key = z.string().min(1).max(100);
const num = z.number().int();
const id = z.coerce.number().int().positive();
export const capabilitiesSchema = z.object({
  installationId: key, dataEpoch: key, profileId: num, policyRevision: key, catalogueRevision: key,
  permissions: z.object({ localOnly: z.boolean(), canMaintain: z.boolean() }),
  features: z.record(z.number().int().positive())
});
export const intentSchema = z.enum(['single','series','collection','orderedShelf','resume']);
export const queueQuerySchema = z.object({ intent: intentSchema.optional(), shelfId: id.optional() })
  .refine(x => x.intent !== 'orderedShelf' || x.shelfId !== undefined);
export const catalogFileSchema = z.object({titleId:key,seasonId:key.nullable(),peerMovieIds:z.array(num.positive())});
export type CatalogFile = z.infer<typeof catalogFileSchema>;
export const nextDecisionSchema = z.object({
  intent:intentSchema, shelfId:num.nullable(),
  target: movieSchema.nullable(), reason: key, gap: z.boolean(), requiresConfirmation: z.boolean(), autoplay: z.boolean()
});
export const browseItemSchema = z.object({
  key, kind: z.enum(['movie','series','episode','unresolved']), title: z.string(), year: num.nullable(),
  showKey:z.string().nullable(), selectedSeason:num.nullable(), selectedEpisode:num.nullable(),
  seriesId: key.nullable(), season: num.nullable(), episode: num.nullable(), provenance: z.enum(['provider','filename','unknown']),
  posterUrl: z.string().nullable(), backdropUrl: z.string().nullable(), artwork: z.record(z.string()),
  overview: z.string().nullable(), genres: z.array(z.string()), rating: z.number().nullable(),
  available: z.boolean(), watched: z.boolean(), rewatch: z.boolean(), resumePositionMs: num.nullable(), durationMs: num.nullable(),
  editionId: key.nullable(), movieId: num.nullable(), inList: z.boolean(), versionCount: num,
  directors:z.array(z.string()), metadataIncomplete:z.boolean(), requiresConfirmation:z.boolean(),
  reason: z.string().nullable(), canPlay: z.boolean(), canMaintain: z.boolean()
});
export const browsePageSchema = z.object({ items: z.array(browseItemSchema), nextCursor: z.string().nullable(), revision: key, total: num });
export const versionSchema = z.object({ movieId: num, editionId: key, sizeBytes: num, audioLanguages: z.array(key), subtitleLanguages: z.array(key), available: z.boolean(), reason: key,
  durationMs: num.nullable(), height: num.nullable(), hdr: z.string().nullable(), resumePositionMs: num.nullable() });
export const seasonSchema = z.object({ id: key, season: num, count: num, availableCount: num, watchedCount: num, gaps: z.array(num) });
export const titleDetailSchema = z.object({
  item: browseItemSchema, versions: z.array(versionSchema), seasons: z.array(seasonSchema), revision: key, resumeMovieId: num.nullable()
});
export const seasonWatchSchema = z.object({ watched: z.boolean(), expectedRevision: key, confirmedCount: num.nonnegative() }).strict();
export const seasonResultSchema = z.object({ changed: num, revision: key });
export const membershipSchema = z.object({ inList: z.boolean(), revision: key });
export const homeRowSchema = z.object({ id: key, title: key, page: browsePageSchema.nullable() });
export const homeSchema = z.object({ rows: z.array(homeRowSchema), revision: key, expiresAtMs: num });
export const preferencesSchema = z.object({
  version: z.literal(1), rowOrder: z.array(key).max(50), hiddenRows: z.array(key).max(50), personalization: z.boolean(),
  audioLanguage: key.nullable(), subtitleLanguage: key.nullable(), autoplaySeries: z.boolean(), autoplayShelf: z.boolean()
}).strict();
const bool = z.enum(['true','false']).transform(v => v === 'true').or(z.boolean());
export const filterSchema = z.object({
  kind: z.enum(['movie','series','unresolved','episode']).optional(), genre: key.optional(), director:key.optional(), actor: key.optional(),
  year: id.optional(), minRating: z.coerce.number().min(0).max(10).optional(), watched: bool.optional(), available: bool.optional(),
  maxRuntime: id.max(1440).optional(), hdr: bool.optional(), audioLanguage: key.optional(), quality: key.optional(), collection: id.optional(), inList: bool.optional()
}).strict();
export const filterInputSchema = z.object({ name: key.trim().min(1), rules: filterSchema }).strict();
export const savedFilterSchema = filterInputSchema.extend({ id: key });
export const browseQuerySchema = filterSchema.extend({
  sort: z.enum(['title','year','added','quality','rating']).optional(), cursor: z.string().max(512).optional(),
  limit: id.max(100).default(36), q: z.string().trim().max(128).optional(), seek: z.string().max(16).optional(), filterId: key.optional(),
  group: z.enum(['title','actor','episode','collection','director']).optional()
}).strip();
export const displacedStateSchema=z.object({
  id:num,positionMs:num.nullable(),watched:num.nullable(),archivedAt:z.string(),matchesOriginal:z.boolean()
});
export const recoverStateSchema=z.object({archiveId:num.positive(),confirmed:z.literal(true)}).strict();
export type DisplacedViewerState=z.infer<typeof displacedStateSchema>;
export const displacedStatesSchema=displacedStateSchema.array();
export type RecoverState=z.infer<typeof recoverStateSchema>;
export const identityReviewFileSchema=z.object({
  movieId:num,titleId:key,editionId:key,season:num.nullable(),episode:num.nullable(),unresolved:z.boolean()
});
export const identityAuditEntrySchema=z.object({
  actor:num.nullable(),movieId:num,action:key,oldTitle:key.nullable(),newTitle:key.nullable(),
  oldEdition:key.nullable(),newEdition:key.nullable(),changedAt:z.string()
});
export const catalogReviewSchema=z.object({
  revision:key,files:identityReviewFileSchema.array(),changes:identityAuditEntrySchema.array()
});
export type CatalogReview=z.infer<typeof catalogReviewSchema>;
export type IdentityReviewFile=z.infer<typeof identityReviewFileSchema>;
export type IdentityAuditEntry=z.infer<typeof identityAuditEntrySchema>;
export const identitySchema = z.object({
  action:z.enum(['split','merge','timeline']),movieId:id,targetId:id.optional(),expectedRevision:key,confirmed:z.literal(true)
}).strict();
export type IdentityChange = z.infer<typeof identitySchema>;
export type Capabilities = z.infer<typeof capabilitiesSchema>;
export type QueueIntent = z.infer<typeof intentSchema>;
export type NextDecision = z.infer<typeof nextDecisionSchema>;
export type BrowseItem = z.infer<typeof browseItemSchema>;
export type BrowsePage = z.infer<typeof browsePageSchema>;
export type TitleDetail = z.infer<typeof titleDetailSchema>;
export type Version = z.infer<typeof versionSchema>;
export type Season = z.infer<typeof seasonSchema>;
export type Home = z.infer<typeof homeSchema>;
export type HomeRow = z.infer<typeof homeRowSchema>;
export type Preferences = z.infer<typeof preferencesSchema>;
export type SavedFilter = z.infer<typeof savedFilterSchema>;
export type BrowseQuery = z.infer<typeof browseQuerySchema>;
export type FilterRules = z.infer<typeof filterSchema>;

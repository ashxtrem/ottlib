import type { Capabilities } from '@ottlib/shared/catalog';
import { playbackOrderSchema } from '@ottlib/shared';
import type { PlaybackOrder, PlaybackProgressResult, PlaybackProgressUpdate } from '@ottlib/shared';
import { api, ApiError } from './apiClient';
import { getProfileToken } from './profileSession';

export interface ProgressViewer {
  origin: string;
  scope?: string;
  profileId: number;
  token: string | null;
}

type Save = { update: PlaybackProgressUpdate } | { complete: true; shelfId?: number; order?: PlaybackOrder };
type Pending = Save & { id: string; movieId: number };
export type ProgressStatus = 'saved' | 'pending' | 'error';

const pending = new Map<string, Pending>();
const volatile = new Set<string>();
const errors = new Set<string>();
const inFlight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
export function progressScopeOf(caps: Pick<Capabilities, 'installationId' | 'dataEpoch' | 'profileId'>) {
  return JSON.stringify([caps.installationId, caps.dataEpoch, caps.profileId]);
}

function prefix(viewer: ProgressViewer) {
  const base = encodeURIComponent(viewer.origin) + ':' + viewer.profileId + ':';
  return viewer.scope
    ? 'ottlib-progress-v2:' + base + encodeURIComponent(viewer.scope) + ':'
    : 'ottlib-progress-v1:' + base;
}
const movieKey = (viewer: ProgressViewer, movieId: number) => `${prefix(viewer)}${movieId}:`;

function notify() { listeners.forEach((listener) => listener()); }

export function subscribeProgress(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => { listeners.delete(listener); window.removeEventListener('storage', listener); };
}

function read(key: string): Pending | undefined {
  const inMemory = pending.get(key);
  if (inMemory) return inMemory;
  try {
    const item = localStorage.getItem(key);
    if (item) return JSON.parse(item) as Pending;
  } catch { /* Use the in-memory copy when storage is unavailable. */ }
  return undefined;
}

function keys(start: string): string[] {
  const result = new Set(pending.keys());
  try { Object.keys(localStorage).forEach((key) => result.add(key)); }
  catch { /* In-memory recovery remains available. */ }
  return [...result].filter((key) => key.startsWith(start));
}

// Early v2 keys included a fourth JSON field, policyRevision. Retry in place
// so a response can only settle the original event, even across tabs.
function scopedKeys(viewer: ProgressViewer, movieId?: number) {
  const start = movieId === undefined ? prefix(viewer) : movieKey(viewer, movieId);
  const matches = keys(start);
  if (!viewer.scope?.endsWith(']')) return matches;
  const previous = prefix(viewer).replace(/%5D:$/, encodeURIComponent(','));
  return matches.concat(keys(previous).filter(key =>
    movieId === undefined || key.split(':')[4] === String(movieId)));
}

function legacyKeys(viewer: ProgressViewer, movieId: number) {
  return viewer.scope ? keys(movieKey({ ...viewer, scope: undefined }, movieId)) : [];
}

function orderedLegacy(key: string, item: Pending) {
  const order = playbackOrderSchema.safeParse('update' in item ? item.update?.order : item.order);
  return order.success && key.endsWith(':' + item.movieId + ':' + order.data.generation);
}

export function legacyRecovery(viewer: ProgressViewer, ids: number[]) {
  let found = false;
  for (const key of ids.flatMap(id => legacyKeys(viewer, id))) {
    const item = read(key);
    if (!item) continue;
    if (orderedLegacy(key, item)) return 'ordered';
    found = true;
  }
  return found ? 'unverified' : null;
}

// Only an explicit choice can send pre-upgrade entries to this installation.
// Keep the original order so the server atomically rejects stale generations.
export async function recoverLegacy(viewer: ProgressViewer, ids: number[], accepted: () => void) {
  await Promise.allSettled(ids.flatMap(id => legacyKeys(viewer, id)).map(async key => {
    const item = read(key);
    if (item && orderedLegacy(key, item)) await send(viewer, key, item).then(accepted);
  }));
}

export function temporarySave(viewer: ProgressViewer,movieId:number) {
  return [...volatile].some(k=>k.startsWith(movieKey(viewer,movieId)));
}

export function progressStatus(viewer: ProgressViewer, movieId: number): ProgressStatus {
  const saves = [...scopedKeys(viewer, movieId), ...legacyKeys(viewer, movieId)].filter((key) => read(key));
  if (saves.some((key) => errors.has(key))) return 'error';
  return saves.length ? 'pending' : 'saved';
}

/** A response for a superseded save must leave the latest storage entry alone. */
function settle(key: string, item: Pending, failed: boolean): void {
  if (read(key)?.id !== item.id) return;
  if (failed) errors.add(key);
  else {
    volatile.delete(key);
    pending.delete(key);
    errors.delete(key);
    try { localStorage.removeItem(key); } catch { /* In-memory entry was removed. */ }
  }
  notify();
}

function expiredSave(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'PLAYBACK_SUPERSEDED' || error.status === 404);
}

function send(viewer: ProgressViewer, key: string, item: Pending): Promise<void> {
  if (getProfileToken() !== viewer.token || location.origin !== viewer.origin) return Promise.reject(Error('Viewer changed'));
  const existing = inFlight.get(item.id);
  if (existing) return existing;
  const path = `/api/movies/${item.movieId}`;
  const request = 'update' in item
    ? api<PlaybackProgressResult>(`${path}/progress`, { method: 'PUT', body: JSON.stringify(item.update), keepalive: true }, viewer.token)
    : api(`${path}/complete${item.shelfId === undefined ? '' : `?shelfId=${item.shelfId}`}`, {
      method: 'POST', body: item.order ? JSON.stringify({ order: item.order }) : undefined, keepalive: true
    }, viewer.token);
  const saving = request.then(result => {
    settle(key,item,false);
    if((result as PlaybackProgressResult | undefined)?.applied===false) throw Error('Playback superseded');
  }, (error: unknown) => {
    const expired = expiredSave(error);
    settle(key, item, !expired);
    throw error;
  }).finally(() => inFlight.delete(item.id));
  inFlight.set(item.id, saving);
  return saving;
}

export function queueProgress(viewer: ProgressViewer, movieId: number, save: Save): Promise<void> {
  const generation = ('update' in save ? save.update.order : save.order)?.generation ?? 'legacy';
  const key = `${movieKey(viewer, movieId)}${generation}`;
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const item = { ...save, movieId, id };
  errors.delete(key);
  try { localStorage.setItem(key, JSON.stringify(item)); pending.delete(key); volatile.delete(key); }
  catch { pending.set(key, item); volatile.add(key); }
  notify();
  return send(viewer, key, item);
}

export async function retryProgress(viewer: ProgressViewer, movieId?: number, accepted?:()=>void): Promise<void> {
  await Promise.allSettled(scopedKeys(viewer, movieId).map(async (key) => {
    const item = read(key);
    if (item) await send(viewer, key, item).then(accepted);
  }));
}

export async function recoverProgressBeforePlayback(viewer: ProgressViewer, movieId: number, waitMs = 2_000, accepted?:()=>void): Promise<boolean> {
  if (progressStatus(viewer, movieId) === 'saved') return true;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  // The explicit recovery button may have started ordered legacy requests.
  // Join those requests within the same timeout without authorizing new ones.
  const recovering = legacyKeys(viewer, movieId).map(key => {
    const item = read(key);
    return item && inFlight.get(item.id);
  });
  const retries = Promise.allSettled([retryProgress(viewer, movieId, accepted), ...recovering]);
  await Promise.race([retries, new Promise<void>((resolve) => { timeout = setTimeout(resolve, waitMs); })]);
  clearTimeout(timeout);
  return progressStatus(viewer, movieId) === 'saved';
}

export async function recoverTimeline(viewer:ProgressViewer, ids:number[], accepted:()=>void) {
  const peers=[...new Set(ids)];
  await Promise.all(peers.map(id=>recoverProgressBeforePlayback(viewer,id,2000,accepted)));
  return peers.filter(id=>progressStatus(viewer,id)!=='saved');
}

export function discardPendingProgress(viewer: ProgressViewer, movieId: number): void {
  for (const key of [...scopedKeys(viewer, movieId), ...legacyKeys(viewer, movieId)]) {
    const item = read(key);
    if (item) settle(key, item, false);
  }
}

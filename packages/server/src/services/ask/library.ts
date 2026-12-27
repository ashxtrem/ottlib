import type { AskPick } from '@ottlib/shared/ask';
import type { HideRepository } from '../../repositories/hideRepository.js';
import type { SavedPick } from '../../repositories/askExchangeRepository.js';
import type { CatalogService } from '../catalogService.js';
import type { PlaybackService } from '../playbackService.js';
import type { Group } from '../catalogGrouping.js';
import type { AskViewer } from './access.js';
import { facts, satisfies, type Criteria } from './criteria.js';
import type { Discovery } from './discovery.js';
import { accessDenied } from './errors.js';

export class AskLibrary {
  constructor(private readonly catalog: CatalogService, private readonly hides: HideRepository,
    private readonly playback: PlaybackService, readonly discovery: Discovery) {}

  async syncCatalog(viewer: AskViewer) {
    await this.catalog.drainProjection();
    if (!viewer.live()) throw accessDenied();
  }

  groups(viewer: AskViewer, excluded: string[] = []) {
    const hidden = new Set([...this.hides.list(viewer.scope.profileId), ...excluded]);
    return this.catalog.groups(viewer.scope).filter(({ item, files, selected }) =>
      (item.kind === 'movie' || item.kind === 'series') && item.canPlay && item.available && item.movieId !== null &&
      !item.requiresConfirmation && selected.metadata_status === 'matched' &&
      !hidden.has(item.key) && (!item.showKey || !hidden.has(item.showKey)) &&
      !files.some(f => hidden.has('m:' + f.id)));
  }

  async verify(viewer: AskViewer, original: Group, excluded: string[], criteria: Criteria[]) {
    if (!viewer.live()) throw accessDenied();
    if (!criteria.every(c => satisfies(facts(original), c))) return;
    try { await this.playback.movieFile(original.selected.id); }
    catch { return; }
    if (!viewer.live()) throw accessDenied();
    const current = this.groups(viewer, excluded).find(g => g.item.key === original.item.key);
    if (!current || current.selected.id !== original.selected.id || current.item.editionId !== original.item.editionId ||
      !criteria.every(c => satisfies(facts(current), c))) return;
    return current.item;
  }

  async restore(viewer: AskViewer, saved: SavedPick, excluded: string[] = []): Promise<AskPick | undefined> {
    if (!viewer.live()) throw accessDenied();
    if (saved.kind === 'discover') return this.discovery.available(saved.suggestion) ? saved : undefined;
    const group = this.groups(viewer, excluded).find(g => g.item.key === saved.key);
    if (!group) return;
    const item = await this.verify(viewer, group, excluded, []);
    if (item) return { kind: 'library', pickId: saved.pickId, reason: saved.reason, item };
  }

  /** Replay never sends a now-hidden title or silently replaces the selected edition. */
  async valid(viewer: AskViewer, pick: AskPick, excluded: string[], rules: Criteria[]) {
    if (pick.kind === 'discover') return this.discovery.available(pick.suggestion);
    const group = this.groups(viewer, excluded).find(g => g.item.key === pick.item.key);
    if (!group || pick.item.movieId !== group.selected.id || pick.item.editionId !== group.item.editionId) return false;
    return !!await this.verify(viewer, group, excluded, rules);
  }
}

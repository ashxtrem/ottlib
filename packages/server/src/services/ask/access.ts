import { createHash } from 'node:crypto';
import type { CatalogScope } from '../catalogService.js';
import type { InstallationRepository } from '../../repositories/installationRepository.js';
import type { HouseholdPolicy } from '../householdPolicy.js';
import type { ProfileSessionService } from '../profileSessionService.js';
import type { AccessPinService } from '../accessPinService.js';
import type { AskConfiguration } from './configuration.js';
import { profileRequired } from '../profileError.js';
import { accessDenied } from './errors.js';

export interface AskViewer {
  scope: CatalogScope;
  key: string;
  live: () => boolean;
}

export class AskAccess {
  constructor(private readonly config: AskConfiguration, private readonly installation: InstallationRepository,
    private readonly policy: HouseholdPolicy, private readonly sessions: ProfileSessionService,
    private readonly pins: AccessPinService) {}

  bind(scope: CatalogScope, token: string | undefined, accessToken: string | undefined, admin = false): AskViewer {
    const { profileId: id, deviceId, canMaintain } = scope;
    if (token !== undefined && (!token || !this.sessions.matchesViewer(token, id, deviceId))) throw profileRequired();
    const epoch = this.policy.refresh();
    const { installationId, dataEpoch } = this.installation.state(id);
    const revision = this.config.settings().revision;
    const key = createHash('sha256').update(JSON.stringify([id, deviceId, token, accessToken, installationId,
      dataEpoch, epoch, canMaintain])).digest('base64url');
    const live = () => {
      try {
        if (!this.pins.isAuthenticated(accessToken) || epoch !== this.policy.refresh()) return false;
        if (token ? !this.sessions.matchesViewer(token, id, deviceId) : this.sessions.requireProfile(undefined) !== id) return false;
        const current = this.installation.state(id);
        if (current?.installationId !== installationId || current.dataEpoch !== dataEpoch) return false;
        const features = this.config.features(id);
        return admin ? canMaintain && !!features.askAdmin : !!features.ask && this.config.settings().revision === revision;
      } catch { return false; }
    };
    if (!live()) throw accessDenied();
    return { scope, key, live };
  }
}

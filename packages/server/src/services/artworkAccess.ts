import type { InstallationRepository } from '../repositories/installationRepository.js';
import type { AccessPinService } from './accessPinService.js';
import type { HouseholdPolicy } from './householdPolicy.js';
import type { ProfileSessionService } from './profileSessionService.js';
import { versionKey, type ScannedVersion } from './scanner/fileIdentity.js';

export interface ArtworkRequest {
  signal?: AbortSignal;
  accessToken?: string;
  profileToken?: string;
  grant?: string;
  verifiedMedia?: ScannedVersion;
}

/** Bind the job to the original viewer. Only the safe namespace enters the cache. */
export class ArtworkAccess {
  constructor(private readonly installation: InstallationRepository, private readonly policy: HouseholdPolicy,
    private readonly pins: AccessPinService, private readonly sessions: ProfileSessionService) {}

  bind(id: number, profile: number, request: ArtworkRequest, still: boolean) {
    const epoch = this.policy.refresh();
    const { installationId, dataEpoch } = this.installation.state(profile);
    const live = () => {
      if (request.signal?.aborted || !this.pins.isAuthenticated(request.accessToken) ||
          epoch !== this.policy.refresh() || !this.policy.allowed(profile, id)) return false;
      if (this.policy.active && !this.policy.adultWithPin(profile) && !this.policy.restricted(profile)) return false;
      if (request.grant !== undefined && this.policy.resolve(request.grant, id) !== profile) return false;
      if (request.profileToken) {
        if (this.sessions.sessionProfile(request.profileToken) !== profile) return false;
      } else if (request.grant === undefined && this.sessions.requireProfile(undefined) !== profile) return false;
      const current = this.installation.state(profile);
      return current?.installationId === installationId && current.dataEpoch === dataEpoch;
    };
    const media = async (): Promise<boolean | ScannedVersion> => {
      if (!still && !this.policy.restricted(profile)) return true;
      const current = await this.policy.verifiedMedia(id);
      if (!current || (request.verifiedMedia && versionKey(request.verifiedMedia) !== versionKey(current))) return false;
      return current;
    };
    return { namespace: JSON.stringify([installationId, dataEpoch, epoch, profile]), live, media };
  }
}

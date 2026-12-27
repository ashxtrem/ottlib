import type Database from 'better-sqlite3';
import type { RecommendationProvider } from './providers/recommendations/RecommendationProvider.js';
import { createRecommendationProviders } from './providers/recommendations/providers.js';
import { createMetadataProviders } from './providers/metadata/metadataProviders.js';
import type { AccessPinService } from './services/accessPinService.js';
import type { ProfileSessionService } from './services/profileSessionService.js';
import type { HouseholdPolicy } from './services/householdPolicy.js';
import type { CatalogService } from './services/catalogService.js';
import type { PlaybackService } from './services/playbackService.js';
import type { PosterCacheService } from './services/posterCacheService.js';
import type { SettingRepository } from './repositories/settingRepository.js';
import type { ProfileRepository } from './repositories/profileRepository.js';
import type { ProfilePreferenceRepository } from './repositories/profilePreferenceRepository.js';
import { InstallationRepository } from './repositories/installationRepository.js';
import { AskProfileRepository } from './repositories/askProfileRepository.js';
import { AskSettingsRepository } from './repositories/askSettingsRepository.js';
import { AskExchangeRepository } from './repositories/askExchangeRepository.js';
import { AskFeedbackRepository } from './repositories/askFeedbackRepository.js';
import { OwnedTitleRepository } from './repositories/ownedTitleRepository.js';
import { HideRepository } from './repositories/hideRepository.js';
import { AskAccess } from './services/ask/access.js';
import { AskConfiguration } from './services/ask/configuration.js';
import { ProfileMemory } from './services/ask/profileMemory.js';
import { MemoryFiles } from './services/ask/memoryFile.js';
import { Discovery } from './services/ask/discovery.js';
import { AskLibrary } from './services/ask/library.js';
import { Recommender } from './services/ask/recommend.js';
import { AskRuns } from './services/ask/runs.js';

export interface AskModule {
  config: AskConfiguration;
  access: AskAccess;
  memory: ProfileMemory;
  runs: AskRuns;
}

export function createAskModule(db: Database.Database, root: string, dependencies: {
  profiles: ProfileRepository; sessions: ProfileSessionService; policy: HouseholdPolicy; pins: AccessPinService;
  preferences: ProfilePreferenceRepository; catalog: CatalogService; playback: PlaybackService; posters: PosterCacheService;
  settings: SettingRepository; providers?: RecommendationProvider[];
}): AskModule {
  const { profiles, sessions, policy, pins, preferences, catalog, playback, posters, settings, providers } = dependencies;
  const personal = new AskProfileRepository(db);
  const owned = new OwnedTitleRepository(db);
  const discovery = new Discovery(() => createMetadataProviders(settings.get()).find(p => p.name === 'tmdb'),
    owned, posters);
  const config = new AskConfiguration(new AskSettingsRepository(db), personal, profiles, policy,
    providers ?? createRecommendationProviders(), discovery.enabled);
  const access = new AskAccess(config, new InstallationRepository(db), policy, sessions, pins);
  const memory = new ProfileMemory(personal, new AskExchangeRepository(db), new AskFeedbackRepository(db),
    preferences, new MemoryFiles(root), policy.flags.history, owned);
  memory.restore(profiles.list().map(profile => profile.id));
  const library = new AskLibrary(catalog, new HideRepository(db), playback, discovery);
  const runs = new AskRuns(new Recommender(config, memory, library), library, memory);
  return { config, access, memory, runs };
}

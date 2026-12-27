import type { RecommendationProvider } from './RecommendationProvider.js';
import { CodexProvider } from './codexProvider.js';
import { ClaudeProvider } from './claudeProvider.js';
import { AntigravityProvider } from './antigravityProvider.js';

export function createRecommendationProviders(): RecommendationProvider[] {
  return [new CodexProvider(), new ClaudeProvider(), new AntigravityProvider()];
}

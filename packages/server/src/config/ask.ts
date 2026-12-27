export const askLimits = {
  profilesRunning: 2, runMs: 90_000, idleMs: 30_000, reconnectMs: 20_000, retentionMs: 5 * 60_000,
  heartbeatMs: 10_000, probeMs: 10_000, modelCacheMs: 5 * 60_000,
  historyCount: 20, historyMs: 90 * 86_400_000, memoryBytes: 8192, candidateCount: 60, candidateBytes: 48 * 1024,
  recordBytes: 8192, outputBytes: 128 * 1024, externalMs: 5000, externalParallel: 2,
  replayBytes: 2 * 1024 * 1024, replayEvents: 128, eventBytes: 128 * 1024, maxRetainedRuns: 48
} as const;

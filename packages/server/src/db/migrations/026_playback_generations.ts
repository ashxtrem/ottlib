export const playbackGenerationsMigration = `
CREATE TABLE IF NOT EXISTS playback_generations (
  movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  generation TEXT NOT NULL,
  sequence INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  watched_recorded INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (movie_id, profile_id)
);
`;

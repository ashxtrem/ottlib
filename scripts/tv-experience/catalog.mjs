/** Synthetic metadata and a fixed clock for offline tests. */
export const now = '2026-01-02T03:04:05.000Z';
export const clock = () => Date.parse(now);
const atlas = ['Atlas.S01E01', 'Atlas.S01E02'].map(name => ({ path: name + '.mp4', title: 'Atlas', unmatched: true }));
const film = name => ({ path: name + '.mp4', title: name });
const four = ['Copper', 'Indigo', 'Slate', 'Pearl'].map(film);
const sequence = (count, fn) => Array.from({ length: count }, (_, i) => fn(i + 1));

const mixed = [
  { ...film('Echo.1978'), title: 'Echo', year: 1978, tmdb: 1, imdb: 'tt0000001', aliases: ['Écho'] },
  { ...film('Echo.2010'), title: 'Echo', year: 2010, tmdb: 2, imdb: 'tt0000002' },
  { ...film('Conflict'), tmdb: 1, imdb: 'tt0000002' },
  { ...film('Theatrical'), tmdb: 3, edition: 'theatrical' },
  { ...film('Extended'), tmdb: 3, edition: 'extended', longer: true },
  { ...film('Copy.A'), tmdb: 4, titleOverride: '星の旅' },
  { ...film('Copy.B'), tmdb: 4 },
  ...sequence(100, n => {
    const episode = n < 3 ? n : n + 1;
    return { ...film('Series A/Atlas.S01E' + String(episode).padStart(2, '0')), title: 'Atlas',
      series: 'A', season: 1, episode, metadataMissing: n === 100 };
  }),
  { ...film('Series B/Atlas.S01E01'), title: 'Atlas', series: 'B', season: 1, episode: 1 },
  { ...film('Series A/Atlas.S00E01'), title: 'Atlas', series: 'A', season: 0, episode: 1 },
  { ...film('Series A/Atlas.S02E01E02'), title: 'Atlas', series: 'A', season: 2, episodes: [1, 2] },
  { ...film('Loose'), unmatched: true },
  { ...film('Renamed'), previous: 'Original.mp4' },
  { ...film('Disconnected/Offline'), detached: true },
  { ...film('Restored'), restored: true }
];

export function catalog() {
  return {
    revision: 1, now,
    libraries: {
      empty: [], single: [{ ...four[0] }], noArt: structuredClone(four), unmatched: structuredClone(atlas),
      missing: [{ ...film('Missing'), missing: true }], hidden: four.map(item => ({ ...item, hidden: true })),
      mixed: structuredClone(mixed),
      large: sequence(10000, n => ({
        ...film('Match ' + n), title: 'Match ' + n + (n % 25 ? '' : ' العربية ' + '長い翻訳'.repeat(20)),
        art: n % 2 ? 'generated' : null, hidden: n <= 100, shelf: n <= 9000 ? 1 : 2 + n % 19
      }))
    },
    shelves: sequence(20, id => ({ id, delayMs: id === 2 ? 5000 : 0, fail: id === 3, profile: id === 4 ? 'adult' : null })),
    profiles: [{ id: 'owner', role: 'owner', protected: true }, { id: 'adult', role: 'viewer' }, { id: 'child', role: 'restricted' }],
    installations: [{ name: 'alpha', firstMovieId: 1, epoch: 1 }, { name: 'beta', firstMovieId: 1, epoch: 2 }],
    playback: { file: '音声版.mp4', introMs: [1000, 3000], creditsMs: [14000, 16000], capHeight: 1080,
      mockedCases: ['missing-probe', 'image-subtitles', '4K-HDR', 'forced', 'SDH'] }
  };
}

export function metadataStub(name) {
  const rows = structuredClone(mixed);
  return {
    name,
    async search(title, year) {
      const row = rows.find(item => item.title === title && item[name] && (year == null || item.year === year));
      return row ? { title: row.title, year: row.year ?? null, id: structuredClone(row[name]) } : null;
    }
  };
}

# Disposable TV fixtures

Run `node scripts/tv-experience/generate.mjs` for an offline JSON catalog in a fresh OS temporary directory. Repeat to restore a clean copy. No application database or configuration is opened. Import `clock`, `metadataStub('tmdb')` or `metadataStub('imdb')` and `catalog()` from catalog.mjs in test harnesses. IDs are synthetic and must stay offline.

Add `--media` with FFmpeg, libx264 and ffprobe installed to materialize the small, mixed and playback folders. Set FFMPEG_PATH and FFPROBE_PATH for custom binaries. The generator checks that Surround.mkv contains six-channel AC-3 with a 5.1 layout. Add `--large` to also create 10,000 small files. Scan only the desired subfolder in an isolated test installation. Delete the printed temporary folder after use.

The playback clip has 440 Hz English and 880 Hz French tones. Use the second track for remux and Fragmented.mp4 for fallback. Add `--benchmark` to compare FFmpeg user and system CPU seconds for software H.264 encoding and video copy on this source. Repeat on the same idle machine. This comparison excludes server overhead and hardware acceleration.

The manifest describes simulated catalog states. A scan alone cannot apply visibility, identities, artwork, profile restrictions, old names, missing files, detached roots, metadata conflicts, chapter ranges or fault injection. Use those fields in mocks. HDR, image subtitles and SDH still need representative clips for decoder testing. Hardware, authentication, network and upgrade checks remain separate.

# Releasing OttLib

Before tagging, complete the [cross-client release checks and evidence record](experience-release.md). Include switch defaults, supported clients and recovery instructions with the release notes.

Releases are built by `.github/workflows/release.yml` when a `v*` tag is pushed. It builds the Android APKs and the server bundles for every platform, then creates a **draft** GitHub release with generated notes and a `SHA256SUMS` file. Review it and click **Publish**. The user-facing install guide is [install.md](install.md).

```bash
git tag v0.2.0
git push origin v0.2.0
```

Or release without a local checkout: **Actions → Release → Run workflow**, then enter the tag (`v0.2.7`) and the branch to release (default `master`). The run builds the latest commit on that branch, and only once every build passes does it create the tag there and draft the release. If the tag already exists it must point at that same commit, or the run stops before building anything. From the command line:

```bash
gh workflow run release.yml -f tag=v0.2.7 -f branch=master
```

The tag is the only version number: `v0.2.0` becomes Android `versionName` 0.2.0 and `versionCode` 200 (`major*10000 + minor*100 + patch`), and the version in the bundle file names. Tags with a suffix (`v0.2.0-rc1`) are published as pre-releases.

## Release assets

| Asset | Contents |
| --- | --- |
| `ottlib-tv-<version>.apk` | Android TV / Google TV app |
| `ottlib-mobile-<version>.apk` | Phone and foldable app |
| `ottlib-<version>-<os>-<arch>.zip` / `.tar.gz` | Server with its own Node.js runtime, ffprobe and (Windows, Linux) ffmpeg, a pinned BtbN GPL build verified by checksum in `scripts/bundle-ffmpeg.mjs`. macOS uses ffmpeg from the PATH. |
| `ottlib-<version>-<os>-<arch>-lite.zip` / `.tar.gz` | Server only (about 30 MB). Needs Node.js 22+ and, for media details and transcoding, `ffprobe` and `ffmpeg` from FFmpeg on the PATH. |
| `SHA256SUMS` | Checksums of everything above |

Bundles are built for `windows-x64`, `linux-x64`, `linux-arm64`, `macos-arm64` and `macos-x64`. Native modules (SQLite) are compiled for the platform each bundle is built on, so a bundle only runs on its own OS/arch.

## Running the server bundle

Extract it anywhere and run `start.bat` (Windows), `start.command` (double-click on macOS) or `./start.sh` (Linux/macOS). Open `http://localhost:8081`. `config/` and `data/` are created next to the launcher.

To upgrade, extract the new version and copy `config/` and `data/` from the old folder into it.

The bundles are not code-signed. Windows SmartScreen may ask you to confirm ("More info" → "Run anyway"). On macOS the launcher clears the download quarantine flag; if Gatekeeper still blocks `start.command`, run `xattr -dr com.apple.quarantine <folder>` once.

## One-time setup: Android signing

APKs are signed with a release keystore held in repository secrets. The build fails rather than fall back to the debug key if the secret is missing. This repo reuses the keystore from `ashxtrem/hashlark`; the two apps have different package names, so sharing one key is fine. Keep a backup of the keystore: if it is lost, installed users must uninstall before they can update.

Secrets can't be copied between repositories, so set them from the keystore file and its passwords:

```bash
base64 -w0 release.jks | gh secret set ANDROID_KEYSTORE_BASE64 --repo ashxtrem/ottlib
gh secret set ANDROID_KEYSTORE_PASSWORD --repo ashxtrem/ottlib
gh secret set ANDROID_KEY_ALIAS --repo ashxtrem/ottlib
gh secret set ANDROID_KEY_PASSWORD --repo ashxtrem/ottlib
```

For local signed builds, put the same values in `apps/android/keystore.properties` (see the Android section of the README).

## Try it without publishing

`node scripts/package-server.mjs --version 0.0.0-dev --variant full --out release` (after `npm run build`) produces the bundle for your own OS in `release/`.

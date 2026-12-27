# OttLib

OttLib is a self-hosted movie library for a trusted home network. Point it at your video folders, let it match titles and artwork, then browse and play your collection from a browser, an Android phone or foldable, or an Android TV / Google TV.

Get the downloads from the [latest release](https://github.com/ashxtrem/ottlib/releases/latest).

## What to download

| You want | Download |
| --- | --- |
| The server, nothing else installed | `ottlib-<version>-<os>-<arch>.zip` (Windows) or `.tar.gz` (Linux, macOS). Includes Node.js, ffprobe and, on Windows and Linux, ffmpeg (about 65 MB of the download). On macOS, install ffmpeg on the PATH for transcoding. |
| The server, smaller download | the same name ending in `-lite`. Needs Node.js 22 or later, plus FFmpeg (`ffprobe` and `ffmpeg`) on the PATH for media details and transcoding. |
| The Android TV app | `ottlib-tv-<version>.apk` |
| The phone / foldable app | `ottlib-mobile-<version>.apk` |
| To check your download | `SHA256SUMS` |

Server bundles are built for `windows-x64`, `linux-x64`, `linux-arm64`, `macos-arm64` (Apple silicon) and `macos-x64` (Intel). A bundle only runs on its own OS and CPU.

## Running the server

1. Extract the archive anywhere you want to keep it (`config/` and `data/` are created inside it).
2. Start it:
   - **Windows:** double-click `start.bat`.
   - **macOS:** double-click `start.command`.
   - **Linux:** run `./start.sh`.
3. Open `http://localhost:8081` on that machine, or `http://<that-machine's-ip>:8081` from another device on your network.
4. In **Settings**, add your video folders and, for posters and descriptions, a free [TMDb API key](https://www.themoviedb.org/settings/api) (an OMDb key is an optional fallback). Then start a scan.

Leave the launcher window open; closing it stops the server. To change the port or turn off network discovery, edit `config/config.json` (`port`, `advertise`) and restart.

**Firewall:** allow the server (Node.js) through your firewall for private networks, including inbound UDP so the TV and phone apps can discover it automatically.

### Optional recommendations

For [Ask OttLib](ask-ottlib.md), install and sign in to a supported CLI under the server's OS account. Open **Settings → AI recommendations** as the owner to verify the provider and enable access. Clients only need their usual OttLib connection.

### Upgrading

1. Finish playback and sync pending saves. In **Settings → Backups**, choose **Back up now** and check the new entry. Back up video files separately.
2. Stop the server before copying anything. Preserve the old installation and a separate backup of `config/` and the full directory named by `appDataPath` (normally `data/`).
3. Extract the new release alongside the old one. Copy the configuration and app data into the new installation. If the path is absolute or shared, change the new configuration to point to the working copy before first launch.
4. Start only the new server. Check files, profiles, watch history and permissions before resuming normal use. Keep the old data untouched until you have verified the upgrade.

See [schema migration, restore and rollback](catalogue-operations.md#upgrade-restore-and-rollback) for recovery steps.

### Things your OS may say

The downloads are not code-signed.

- **Windows SmartScreen** shows "Windows protected your PC": choose **More info**, then **Run anyway**.
- **macOS Gatekeeper** may block `start.command` the first time. Run this once in Terminal, then try again: `xattr -dr com.apple.quarantine <the extracted folder>`.

### Lite bundles

Install [Node.js](https://nodejs.org) 22 or later. For media details (codecs, audio and subtitle tracks), install [FFmpeg](https://ffmpeg.org) so that `ffprobe` is on your PATH. The browser player also needs FFmpeg's `ffmpeg` on the PATH to transcode files the browser can't play; without it, the server plays files directly only. The launcher tells you if any of them is missing.

## Installing the Android apps

The apps aren't on an app store, so you sideload the APK.

**Phone or foldable:** download `ottlib-mobile-<version>.apk` on the phone, open it, and allow your browser or file manager to install unknown apps when asked.

**Android TV / Google TV:** enable developer mode (Settings → System → About → click *Android TV OS build* seven times), turn on **Wireless debugging** or **USB debugging**, then from a computer:

```bash
adb connect <tv-ip>:5555
adb install -r --user 0 ottlib-tv-<version>.apk
adb shell cmd package compile -m speed-profile -f dev.ottlib.tv
```

`--user 0` matters on TVs with a second user profile. The last command applies the bundled performance profile right away so scrolling is smooth.

On first launch both apps list OttLib servers found on your network. If the list stays empty, type the address shown under **Settings → Server info** in the web app. The device must be on the same network as the server.

### Updating the apps

The apps check this repository's latest GitHub release when they start. When a newer one is out, a banner appears on Home (and on the Connect screen). Choose **Update** and the app downloads its APK, checks it against the release's `SHA256SUMS`, and hands it to Android's installer; confirm when Android asks. **Later** hides the banner until the next release. You can also check by hand, or turn the automatic check off, under **Settings → App updates**. The check sends a request to GitHub, so GitHub sees your IP address.

The first time, Android asks you to let OttLib install apps. On a phone, the app takes you to the right page. On Google TV it's usually **Settings → Apps → Security & restrictions → Unknown sources → OttLib**.

Updating only works between APKs signed with the same key. If you built and installed the app yourself (signed with a debug key), Settings says updates are unavailable for that build: uninstall it once and install the APK from a release. After an in-app update on a TV, the app may feel slower until Android optimises it overnight; run the `compile` command above to do that right away.

## Verifying a download

Compare a file against `SHA256SUMS`:

```bash
sha256sum -c SHA256SUMS --ignore-missing
```

On Windows: `Get-FileHash <file> -Algorithm SHA256`.

The Android APKs are signed with a release key whose certificate SHA-256 fingerprint is:

```
5A:90:D8:64:96:45:43:EB:51:43:70:22:99:D7:85:E2:53:A7:D4:98:5E:81:56:AE:CF:2D:DD:3E:B2:C4:64:3D
```

Android checks this key on updates: an APK signed with a different key can't update an installed copy.

## Notes

- OttLib is meant for a home network. Set an access PIN (Settings → Access PIN) if others share your network, and don't expose it to the internet: it serves plain HTTP.
- The bundled `ffprobe` and `ffmpeg` are unmodified builds of FFmpeg, licensed GPL-3.0; `ffmpeg` is the [BtbN FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) GPL static build (see `runtime/NOTICE.txt` in the full bundles).

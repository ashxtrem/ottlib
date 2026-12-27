# Profiles

A library can have up to six profiles, so each person in the house can keep their own watch list. Each profile keeps its own:

- resume positions (where each movie was left off)
- watched marks
- hidden titles on the web
- My List and catalogue preferences
- play history
- [Ask OttLib](ask-ottlib.md) preferences, feedback and conversation history when enabled

Shelves and server settings are shared. Profile data lives on the server, so a movie started on your phone resumes at the same point on the TV when you select the same profile.

The first profile is called **Home**. It is the owner profile, and it is created for you the first time the library runs.

## Picking a profile

- **In the web app:** when you open the library, a picker shows the profiles. Pick yours. Profiles with a lock have a PIN.
- **Switching:** click your profile chip in the header and choose **Switch profile**.
- **One profile, no PIN:** if the library has only Home and Home has no PIN, you never see the picker and nothing changes.

Your choice is remembered by the browser. Picking a profile on another device does not change this one.

## Managing profiles

Open **Settings → Profiles** to see the list.

| Action | Who can do it |
| --- | --- |
| Add a profile (up to six in total) | **Home** only |
| Rename or change the colour of a profile | An unrestricted viewer for their own profile, or **Home** |
| Set or change a profile PIN | An unrestricted viewer for their own profile with the current PIN if set, or **Home** for another profile. Restricted viewers must ask **Home**. |
| Clear a profile PIN | Only when no household restrictions are active. Viewers can clear their own PIN with the current PIN. Only **Home** can clear someone else's PIN. |
| Delete a profile | **Home** only. Home itself cannot be deleted. |

Deleting a profile also deletes its watch progress, watched marks, server-side hidden titles, My List and play history. With local-only maintenance enabled, manage other profiles directly on the server computer.

Names must be unique (ignoring capitals) and up to 24 characters.

## Profile PINs

A profile PIN is 4 to 8 digits. It stops family members from seeing or changing each other's lists.

The **access PIN** gates the server. A **profile PIN** protects a viewer's profile. Without household restrictions, a profile PIN alone leaves media links accessible. Use a trusted LAN. With [restricted profiles](catalogue-operations.md#optional-household-services), every unrestricted profile needs a PIN and media access requires current authorization.

## Forgotten PINs

For another profile's forgotten PIN, ask **Home** to open **Settings → Profiles**, select that profile and use **Change PIN** to set a replacement. With local-only maintenance enabled, do this on the server computer at localhost. While any household restriction is active, the server refuses **Clear PIN** for every profile.

**Home's PIN or the access PIN:** these can only be reset from the server computer. Requests from other devices are refused.

- In the web app, open **Settings → Reset PINs** on the server computer. This clears Home's PIN and the access PIN.
- Or, from the repository folder on the server computer, run:

  ```bash
  npm run reset-pins --workspace @ottlib/server
  ```

  The command prints what it cleared. Clearing the access PIN signs every device out.

Both methods clear Home's PIN and the access PIN together. Neither one clears only one of them.

## Playback across devices

Starting a title in the current web or Android player takes over progress for that title and profile. Later saves from the session account for intentional backward seeks. A completed session cannot add its resume point back or queue the next title again. Starting the title again begins a fresh session.

The web player stores the latest pending save locally for the current library and profile. It retries after reconnecting or returning to the library. If a save is still pending when you reopen a title, retry syncing or choose to discard that save and play. The server drops saves from superseded sessions.

Older players can still send progress without a generation. Those saves follow the previous arrival-order behavior. An older player can mark a title complete from a previous session or restore progress after completion when mixed with updated players.

Android also keeps pending ordered saves. Reconnect to the original server and profile and retry before clearing app data. See [TV controls and troubleshooting](viewing.md#when-playback-fails).

## Playing on a desktop

Use the built-in web player for progress reporting. On the server computer, the local player option can launch **VLC** at the saved position.

If VLC is not installed, OttLib says so and offers two choices: get VLC from [videolan.org](https://www.videolan.org/), or open the file in your default player.

Progress from VLC on another computer is not reported back to the library yet, so a movie watched that way does not update its resume point.

## Android apps

The Android TV and phone apps support profiles the same way the web app does.

- **Picking:** on first connect the app asks **Who's watching?** when the library has two or more profiles, or when its only profile has a PIN. With one profile and no PIN there is no picker, and the app selects that profile on its own.
- **Remembered per server:** the app keeps your pick for each library. It asks again only when that profile session stops working, for example when the profile is deleted or its PIN is set from another device.
- **Switching:** tap the profile chip on Home (phone: the top app bar; TV: the top navigation bar), or choose **Switch profile** in Settings. Both show when the library has two or more profiles or the current profile has a PIN.
- **Managing profiles:** the phone app only, under **Settings → Profiles → Manage profiles**. It has the same rights as the web app: create, rename, colour, set, change or clear a PIN, and delete. The TV app only picks profiles and enters PINs. It says: "Add or edit profiles in the web app or the phone app."
- **Watch Next (TV):** switching profile clears the TV's Watch Next row, and the next playback fills it again.
- **Hidden titles:** on Android these are still kept per device, not per profile.

An app older than this update can't open a library with profiles. It shows "Pick a profile to continue. On Android TV or phone, update the OttLib app." To fix it, update the app (**Settings → update**). See [install.md](install.md) for how to update the apps.

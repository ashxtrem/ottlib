# Watching across devices

This guide covers the current source tree. Installed releases and older servers may have fewer controls. See [server options and recovery](catalogue-operations.md) before enabling experimental features.

## Find a title

Select the same server and profile on each device. In grouped views, a series can occupy one card even if it spans many files. Open the series, check the season and episode number, then pick an episode or the suggested resume point. Check the affected count before marking a season watched or unwatched. Refresh if the list changes during confirmation.

- **Missing episode** — A gap between known episodes can interrupt playback. Check the library folder and scan status. An unknown finale or an unmatched filename may leave the sequence incomplete.
- **Unresolved title** — Search for the individual file title. Check year and metadata before asking the owner to correct its match. Missing artwork alone does not mean the file is offline.
- **Multiple versions** — Compare runtime, resolution, HDR, audio and subtitles, then select the exact file. A longer cut may have its own position. Grouping two versions under one title does not establish matching timelines.
- **Missing page** — Retry the failed page. If the catalogue changed, refresh the results and repeat the search. Check hidden titles and active filters before rescanning.

My List belongs to a profile. Shared shelves belong to the library. Hiding on Android applies to that device. Web hiding follows the profile. A saved filter reflects new matching titles as the library changes.

The server stores Home row order and visibility, personalization, language preferences and separate autoplay choices for series and ordered shelves per profile. Defaults use the server row order, no hidden rows, personalization on, no language preference and both autoplay options on. Individual clients may offer only some of these controls. TV artwork, larger text and reduced motion are local choices. **Standard** is the default Home presentation. Try **Cinematic** in TV Settings and return to Standard if scrolling slows down.

### Ask for recommendations

If the owner enabled [Ask OttLib](ask-ottlib.md), open it from Home or Search. Speak or type a request, review the text and select **Send**. Open a movie while the other picks arrive. **Stop** ends the search and keeps the visible picks. For a one-off request, turn on **Private** before sending.

### Grouped Home on TV

Use Left and Right to browse a row and Up and Down to move directly between rows of cards. Press OK to open a title. Press Menu or hold OK on a card to see its actions, followed by the available row actions. On an eligible shelf, choose **Play all in shelf order** to start the sequence.

To rearrange Home, open **Profile → Customize Home** and select a numbered row. Choose **Move up**, **Move down** or **Hide row**. **Reset row order and visibility** restores the default arrangement for that profile.

For individual videos, unrestricted viewers can open **Profile → All files**. If the library contains only unmatched videos and Home is empty, the **All files** shortcut also appears directly on Home.

### Grouped Home on Android phones, tablets and web

On Android, tap a poster for details or press and hold it for title and row actions. **Preview** brings that title to the top of Home. The three-dot button opens actions for the featured title. Open **Settings → Customize Home** to arrange rows, reset visibility or change autoplay. **Settings → All files** includes unmatched videos for unrestricted profiles.

On web, servers with grouped Home enabled open it by default. **Browse** searches the grouped library. Select a row heading to see the full row or use the bookmark on a poster to change My List. Open the profile menu for **Customize Home**, **All files** and, where available, **Classic Home**. Restricted profiles have a separate **Customize Home** link and cannot browse individual files.

### Find something you don't have yet

Title pages end with **More like this, not in your library**. Open a cast member to see the titles you have with them, followed by **More with** that person: other films and shows they act in that the library lacks. Select one to read about it: the plot, runtime, director, cast, and its IMDb, Rotten Tomatoes and Metacritic scores when the server has an OMDb key. The missing films of a collection open the same page.

**Find in Hashlark** on that page searches for the title on the server PC. To send a title without opening it, use **Find** under its poster on the web and phone, or hold OK on its card on Android TV. On the web, qBittorrent mode opens the in-app torrent search instead. Cast members open their own page when a title in your library credits them.

Suggestions come from TMDb, so they need a TMDb key and a title matched on TMDb. Answers are kept for 30 days, and a title drops out as soon as the library has it. While Find is off, suggestions can still be read about but not sent anywhere. Restricted profiles never see them.

## What plays next

Starting a single film from search does not queue the other results. In clients using explicit queues, choose series playback for consecutive episodes or start an ordered shelf to follow its sequence. Resume can restore a saved queue. Starting the title as a single item leaves that queue behind. Collections require confirmation. Check the next title when the order changes, an episode is missing, a version is uncertain or the next title was already watched. Restricted profiles use single-item playback.

If a newer session takes over, reopen the title to get its current position. A backward seek can update an ongoing session even after the watched threshold. A confirmed completion ends that session. Older clients can still overwrite newer progress. See [profiles and pending saves](profiles.md#playback-across-devices).

## TV remote

| While watching | Action |
| --- | --- |
| Controls hidden | Press OK to pause or play. Press Up or Down to show controls. |
| Short skip | Tap Left or Right with controls hidden. Rewind and Fast Forward keys also work. Quick taps add up. |
| Preview a seek | Hold Left or Right, or focus the timeline and press Left or Right. Move to the target, then press OK to jump. Back cancels before the idle timeout commits the jump. |
| Picture | Hold OK with controls hidden, or press Menu or Info. |
| Menus | Move with the D-pad and select with OK. Press Back to close the active panel before leaving playback. |

Under **Settings → Playback**, these three TV options start off. Change one at a time and reopen playback.

- **Unified player controls** adds a timeline, Audio & subtitles, Picture, Episodes where available and More. More includes diagnostics, Credits, external playback and speed when supported. Disable the option to return to the previous controls.
- **Match display refresh rate** depends on the display, OS and connected equipment. A brief black screen is possible. Turn it off if switching disrupts audio or the picture fails to return.
- **Try server conversion once after a decoder failure** allows a single recovery attempt. Check server FFmpeg availability and encoder load if it fails. Try a lower resolution or a different version.

### 3D subtitles on the BenQ GP520

Select **Picture → 3D Mode → Left-Right 3D** on the projector for a side-by-side movie. OttLib shows matching paired bitmap captions once, near the bottom edge. It fits them into the lower black bar when there is enough room and lifts them above the playback controls.

Keep **Audio & subtitles → Background** set to **Black** in the unified player to keep the picture from showing through the text. Size and bottom margin also apply to paired bitmap captions in 3D. The overlay stays at screen depth, so objects extending toward you can still appear closer than the words. Turning off 3D restores the regular subtitle layout. Captions permanently encoded into the video cannot be moved.

## When playback fails

- Check that the server is awake, the file is mounted and the selected profile can still open it. Reopen the title after a PIN change or expired link. Discovery cannot wake a sleeping server.
- Browser and Android codec support varies. Direct playback can use byte ranges. Remuxing changes the container and conversion may re-encode audio or video. A height cap, incompatible video or an unsafe MP4 seek index can require video encoding even for a track change. Missing FFmpeg, a busy encoder or unsupported HDR may prevent playback.
- Under **Audio & subtitles**, check the actual selected track. The unified TV controls adjust text delay in 100 ms steps up to five seconds either way. Reset returns to zero. Burned-in text is part of the picture. Image subtitles and styled ASS may need conversion or another player. See [subtitle setup](subtitles.md).
- External players may lack authorization for protected media and may leave progress unchanged. Keep the built-in player for reliable progress reporting. On a phone, check playback after returning from picture-in-picture or folding the display before starting another session.
- If progress remains pending, reconnect as the original viewer. On TV open **Settings → Playback → Retry pending saves**. Check free storage if saving fails. Discard only a save you are prepared to lose.

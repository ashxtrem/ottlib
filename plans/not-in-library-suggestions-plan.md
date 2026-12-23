# Not-in-library suggestions

**Goal:** from a title or a person, show films and shows the library does not have, and hand one to Find with a single press.
Applies to the web app, Android TV and the phone app. The person page is the main case: "Jessica Biel · 1 title" should
also show what else that person is in.

This replaces the earlier call against a filmography endpoint (HolyArrs review, 2026-11-10); the user asked for it on 2026-12-22.

## Decisions

| Question | Decision |
|---|---|
| Where do suggestions come from? | TMDb. Title: its recommendations, then its similar titles. Person: their acting credits. |
| Which person is meant? | The TMDb person credited under that name in a title the library owns, so two people with one name don't mix. Exact-name search only when no owned title came from TMDb. |
| What is left out? | Titles the library has (also when their drive is offline), unreleased titles, adult titles, and for a title page the parts its collection row already shows. For people also talk shows, news, reality, "as themselves" and shows with only one or two episodes. |
| Order | Title: TMDb's order, recommendations first. Person: most-voted first. |
| Where are they shown? | Title page (classic and grouped) under "More like this", and the person page under the owned titles. |
| What does selecting one do? | Opens its details, with Find on that page (the user's call of 2026-12-23; it used to go straight to Find). The card keeps a quick way to Find: a button under the poster on web and phone, holding OK on TV. |
| What do the details show? | TMDb's plot, runtime, director, cast, artwork and trailer (web), plus OMDb scores. Fetched when opened and kept for 30 days. Find works from the card's title and year, so it never waits; once the details are in, it sends the IMDb id too. |
| Which cast members can be opened? | Those a library title credits. Anyone else's page would be empty. |
| And while Find is off? | Suggestions still show, to read about. Missing collection parts stay a count on TV and phone. |
| Restricted profiles | No suggestions. The household guard refuses routes it does not list. |
| Caching | Provider answers for 30 days in SQLite, unfiltered, so a newly added title drops out at once. Posters go in the poster cache. |

## Shape

- `GET /api/movies/:id/suggestions` and `GET /api/people/suggestions?name=` both answer `TitleSuggestion[]`
  (`tmdbId, mediaType, title, year, posterUrl, rating, role`).
- `GET /api/suggestions/:mediaType/:tmdbId` answers `UnownedTitle`: `unownedTitleService`, `titleDetailsCacheRepository` (migration 032).
- Providers: optional `getRelatedTitles` and `getPersonTitles` on `MetadataProvider`; TMDb implements them.
- Server: `suggestionService`, `suggestionCacheRepository` (migration 031), `ownedTitleRepository`.
- Android: `SuggestionsViewModel` and `SuggestedTitleViewModel` in `core/presentation`; one row, one grid section and one details screen per app.

## Checks

- Provider mapping, ownership filter, cache reuse, stale cache when TMDb is down, route validation, restricted profile refusal.
- Contract fixture `title-suggestions.json` decoded strictly by the Kotlin DTO.
- Web, server and Android suites pass; a real request against the local library returns titles it does not own.

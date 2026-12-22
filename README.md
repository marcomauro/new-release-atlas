# New Release Atlas

Interactive **force-directed map** of my music archive (New Release Playlists).
Each node is a track; edges connect tracks that share an artist, or tracks of
the same genre that sound alike (closest mood). Node colour is the **inferred primary genre**; a radial force separates
the genres in space, forming clusters.

Static app: **Vite + React + D3**, with automatic deploy to **GitHub Pages**.
Data is loaded **at runtime** via `fetch` from `graph.json` (not inlined in the
bundle).

Current state: **1218 tracks · 7668 edges · 12 genres** (playlists #1–#58 + 1 extra, updated 2026-12-10).

Live: https://marcomauro.github.io/new-release-atlas/

[![New Release Atlas: the map of the archive, one island per genre, with the genre legend on the left and the Playlist pill at the bottom](docs/images/atlas-map.jpg)](https://marcomauro.github.io/new-release-atlas/)

*The map on desktop: one node per track, coloured by primary genre, each
genre gathered in its own island. Left: search, Reset and the clickable genre
legend; bottom: the **Playlist** pill that opens the Playlist Hub.*

---

## Stack

- **Vite 6** (build, dev server) + **React 18** (no TypeScript)
- **D3 7** for the force-directed simulation and zoom/pan
- **vite-plugin-pwa** (Workbox) for the installable, offline-capable PWA
- **GitHub Actions** for build + deploy to Pages

---

## Local setup

```bash
npm install
python3 scripts/build_graph.py --output public/graph.json
npm run dev
```

`build_graph.py` with no `--input` auto-selects the **richest archive available**
(see [the pipeline](#data-pipeline)), exactly like CI does. Open the URL printed
by Vite (e.g. `http://localhost:5173/new-release-atlas/`).

> **Important:** the map loads `graph.json` via `fetch`, so it only works when
> served by a server (dev server, `npm run preview`, or Pages in production).
> Opening the built file by double-clicking **won't** work, because of the CORS
> policy on local files.

### Production build

```bash
npm run build      # generates dist/
npm run preview    # serves dist/ locally for a realistic check
```

---

## Features

### The map ([`src/MusicNetwork.jsx`](src/MusicNetwork.jsx))

- D3 force-directed graph, one node per track, coloured by **primary genre**;
  a radial force pulls each genre toward its own region, forming clusters.
- **Drawn on a single `<canvas>`** ([`src/graph/canvasMap.js`](src/graph/canvasMap.js)),
  at most once per frame: the map computes what is lit, dimmed, selected or
  playing, the canvas paints it and answers which node is under the pointer.
  It replaced ~10,000 SVG elements rewritten on every tick (2–4× smoother).
- **Interactive legend filter** (left), **search**, **zoom / pan / drag**, and a
  **detail panel** on node click (with Spotify link and track metadata).
- **Framed on load**: while the first layout settles the camera follows it, so
  the whole map ends up inside the free area (clear of header, legend and the
  Playlist pill). Any pan, zoom or drag hands the camera back to you; **Reset**
  returns to the framed overview.
- **Zoom + fan picking** (touch): a precise tap on a lone dot selects it; a tap
  in a crowded cluster zooms toward it, then fans the 8 nearest tracks out
  with their names to pick from. The fan's **＋** brings the map 2× closer,
  where dots can be tapped directly; a pan or pinch closes the fan.
- **Selection survives the sheet** (mobile): closing a track's detail sheet keeps
  it selected on the map (halo, neighbours, labels); a pill above the Playlist
  button reopens the sheet or clears the selection, and tapping the selected
  dot reopens it too. On desktop the docked card leaves the map visible, so
  closing it still deselects.
- **Two-step hover** (desktop): the track's name shows at once; its
  neighbours and edges light up only after the pointer rests ~0.5 s on it,
  so sweeping the mouse across the map no longer flashes it.
- **Thinned artist cliques**: an artist with more than 5 tracks is drawn (and
  pulled together) by a ring with chords instead of a complete clique — about
  1,200 fewer lines. It is a drawing decision only: playlists walk the full
  graph, and hovering or selecting a track still shows every real connection.
- Edges are weighted by relationship type and can be **re-weighted live** without
  rebuilding the graph (see [Route weights](#route-weights--mood)).

### Prompt → playlist ([`src/components/PlaylistHub.jsx`](src/components/PlaylistHub.jsx) + [`src/playlist.js`](src/playlist.js))

At the bottom of the map there's the **Playlist Hub** (the "Playlist" pill):
describe what you want to hear and the app builds a playlist by **traversing
the graph**, highlighting the chosen tracks and drawing the listening path that
connects them. Minimalist rule: **the ask or the result, never both** — with no
playlist the panel is just a prompt row; once one exists, the **active playlist
card** (the one on the map) takes over the panel with all of its actions
together (▶ Play, ↻ Regenerate, ⚖ Tune, ↗ Export) and the tracklist, while the
prompt folds behind a small **+ New** in the header. Previous generations sit
in a compact, restorable **history**. Pressing ▶ Play collapses the hub so the
route is immediately visible.

**No external AI / no API:** the interpretation is a client-side rule engine
([`src/playlist.js`](src/playlist.js)), so it works offline and is free and
private. It understands (IT/EN):

- **genres** ("jazz", "soulful house", "uk jazz", "neo-soul", "downtempo", …)
- **moods** ("relaxing", "energetic for the party", "focus", "groovy")
- **seed artist / track** with a cue: "like Moodymann", "similar to Louie Vega"
  (it also searches titles, e.g. remixes)
- **number of tracks** ("12 tracks", "a dozen", "long")

Examples: `relaxing jazz, 15 tracks` · `soulful house for the party` ·
`like Moodymann` · `mix neo-soul and uk jazz for the evening` · `surprise me`.

How the playlist is built:

- with a **seed**: it starts from the track and grows by affinity along the
  strongest links (shared artist, shared genre), optionally filtered by genre.
  Each step picks at random among the 12 best candidates, favouring the top
  ranks (rank 1 ≈ 47%, 2 ≈ 25%, 3 ≈ 13% at the default variety), so
  **Regenerate** gives a different playlist instead of the same path every
  time; the **Variety** slider sets how far down the ranking it goes (0 = always
  the best, fully repeatable) — `SEED_SAMPLING` / `pickRanked` in `src/playlist.js`;
- by **genre/mood**: it selects by genre match + centrality (hub nodes), with
  artist diversity and balancing across the requested genres;
- **artist diversity**, so an artist with a heavy presence in the graph (many
  tracks, features, remixes) doesn't take over: each extra appearance of an
  artist already in the playlist costs a growing penalty (k² per credit). The
  *first* repeat is cheaper the more the artist recurs in the graph
  (penalty/√tracks), so a recurring artist usually gets a 2nd track while a
  3rd stays rare; hard caps of 2 tracks as primary artist
  and 3 credits in *any* role (featuring, remixer); and centrality is damped by
  √(artist's track count), so prolific artists don't start ahead
  (`ARTIST_DIVERSITY` / `hubDegree` in `src/playlist.js`);
- the final order is a "nearest-neighbour" path over the links, for a smooth listen.

Click a track in the list to isolate it on the graph. You can also **click any
node** on the map and hit **Generate playlist** in its detail panel: this seeds a
playlist from that track and grows it along the graph connections.

### Route weights & mood ([`src/WeightControls.jsx`](src/WeightControls.jsx))

Sliders (shared between the track panel and the chat) let you steer how the
playlist path is grown, without rebuilding the graph:

- **Route weights** — relative pull of each link type:
  Primary genre · Artist · Secondary genre.
  Defaults (the layout's hierarchy): `artist 3.0 · primary 1.2 ·
  secondary 0.6`.
- **Variety (random)** — injects controlled randomness into the traversal.
- **Mood** — an *influence* slider plus per-axis targets
  (energy / valence / danceability / acousticness / instrumentalness, 0–1) that
  bias selection toward tracks matching the desired feel. Mood values come from
  the enriched archive's `mood_parameters` (see [the pipeline](#data-pipeline)).

### Playback — mini-player ([`src/PlayerBar.jsx`](src/PlayerBar.jsx) + [`src/YouTubePlayer.jsx`](src/YouTubePlayer.jsx) + [`src/spotifyConnect.js`](src/spotifyConnect.js))

A persistent mini-player follows the generated **route**. A small switch in the
player (`● YouTube · Spotify`) picks the **listening source**; the choice is
remembered and switching keeps the position in the route.

- **YouTube mode** (offered by the switch as soon as the graph has YouTube
  matches; it becomes the **default** once they cover ≥ 80% of the tracks —
  `YOUTUBE_DEFAULT_MIN` in `MusicNetwork.jsx` — so a half-resolved archive
  doesn't skip most of a route): **full tracks for everyone, no
  account**. The app owns the queue: the YouTube IFrame player plays one video
  at a time (the `videoId` was resolved offline into `graph.json`, see
  [`scripts/resolve_sources.py`](scripts/resolve_sources.py)) and the route
  advances with [`src/playbackRoute.js`](src/playbackRoute.js), skipping tracks
  without a match and videos YouTube refuses to embed. YouTube's rules are kept:
  the video is always visible and at least 200×200, nothing overlays it, no
  audio-only playback; served from `youtube-nocookie.com`. Mobile browsers pause
  it when the screen locks.

The **Spotify** source works in two modes:

- **Connect mode** (Spotify Premium): the app acts as a **remote control** for
  your Spotify device via the Web API, playing **full tracks** in sequence (also
  on mobile). Login is **OAuth Authorization Code + PKCE, 100% client-side** — no
  secret in the bundle. A device selector (“Play on …”) lets you pick the target.
  Commands are **serialized** and **deadline-bound** (8 s reads, 10 s play /
  transfer, one retry on 502/503/504/timeout — [`src/connectTransport.js`](src/connectTransport.js)),
  and a route starts with a **wake-then-play** sequence — transfer *without*
  autoplay, wait until the device reports active, then play with an explicit
  `device_id` — because firing play straight at an inactive desktop client
  freezes it (macOS). The route is played from **one private playlist,
  “Atlas · now playing”**, that the app rewrites on every start
  ([`src/routePlaylist.js`](src/routePlaylist.js)): a play with a bare list
  of track `uris` is acked by the Web API but the clients (desktop and phone)
  no longer load it — they go silent with no track. A login from before this
  change lacks the playlist scope; the player then asks to **Reconnect** once.
  Request-by-request trace in the browser console:
  `localStorage.nra_debug = "1"`, then reload.
  **Several people, one app:** each person signs in with their own Spotify
  account on their own browser (tokens and the route playlist are per account).
  The 🔊 panel shows who is signed in, with **Switch account** (forgets this
  browser's login and reopens Spotify's account page with `show_dialog`, which
  offers “Not you?”) and **Sign out** (back to previews).
  **Allowlist:** the Spotify app is in Development Mode, so Connect only works
  for the accounts added in the dashboard's *User Management* (max 5) — Premium
  alone is not enough. Any other account logs in but every API call answers
  403; the player detects it (`GET /me` → 403, [`src/spotifyAccount.js`](src/spotifyAccount.js))
  and says so, offering **Switch account** or **Previews** instead of failing
  silently.
- **Embed mode** (not logged in): the official Spotify embed plays a **~30s
  preview** and auto-advances along the route, with an opt-in
  **“Listen full · Spotify Premium”** button to switch to Connect mode.

> Connect mode needs the deployment's **redirect URI** to be registered in the
> Spotify app dashboard, and each listener's Spotify **email** in its
> *User Management* list. The redirect is computed as
> `window.location.origin + import.meta.env.BASE_URL` (so it follows `base`).
> The client id lives in [`src/spotifyConnect.js`](src/spotifyConnect.js).

### Export to Spotify ([`src/export.js`](src/export.js))

Every generated playlist has an **↗ Export** button: no login, no configuration.
We export the **exact Spotify links** of the tracks (we already have them in the
graph, so the match is precise) and hand them to an external tool:

- on click the links are **copied to the clipboard** and downloaded as **CSV**,
  and **[Spotlistr](https://www.spotlistr.com/search)** opens in a new tab;
- paste the list into Spotlistr → Spotify login → it creates the playlist;
- alternatively: paste the links into a **Spotify desktop** playlist, or import
  the CSV/TXT with **[Soundiiz](https://soundiiz.com/tutorial/import-text-to-spotify)**.

### Install as an app (PWA)

The app is a **Progressive Web App**: installable on desktop and mobile, working
**offline** after the first visit.

- **Desktop (Chrome/Edge):** the "Install" icon in the address bar, or menu ⋮ →
  *Install New Release Atlas*.
- **iOS (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu ⋮ → *Install app*.

Technical details (via [`vite-plugin-pwa`](https://vite-pwa-org.netlify.app/),
configured in [`vite.config.js`](vite.config.js)):

- A generated **manifest** with `scope`/`start_url` under the `base`
  `/new-release-atlas/`, `display: standalone`, theme `#2b2724`.
- A **service worker** (Workbox, `registerType: 'autoUpdate'`) that precaches the
  app shell **and `graph.json`** → the map is available offline. It updates itself
  on every new deploy. Google Fonts are cached at runtime (cache-first).
- **Icons** in `public/`: `pwa-192.png`, `pwa-512.png`, `pwa-1024.png`,
  `pwa-maskable-512.png`, `pwa-maskable-1024.png`, `apple-touch-icon-180.png`
  and `favicon.svg`. The PNGs are rendered from the vector masters
  [`assets/icon.svg`](assets/icon.svg) and [`assets/icon-maskable.svg`](assets/icon-maskable.svg)
  with `swift scripts/render_icons.swift` (macOS), opaque (no alpha — macOS
  puts a non-opaque icon on a grey plate in the Dock). The 1024s serve Retina
  docks and launchers and are not precached.

> Installing requires **HTTPS** (or `localhost`). In `npm run dev` the service
> worker is disabled by default.

---

## Data pipeline

The live map is driven by **one archive**: `data/spotify_archive_enriched.json`
(the AI-enriched archive — genres, subgenres, mood, `mood_parameters`, bpm).
Everything else that used to feed the map (the classic genre/audio enrichment
pipeline) is **frozen in [`legacy/`](legacy/README.md)** and is not part of the
flow anymore. All committed scripts are stdlib-only and fully offline.

```
 PHASE A — data prep (outside the repo · you + AI)
 ──────────────────────────────────────────────────
 support.json   raw tracklist of the new playlist(s)
 char.json      expert characterization of the NEW tracks only

 PHASE B — merge & publish (in the repo · automated)
 ──────────────────────────────────────────────────
 scripts/add_playlist.py         validates + merges into the enriched archive
        │                        (reuse of existing characterizations, duplicate
        ▼                        detection, metadata update, .bak backup)
 data/spotify_archive_enriched.json     the single source of truth
        │
        ▼  scripts/build_graph.py       idempotent, stdlib only — nodes + edges + clusters
 public/graph.json                      the map's input, served statically
```

The full step-by-step (input formats, decision checkpoints, validation rules) is
in [`docs/ADDING_PLAYLISTS.md`](docs/ADDING_PLAYLISTS.md).

### Which archive does `build_graph.py` use?

When run **without `--input`** (the default, and what CI does) it auto-selects the
**first existing** file in this order:

1. `data/spotify_archive_enriched.json` ← **the live source** (#1–#50 + extra)
2. `legacy/data/spotify_archive_features.json` (frozen fallback, #12–#32)
3. `legacy/data/spotify_archive_genres.json` (frozen fallback, #12–#32)

Pass `--input <file>` to force a specific archive. The build degrades gracefully:
node fields that aren't present in the chosen archive (audio, mood, subgenres…)
are simply omitted.

### The archive

**`data/spotify_archive_enriched.json`** holds `metadata` (counts, playlist
range, duplicate notes), `playlists[]` (archival, per-playlist tracklists) and
`tracks_flat[]` (one entry per occurrence — what `build_graph.py` actually
reads). Every track carries the full enrichment: `genres`/`genre_primary`
(12-value taxonomy), `subgenres`, `mood` descriptors, numeric `mood_parameters`
(energy/valence/danceability/acousticness/instrumentalness, 0–1) and
`bpm`/`bpm_source`. The historical RAW/genres/features archives live in
[`legacy/data/`](legacy/README.md), frozen at #12–#32.

### The scripts

- **`scripts/add_playlist.py`** — automated Phase B: takes `support.json` (+
  `char.json`), validates, merges into the enriched archive with backup, updates
  `metadata`, annotates duplicates, and optionally rebuilds the graph (`--build`).
  Stops with a to-do report if any new track lacks a characterization.
- **`scripts/dedupe_tracks.py`** — unifies two Spotify ids that are the *same
  recording* (single vs album re-release), which `add_playlist.py` keeps
  separate by policy: occurrences are rewritten onto the canonical id, empty
  fields (typically `bpm`) are filled from the merged entry, no track is
  removed from any playlist, and the retired id stays traceable in
  `metadata.deduped_reissues`. `--dry-run` / `--build` like the others.
- **`scripts/update_bpm.py`** — applies the BPMs a `char.json` marks
  `"measured"` (computed from the audio) to tracks already in the archive,
  which `add_playlist.py` never touches: only `bpm`/`bpm_source` change, in
  every occurrence of the id; `"measured"` wins over `"estimated"`, a
  `"verified"` BPM is kept. `--dry-run` / `--build` like the others.
- **`scripts/build_graph.py`** — builds `public/graph.json`. Idempotent: it
  regenerates the whole graph from the archive's current state.
- **`scripts/resolve_sources.py`** — finds each archive track on **YouTube**
  (YouTube Data API v3, key in `$YOUTUBE_API_KEY`), offline, never in the
  browser. Scores candidates on title, artist, duration and official uploads
  ("Topic" or the artist's own channel, preferred over re-uploads); a duration
  off by more than 30 s (teasers, interviews, live takes) is never a match;
  only confident matches reach the graph, uncertain ones are listed for
  review. API search never returns YouTube Music "Art Tracks", so when the first
  search has no confident match it reads the uploads of the artist's
  `Artist - Topic` channels (looked up once per artist, cached in
  `data/sources.json` → `youtube_topic`); once an artist's Topic channels are known, their uploads are checked *first*, so further tracks by that artist need no search at all (~5–10 quota units instead of 100–200, and no use of the daily search limit). For a new artist with two or more tracks still to resolve, the Topic channel is looked up *before* the video search, so the rest of their tracks are free too. The binding limit is YouTube's **Search Queries per day = 100** (`rateLimitExceeded` beyond it), not the 10,000-unit quota. Incremental and quota-aware
  (~75–90 tracks/day on the default quota; `--retry-none` / `--retry-review`
  search again):
  it saves after every track into `data/sources.json` and just stops when the
  quota is spent — rerun it the next day. Manual fixes go in
  `data/source_overrides.json` (`"<id>": "<videoId>"` or `null`), which always
  wins. `--report` prints coverage and the review list without any network.
- **`scripts/check_archive.py`** — CI guard: verifies the enriched archive's
  internal consistency (counts, full enrichment, valid playlists) before the
  graph is generated. A corrupted merge stops the deploy here.
- **`scripts/check_artist_aliases.py`** — report (not a CI guard) of artist
  names that are probably the same act written differently: same name up to
  case/accents/punctuation, a name contained in another ("Herbert" ⊂ "Matthew
  Herbert", strong when both are credited on the same track), near-duplicate
  typos. Aliases split the artist-diversity counts and the shared-artist links.
  Confirmed ones go in **`data/artist_aliases.json`** (`"alias": "canonical
  name"`): `build_graph.py` unifies them in the graph only — the archive stays
  as Spotify credits it — and the check stops reporting them.
- **`scripts/check_docs.py`** — CI guard: fails the build if this README's
  "Current state" line drifts from the freshly regenerated `graph.json`.
- **`tests/`** — stdlib `unittest` suite for the data pipeline
  (`python3 -m unittest discover -s tests`), also run in CI. It includes
  `test_unicode_safety.py`: the archive holds titles published under
  Zalgo-style pseudonyms (one is 255 code points / 501 UTF-8 bytes with
  hundreds of combining marks), and those tests fail if any future refactor
  normalizes, truncates or regex-cleans a title anywhere in the pipeline.
- The classic enrichment scripts (`enrich_genres.py`, `enrich_audio.py`,
  `genre_map.py`) are archived in [`legacy/scripts/`](legacy/README.md).

### `graph.json` schema

Compact "format 3": links reference nodes by **integer index** and carry no
`weight`; nodes carry no `url`. The front-end hydrates at load time
(`hydrateGraph` in `MusicNetwork.jsx`): indices → ids, `weight` recomputed from
`c` × `meta.linkWeights`, `url` derived from the id. ~40% smaller payload; old
full-format files still load fine.

```jsonc
{
  "nodes": [{
    "id", "title", "artist", "artists", "duration", "duration_sec",
    "genres", "genre", "community",          // community = cluster index (genre by frequency)
    "playlists", "degree",
    "era", "era_norm", "genre_count", "bridging", "artist_track_count",
    // present only when true/available (soft degradation):
    "is_bridge?", "is_remix?", "remixer?", "is_instrumental?", "is_live?", "is_interlude?",
    "mood?", "subgenres?", "bpm_source?",
    "bpm?", "key?", "mode?", "camelot?",
    "energy?", "valence?", "danceability?", "acousticness?", "instrumentalness?",
    "year?", "popularity?",
    "yt?"                                    // YouTube videoId (data/sources.json + overrides)
  }],
  "links": [{ "source": nodeIndex, "target": nodeIndex, "c": [artist, primary, secondary] }],
  "genres": ["...ordered by frequency = cluster index..."],
  "meta": { "format": 3, "unique_tracks", "edges", "genres", "playlists", "playlist_range", "updated", "linkWeights",
            "components": ["artist", "primary", "secondary"],   // link kinds, in the order of c
            "sources": { "youtube": n } }    // playable tracks per listening source
}
```

### How the edges are built

Each edge keeps its components separately in `c = [artist, primary,
secondary]`, so the front-end can re-weight on the fly. The default weights
(`meta.linkWeights`, used for the layout and as the initial slider values):

- **shared artist** → strong link (`3.0`): every pair of tracks with an
  artist in common (features and remixers included);
- **shared primary genre** → medium link (`1.2`): each track is linked to the
  **3 most similar** tracks of its primary genre (2 if the genre has ≤ 10 tracks);
- **secondary genre** → light link (`0.6`): each track is linked to the
  **2 most similar** tracks whose primary genre is its secondary genre.

*Similar* means the closest in the 5 mood parameters (energy, valence,
danceability, acousticness, instrumentalness): Euclidean distance, ties broken
by track id, so the graph is identical on every rebuild. Nothing is random.

Appearing in the **same playlist does not create a link**: the playlists a track
appears in stay a node attribute (detail panel, era), not an edge. Since
format 3 the `c` array has no playlist component; a format-2 `graph.json` still
loads, its 4th component is ignored.

`meta.components` names the link kinds in the order of `c`
(`LINK_COMPONENTS` in `scripts/build_graph.py`). New Release Radio reads it to
know what a link is made of, so a change to the kinds of link is inherited by
the radio without touching it; after every deploy the workflow pings the radio
(`atlas-updated`), which re-checks that it can still walk the new graph.

---

## Weekly workflow

When a new New Release Playlist arrives:

**Phase A — prepare the two inputs** (formats in
[`docs/ADDING_PLAYLISTS.md`](docs/ADDING_PLAYLISTS.md)):

1. `support.json` — the raw tracklist (playlist number/id + per-track
   pos/id/title/artists/duration).
2. `char.json` — the expert characterization of the **new** tracks only
   (genres in the 12-taxonomy, subgenres, mood descriptors, `p` = 5 mood
   parameters 0–1, optional bpm). Tracks already in the archive are reused
   automatically — don't re-characterize them.

**Phase B — merge & publish** (automated):

```bash
# 1. Validate + merge into the enriched archive (writes a .bak first)
#    and regenerate public/graph.json:
python3 scripts/add_playlist.py --support support.json --char char.json --build

#    Tip: run with --dry-run first to preview the merge report.
#    If any new track has no characterization, the script STOPS and prints
#    the exact to-do list of ids to characterize.

# 1b. Find the new tracks on YouTube (only the ones not checked yet),
#     then rebuild the graph so they get their "yt" field:
YOUTUBE_API_KEY=... python3 scripts/resolve_sources.py
python3 scripts/build_graph.py --output public/graph.json

# 2. Verify + publish
npm run build
git add data/spotify_archive_enriched.json data/sources.json public/graph.json README.md
git commit -m "data+graph: add playlist #NN" && git push
# → GitHub Actions regenerates the graph, checks docs, rebuilds, republishes
```

### Decision checkpoints

- **Cross-playlist duplicate** (same id in 2+ playlists) → handled automatically:
  1 unique track, N occurrences, annotated in `metadata`.
- **False duplicate** (same title, different id) → the script keeps them
  separate and prints a WARN so you can double-check. If it is the **same
  recording** re-released (same artists *and* same duration), either unify the
  two ids with `scripts/dedupe_tracks.py --pair <first-id> <reissue-id> --build`
  (the track stays in both playlists), or leave the reissue out of the new
  playlist's `support.json` and renumber its positions (as done for Beck
  "In The Night" in #50).
- **YouTube matches to review** → `resolve_sources.py` lists them; confirm one
  with `"<id>": "<videoId>"` (or `null` = not on YouTube) in
  `data/source_overrides.json`, then rebuild the graph.
- **New `genre_primary` outside the 12-taxonomy** → nothing breaks: the map
  gives it a deterministic auto-colour and the script prints a WARN. To adopt
  it for good, add a colour in [`src/theme.js`](src/theme.js) (`GENRE_COLOR`)
  and a label/synonyms in [`src/playlist.js`](src/playlist.js) (`GENRE_LABEL`).

### Genre taxonomy

```
soulful-house · broken-beat · uk-jazz · jazz · neo-soul · soul-funk
hip-hop · electronic · downtempo · world · alt · classical
```

The taxonomy is defined by the archive itself (the set of `genre_primary`
values) plus the colour/label maps in the front-end. The historical
artist→genres map that generated it lives in `legacy/scripts/genre_map.py`.

---

## Deploy to GitHub Pages

Deploy is automatic: on every push to `main`, the workflow in
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):

1. checks out the repo;
2. installs Python, runs `check_archive.py` (archive consistency) and the
   pipeline tests (`python -m unittest discover -s tests`);
3. regenerates `public/graph.json` with `build_graph.py` (no `--input` → picks
   the enriched archive), then runs `check_docs.py` (fails the build if this
   README drifted from the data);
4. installs Node, runs `npm ci`, the front-end tests (`npm test`) and
   `npm run build`;
5. publishes `dist/` to Pages.

Any failing step stops the deploy, so the live site keeps the previous version.

### Note on `base` (critical)

GitHub Pages serves project sites from `/<repo-name>/`. In
[`vite.config.js`](vite.config.js) the `base` field **must** equal the exact
repository name:

```js
base: '/new-release-atlas/',
```

If the repo is renamed, update `base` accordingly — otherwise the assets won't be
found in production and the page stays blank. The component reads `graph.json` via
`import.meta.env.BASE_URL`, and the PWA manifest/scope and Spotify redirect URI all
derive from `base`.

---

## Project structure

```
new-release-atlas/
├── .github/workflows/deploy.yml         # automatic deploy to GitHub Pages
├── data/
│   ├── spotify_archive_enriched.json    # THE live source (AI-enriched, #1–#50 + extra)
│   ├── sources.json                     # GENERATED by resolve_sources.py (YouTube matches)
│   ├── source_overrides.json            # manual match fixes (always win)
│   └── artist_aliases.json              # artist-name aliases -> canonical name
├── public/
│   └── graph.json                       # GENERATED by build_graph.py
├── scripts/
│   ├── add_playlist.py                  # automated merge of new playlists (Phase B)
│   ├── dedupe_tracks.py                 # unifies two ids of the same recording
│   ├── build_graph.py                   # builds graph.json
│   ├── resolve_sources.py               # finds the tracks on YouTube (offline)
│   ├── check_archive.py                 # CI guard: archive consistency
│   ├── check_artist_aliases.py          # report: likely artist-name aliases
│   └── check_docs.py                    # CI guard: README ↔ graph.json
├── tests/                               # pipeline (unittest) + front-end (node --test) suites
├── docs/
│   ├── images/atlas-map.jpg             # the screenshot at the top of this README
│   ├── ADDING_PLAYLISTS.md              # step-by-step: adding playlists to the map
│   ├── GRAPH_OPTIMIZATION_BACKLOG.md    # map & interaction optimizations: done / open
│   ├── LISTENING_STRATEGIES.md          # how everyone can listen (beyond YouTube)
│   └── PLATFORM_INDEPENDENCE_PLAN.md    # plan: decoupling Atlas from Spotify
├── legacy/                              # frozen: classic pipeline + historical artifacts
│   ├── README.md                        # what's here and why
│   ├── scripts/                         # enrich_genres.py · enrich_audio.py · genre_map.py
│   ├── data/                            # RAW/genres/features archives (#12–#32) + overrides
│   └── docs/                            # prompt.md · CLAUDE_CODE_BRIEFING.md (bootstrap records)
├── src/
│   ├── MusicNetwork.jsx                 # orchestrator: state, D3 simulation, wiring
│   ├── graph/
│   │   ├── hydrate.js                   # format-2 graph.json hydration
│   │   ├── canvasMap.js                 # canvas painter + hit-testing for the map
│   │   └── layout.js                    # force helpers (anchors, cluster force, jitter, fit, artist thinning)
│   ├── components/
│   │   ├── Header.jsx                   # title, subtitle, search / reset toolbar
│   │   ├── Legend.jsx                   # genre legend / filter
│   │   ├── DetailPanel.jsx              # track card (mood, actions, embed)
│   │   ├── PlaylistHub.jsx              # prompt bar + active playlist card + history
│   │   ├── FanPicker.jsx                # touch fan: nearby tracks to pick from in dense clusters
│   │   └── Overlays.jsx                 # map hints, credits, hover tooltip
│   ├── theme.js                         # palette: genre colours + ink/paper/accent
│   ├── playlist.js                      # rule engine: prompt → playlist
│   ├── WeightControls.jsx               # route-weight / variety / mood sliders
│   ├── PlayerBar.jsx                    # mini-player (YouTube · Spotify Connect · embed)
│   ├── YouTubePlayer.jsx                # YouTube IFrame engine of the mini-player
│   ├── playerChrome.jsx                 # shared player shell, transport, source switch
│   ├── playbackRoute.js                 # route queue: next/prev, shuffle, repeat, skips
│   ├── spotifyConnect.js                # OAuth PKCE + Spotify Web API (client-side)
│   ├── connectTransport.js              # serialized, deadline-bound Web API calls
│   ├── routePlaylist.js                 # the private "Atlas · now playing" playlist
│   ├── text.js                          # Unicode-safe text helpers (Zalgo titles)
│   ├── export.js                        # export links/CSV → Spotlistr/Spotify
│   ├── App.jsx
│   └── main.jsx
├── index.html
├── package.json
├── vite.config.js
└── README.md
```

> **Historical note:** the project's bootstrap artifacts (`prompt.md`, the
> original scaffolding prompt, and `CLAUDE_CODE_BRIEFING.md`) are archived in
> [`legacy/docs/`](legacy/README.md) together with the frozen classic pipeline.
> This README describes the current flow and remains the source of truth.

# RBFD Map Test

**Live site:** https://rbuckley.github.io/rbfd_map_test/

Interactive street-map quiz for learning fire department districts. Tap streets
to explore, then test yourself in **Quiz** (multiple choice) or **Test** (type
the name) mode. Scores, missed-street history, and exclusions persist locally.

## Project structure

```
index.html              App shell (header, map container, controls)
css/styles.css          Styles
js/
  app.js                Bootstrap: load district, inject SVG, wire everything
  districts.js          Registry of available districts + loader
  map.js                Pan/zoom (mouse + touch), encapsulated viewBox
  quiz.js               Explore/Quiz/Test logic, scoring, exclusions
  storage.js            localStorage persistence (graceful in-memory fallback)
  showdown/             Street Showdown: game.js (rules), app.js (UI),
                        store.js (persistence), streetMaps.js (answer maps),
                        live.js (Firebase room), buzz.js (player buzzer),
                        firebase-config.js (live games on/off)
  vendor/qrcode.js      qrcode-generator (MIT), join QR on the TV
showdown.html           Street Showdown game page (local, ?host=, ?display=)
buzz.html               Player buzzer page
firebase/               Realtime Database rules + emulator config
data/
  showdown/             default-board.json (shipped questions)
  d1/                   District 1 (map.svg + streets.json)
  d2/                   District 2
    map.svg             Vector map (streets + park/school/water shading)
    streets.json        Street names, default exclusions, confusion groups
manifest.webmanifest    PWA manifest (installable)
sw.js                   Service worker (offline caching)
icon.svg                App icon
```

The quiz engine is **map-agnostic** — all map-specific data lives in
`data/<id>/`. See "Adding a district" below.

## Street Showdown (team quiz game)

`showdown.html` (🏆 Showdown in the map app's header) is a category × level
quiz board for a cast/TV screen. Phase 1: teams shout answers, the host marks
each team right/wrong.

- **Play:** click a tile → clue full screen. `Space` reveals the answer and a
  map with the answer streets highlighted. `1`–`9` marks that team right,
  `Shift`+number wrong (press again to undo). `Esc`/`Backspace` returns to the
  board. Click a team's score to adjust it; click a spent tile to re-open it
  (its points are reversed). `F` toggles full screen. Level 1–5 = 100–500,
  doubled in round 2. Daily doubles ask for a team + wager first.
- **From an iPhone to an Apple TV:** open `showdown.html` in Safari →
  Share → Add to Home Screen, launch it from there (full screen), turn the
  phone sideways, then Control Center → Screen Mirroring → your Apple TV.
  Run the game by tapping the phone. The TV mirrors the phone, so the room
  sees the controls too; answers stay hidden until you tap Reveal.
- **Edit questions:** edits save on that device. Each clue has a question,
  answer, optional streets to highlight (checked against the maps, including
  your street-name edits) and an editor note that never shows during play.
  To ship edits to everyone: **⤓ Export**, commit the file as
  `data/showdown/default-board.json`, and bump `CACHE_VERSION` in `sw.js`.
- **Shipped questions** were derived from the map data (OpenStreetMap
  geometry: which streets touch, cross, or dead-end). Answers are only as
  right as that data — review them before game night.
- **Live game (phones buzz in):** tap 📡 Go live → Start live game. The phone
  becomes a private host remote (it alone sees answers). Open the **display
  link** on an iPad or Mac and AirPlay-mirror *that* to the Apple TV; it shows
  the board, a room code and a join QR code — no controls, no answers until
  you reveal. Players scan the QR (`buzz.html`), enter a name, pick a team and
  buzz. Buzzes are ordered by Firebase server time; only the team that buzzed
  first can be marked ✓/✗, once (no undo; fix mistakes by clicking a score).
  A right answer ends buzzing on that clue. A wrong answer locks the buzzers; tap **Open
  buzzers** (`B`) to let the teams still in buzz again. Reloading the host
  phone reconnects to the room; End live game deletes it.

- **Question bank (📚 Bank):** a private pool of tagged questions (topic,
  level 1–5, source) that boards are dealt from. Import a bank file (JSON),
  pick 6 or 12 topics (or 🎲), and **Deal board**; questions already played
  are skipped until you tick “reuse played” or **Forget played**. The host
  sees each clue's source under the private answer; the bank editor shows
  the supporting quote. The bank lives only in that browser's storage — it is
  never part of this public repo or site (`*question-bank*.json` is
  git-ignored). Bank file shape: `{ "questions": [{ "id", "topic", "level",
  "question", "answer", "accept?", "source?", "evidence?", "streets?" }] }`.

### Live game setup (one time)

1. [console.firebase.google.com](https://console.firebase.google.com) → Add
   project (Analytics off is fine).
2. Build → Authentication → Get started → Sign-in method → enable
   **Anonymous**.
3. Build → Realtime Database → Create database (any region, locked mode) →
   Rules tab → paste `firebase/database.rules.json` → Publish.
4. Project settings → Your apps → Web (`</>`) → register → copy the
   `firebaseConfig` object into `js/showdown/firebase-config.js`, bump
   `CACHE_VERSION` in `sw.js`, deploy. The config isn't secret; the rules
   are what protect the room (only the host writes game state, players write
   only their own record and server-timestamped buzzes).

Until the config is set, 📡 Go live shows these steps and the rest of the game
works offline.

## Running locally

The app loads `map.svg` and `streets.json` via `fetch` and uses ES modules, so
it must be served over HTTP (not opened as a `file://` URL):

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Deploying (GitHub Pages)

This is a static site — no build step. Enable GitHub Pages for the repo
(Settings → Pages → Deploy from branch), pointing at the branch root. The PWA
manifest + service worker make it installable and usable offline on phones.

## Adding a district

1. Create `data/<id>/map.svg`. Each street is a `<g class="street"
   data-name="...">` containing a wide invisible `.hit` path (for easy tapping)
   and a visible `.vis` path.
2. Create `data/<id>/streets.json` with `streets`, `excluded`, and
   `confusionGroups` (used to pick plausible multiple-choice distractors).
3. Add an entry to `DISTRICTS` in `js/districts.js`.

No engine changes are required.

## Legacy

`D1_Interactive_rotated.html` is the original single-file prototype this app was
refactored from, kept for reference.

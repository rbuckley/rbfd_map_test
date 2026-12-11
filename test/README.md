# Tests

Node + jsdom tests for the quiz app. No browser or build step.

```sh
npm install   # one-time: pulls jsdom (dev only)
npm test      # runs every test/*.test.mjs
npm test rename   # runs only files whose name matches "rename"
```

Each `*.test.mjs` runs in its own process (see `run.mjs`) so the app's one-time
bootstrap (`js/app.js` → `main()`) starts fresh per file and module state never
leaks between tests.

- `harness.mjs` — shared setup. `jsdomEnv()` for pure-logic tests;
  `bootApp({districts, selected, renames, rotations, progress, page, entry})` boots the real
  app against `index.html` (or `page`/`entry`, e.g. the Showdown page) with `fetch` stubbed to read repo files and a seeded
  `localStorage`, returning `$`/`$$`/`ls` helpers. Plus `ok()`/`done()`
  assertions and interaction helpers (`click`, `change`, `tapAt`, …).

## Coverage

| File | What it covers |
|------|----------------|
| `renames.test.mjs` | override transforms, block merge, svg group merge, bake, merge↔unmerge round-trip |
| `storage.test.mjs` | progress, user districts, renames/rotations stores, backup bundle (wrapped + legacy) |
| `map.test.mjs` | initial rotation, `rotate()`, letterbox-correct `clientToContent` |
| `build.test.mjs` | `addressesToBlockIndex`, `buildDistrictRecord`, `exportDistrictFiles` split |
| `quiz-modes.test.mjs` | Explore / Test (random+click, dropdown+type) / Reveal |
| `rename.test.mjs` | inline + bulk rename, merge-on-clash, decline, progress isolation |
| `merge-unmerge.test.mjs` | list checkbox-merge, unmerge, split-off, map two-tap merge/unmerge |
| `rotation.test.mjs` | config vs override precedence, auto-persist, clear at 0° |
| `exam.test.mjs` | certification exam: gating, lockdown, no-feedback, scoring, pass boundary, end-early, isolation |
| `blocks.test.mjs` | Blocks Locate (hit/miss) + Identify (same-street choices) |
| `export-import.test.mjs` | Export-all backs up built-in edits; empty-state message |
| `showdown-engine.test.mjs` | Showdown reducer (open/judge/close/reopen/cancel, daily double, rounds, teams, buzzers), live payloads leak no answers, shipped board's streets exist on the maps |
| `showdown-bank.test.mjs` | Question bank: normalise/merge, topic stats, dealing (level fallback, played skipped, daily doubles, no sources in the live board), bank dialog import/deal/edit |
| `showdown-ui.test.mjs` | Showdown page: board, keyboard scoring, answer maps, daily double, editor save/preview/reset |
| `smoke.test.mjs` | boots the real shipped D1 (`data/d1/*`), rotation persists, no errors |

## Live-game end-to-end test

`test/e2e/live.e2e.mjs` runs a host phone, a TV display and two player phones
(Playwright) against the Firebase emulators with the real SDK and the real
`firebase/database.rules.json`: room creation, QR join, buzz order, pass on
wrong answer, no answers in the room before reveal, security-rule denials,
host reload, end game. Needs Java. Not part of `npm test`:

```sh
npm i --no-save firebase@10.14.1
npm run e2e:live
```

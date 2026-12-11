// Live games: a Firebase Realtime Database room that links the host's phone,
// the TV display and the players' buzzers.
//
// rooms/{CODE}/
//   hostUid    – the anonymous user that created the room (only it may write below)
//   board      – publicBoard(): categories + clue ids, no questions/answers
//   state      – { game, clue } – the host's game state + the open clue's text
//   players/{uid} – { name, teamId }        (each player writes their own)
//   buzzes/{id}   – { uid, teamId, player, clueId, at: server time }
//
// The host is the only writer of game state: buzzes are fed into its reducer
// and the result is published. The Firebase SDK is loaded on demand from
// Google's CDN, so the offline (single-screen) game never touches it.
import { firebaseConfig } from './firebase-config.js';
import { normalizeBoard } from './game.js';

// Bump when the room's data or its rules of play change, so phones and TVs
// still running older code reload instead of misreading the room.
export const LIVE_PROTOCOL = 2;

const SDK = 'https://www.gstatic.com/firebasejs/10.14.1';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no I/O: easy to read off a TV

// `?emu` in the page URL points everything at local Firebase emulators
// (used by the end-to-end test; harmless elsewhere — it only talks to localhost).
function resolveConfig() {
  if (new URLSearchParams(location.search).has('emu')) {
    return { emulator: true, apiKey: 'demo-key', projectId: 'demo-showdown', databaseURL: 'http://127.0.0.1:9000?ns=demo-showdown-default-rtdb' };
  }
  return firebaseConfig;
}

export const liveAvailable = () => !!resolveConfig();

export function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
}

// Firebase drops empty objects/arrays and nulls; put the defaults back.
export function hydrateGame(g) {
  if (!g) return null;
  g.teams = Array.isArray(g.teams) ? g.teams : Object.values(g.teams || {});
  g.used = g.used || {};
  g.log = Array.isArray(g.log) ? g.log : Object.values(g.log || {});
  if (g.current) {
    g.current.results = g.current.results || {};
    g.current.buzzes = Array.isArray(g.current.buzzes) ? g.current.buzzes : Object.values(g.current.buzzes || {});
    if (g.current.wager === undefined) g.current.wager = null;
    if (g.current.wagerTeam === undefined) g.current.wagerTeam = null;
    g.current.revealed = !!g.current.revealed;
    g.current.buzzers = !!g.current.buzzers;
    g.current.locked = !!g.current.locked;
  }
  return g;
}

let connecting = null;
export function connectLive() {
  if (!connecting) connecting = doConnect().catch(err => { connecting = null; throw err; });
  return connecting;
}

async function doConnect() {
  const config = resolveConfig();
  if (!config) throw new Error('Live games are not set up yet (no Firebase config).');
  const [{ initializeApp }, A, D] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-database.js`),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const db = D.getDatabase(app);
  if (config.emulator) {
    A.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    D.connectDatabaseEmulator(db, '127.0.0.1', 9000);
  }
  // Anonymous sign-in: no accounts, but a stable per-device id (persisted by
  // the SDK) that the rules use to tell the host apart from players.
  const user = auth.currentUser || await new Promise((resolve, reject) => {
    const stop = A.onAuthStateChanged(auth, u => { if (u) { stop(); resolve(u); } });
    A.signInAnonymously(auth).catch(err => { stop(); reject(err); });
  });
  const uid = user.uid;
  const r = path => D.ref(db, path);
  const room = code => `rooms/${code}`;

  return {
    uid,

    async createRoom({ board, game, clue }) {
      for (let tries = 0; tries < 20; tries++) {
        const code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
        if ((await D.get(r(`${room(code)}/hostUid`))).exists()) continue;
        try {
          await D.set(r(room(code)), { hostUid: uid, createdAt: D.serverTimestamp(), board, state: { game, clue: clue || null, v: LIVE_PROTOCOL } });
          return code;
        } catch { /* taken in the meantime: try another code */ }
      }
      throw new Error('Could not find a free room code — try again.');
    },

    async roomInfo(code) {
      const snap = await D.get(r(`${room(code)}/hostUid`));
      return snap.exists() ? { hostUid: snap.val(), isHost: snap.val() === uid } : null;
    },

    publishBoard: (code, board) => D.set(r(`${room(code)}/board`), board),
    publishState: (code, game, clue) => D.set(r(`${room(code)}/state`), { game, clue: clue || null, v: LIVE_PROTOCOL }),
    clearBuzzes: code => D.remove(r(`${room(code)}/buzzes`)),
    endRoom: code => D.remove(r(room(code))),

    watchBoard(code, cb) {
      return D.onValue(r(`${room(code)}/board`), s => cb(s.exists() ? normalizeBoard(s.val()) : null));
    },
    watchState(code, cb) {
      return D.onValue(r(`${room(code)}/state`), s => {
        const v = s.val();
        cb(v ? { game: hydrateGame(v.game), clue: v.clue || null, v: Number(v.v) || 1 } : null);
      });
    },
    watchRoomGone(code, cb) {
      return D.onValue(r(`${room(code)}/hostUid`), s => { if (!s.exists()) cb(); });
    },
    watchPlayers(code, cb) {
      return D.onValue(r(`${room(code)}/players`), s => cb(s.val() || {}));
    },
    watchBuzzes(code, cb) {
      return D.onChildAdded(r(`${room(code)}/buzzes`), s => cb(s.val()));
    },

    setPlayer: (code, player) => D.set(r(`${room(code)}/players/${uid}`), { name: player.name, teamId: player.teamId || '' }),
    buzz: (code, { teamId, player, clueId }) =>
      D.push(r(`${room(code)}/buzzes`), { uid, teamId, player, clueId, at: D.serverTimestamp() }),

    // Raw access for tests of the security rules.
    _write: (path, value) => D.set(r(path), value),
  };
}

// Called by the display and the buzzer with each state from the room. Returns
// a message to show if versions differ (or null). A newer host means this page
// is stale: reload once to pick up the new code.
export function checkProtocol(v) {
  if (v === LIVE_PROTOCOL) return null;
  if (v > LIVE_PROTOCOL) {
    const key = `rbfd-map-test:showdown:reloaded-for-v${v}`;
    let tried = false;
    try { tried = sessionStorage.getItem(key); sessionStorage.setItem(key, '1'); } catch { /* ignore */ }
    if (!tried) { location.reload(); return 'Updating…'; }
    return 'This page is out of date — close it and open the link again.';
  }
  return 'The host is running an older version — the host should reload their page.';
}

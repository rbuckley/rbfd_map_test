// Street Showdown game engine — pure, serializable state + a reducer.
//
// Every state change goes through reduce(state, action). Nothing here touches
// the DOM or storage, so the same engine can be driven by the host's clicks
// today (phase 1: answers shouted out, host awards points) and by phone
// buzzers later (phase 2: a transport feeds `buzz` actions into the same
// reducer and broadcasts the resulting state).

export const MAX_LEVEL = 5;
export const POINTS_PER_LEVEL = 100;

// Point value of a clue: level × 100, doubled in round 2, tripled in round 3…
export function clueValue(level, roundIndex = 0) {
  return level * POINTS_PER_LEVEL * (roundIndex + 1);
}

let idSeq = 0;
export function newId(prefix = 'id') {
  idSeq++;
  return `${prefix}${Date.now().toString(36)}${idSeq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// --- Board shape -----------------------------------------------------------
// { version, title, rounds: [{ title, categories: [{ name, clues: [clue × 5] }] }] }
// clue: { id, level 1–5, question, answer, streets: [name], district?: 'd1'|'d2',
//         dailyDouble?: bool, note?: string }

export function blankClue(level) {
  return { id: newId('c'), level, question: '', answer: '', streets: [] };
}
export function blankCategory(name = 'New category') {
  return { name, clues: Array.from({ length: MAX_LEVEL }, (_, i) => blankClue(i + 1)) };
}
export function blankRound(title = 'New round') {
  return { title, categories: [blankCategory()] };
}

// Coerce anything board-like (an import, an old save) into a valid board:
// every category gets exactly one clue per level 1–5 and every clue an id.
export function normalizeBoard(raw) {
  if (!raw || !Array.isArray(raw.rounds)) throw new Error('Not a Street Showdown board (missing "rounds").');
  const seen = new Set();
  const rounds = raw.rounds.map((r, ri) => ({
    title: String(r && r.title || `Round ${ri + 1}`),
    categories: (r && Array.isArray(r.categories) ? r.categories : []).map(c => {
      const byLevel = {};
      for (const cl of (Array.isArray(c && c.clues) ? c.clues : [])) {
        const lv = Math.round(Number(cl && cl.level));
        if (lv >= 1 && lv <= MAX_LEVEL && !byLevel[lv]) byLevel[lv] = cl;
      }
      return {
        name: String(c && c.name || 'Untitled'),
        clues: Array.from({ length: MAX_LEVEL }, (_, i) => {
          const src = byLevel[i + 1] || {};
          let id = typeof src.id === 'string' && src.id ? src.id : newId('c');
          if (seen.has(id)) id = newId('c');
          seen.add(id);
          const clue = {
            id, level: i + 1,
            question: String(src.question || ''),
            answer: String(src.answer || ''),
            streets: Array.isArray(src.streets) ? src.streets.map(String).filter(Boolean) : [],
          };
          if (src.district === 'd1' || src.district === 'd2' || (typeof src.district === 'string' && src.district)) clue.district = src.district;
          if (src.dailyDouble) clue.dailyDouble = true;
          if (src.note) clue.note = String(src.note);
          if (src.source) clue.source = String(src.source);
          return clue;
        }),
      };
    }),
  }));
  if (!rounds.length) rounds.push(blankRound('Round 1'));
  const out = { version: 1, title: String(raw.title || 'Street Showdown'), rounds };
  if (raw.fromBank) out.fromBank = true;     // dealt from the question bank: closed clues count as played
  return out;
}

export function findClue(board, clueId) {
  for (let ri = 0; ri < board.rounds.length; ri++) {
    const cats = board.rounds[ri].categories;
    for (let ci = 0; ci < cats.length; ci++) {
      const clue = cats[ci].clues.find(c => c.id === clueId);
      if (clue) return { clue, roundIndex: ri, categoryIndex: ci, category: cats[ci] };
    }
  }
  return null;
}

// A clue is playable once it has a question; blank tiles show as empty.
export const isPlayable = clue => !!(clue && clue.question.trim());

// --- Game state ------------------------------------------------------------
// { round, teams: [{id,name,score}], used: {clueId: true},
//   current: null | { clueId, revealed, wager|null, results: {teamId: +1|-1} },
//   log: [{ clueId, teamId, delta }] }

export function newGame(teamNames = ['Team 1', 'Team 2', 'Team 3']) {
  return {
    round: 0,
    teams: teamNames.map(name => ({ id: newId('t'), name, score: 0 })),
    used: {},
    current: null,
    log: [],
  };
}

// Value at stake for the open clue: the wager on a daily double, else face value.
export function stakeFor(state, board) {
  if (!state.current) return 0;
  const hit = findClue(board, state.current.clueId);
  if (!hit) return 0;
  if (hit.clue.dailyDouble && state.current.wager != null) return state.current.wager;
  return clueValue(hit.clue.level, hit.roundIndex);
}

// Largest legal daily-double wager: the team's score or the round's top
// face value, whichever is higher (so a team at 0 can still bet something).
export function maxWager(state, board, teamId) {
  const team = state.teams.find(t => t.id === teamId);
  const top = clueValue(MAX_LEVEL, state.round);
  return Math.max(team ? team.score : 0, top);
}

export function roundComplete(state, board) {
  const r = board.rounds[state.round];
  if (!r) return true;
  return r.categories.every(c => c.clues.every(cl => !isPlayable(cl) || state.used[cl.id]));
}

const clone = s => JSON.parse(JSON.stringify(s));

export function reduce(state, action, board) {
  const s = clone(state);
  switch (action.type) {
    case 'open': {
      const hit = findClue(board, action.clueId);
      if (s.current || !hit || !isPlayable(hit.clue) || s.used[action.clueId]) return state;
      s.current = { clueId: action.clueId, revealed: false, wager: null, wagerTeam: null, results: {}, buzzes: [] };
      // Live games: only the team that buzzed first may be judged, and a wrong
      // answer locks the buzzers until the host opens them again.
      if (action.buzzers && !hit.clue.dailyDouble) { s.current.buzzers = true; s.current.locked = false; }
      return s;
    }
    case 'wager': {                       // daily double: who is playing it, for how much
      if (!s.current) return state;
      const max = maxWager(s, board, action.teamId);
      s.current.wagerTeam = action.teamId;
      s.current.wager = Math.max(0, Math.min(max, Math.round(Number(action.amount) || 0)));
      return s;
    }
    case 'reveal':
      if (!s.current) return state;
      s.current.revealed = !s.current.revealed;
      return s;
    case 'judge': {                       // team got it right (+1) or wrong (-1); same mark again undoes it
      if (!s.current) return state;
      const team = s.teams.find(t => t.id === action.teamId);
      if (!team) return state;
      const stake = stakeFor(s, board);
      const prev = s.current.results[action.teamId] || 0;
      // Buzzer clues: only the team that's up, once — no undo, no other team.
      if (s.current.buzzers && !isUp(s.current, action.teamId)) return state;
      const next = prev === action.result ? 0 : action.result;
      team.score += (next - prev) * stake;
      if (next) s.current.results[action.teamId] = next; else delete s.current.results[action.teamId];
      if (s.current.buzzers && next === -1 && !prev) { s.current.buzzes = []; s.current.locked = true; }
      return s;
    }
    case 'close': {                       // back to the board; the tile is spent
      if (!s.current) return state;
      const { clueId, results } = s.current;
      const stake = stakeFor(s, board);
      for (const [teamId, r] of Object.entries(results)) s.log.push({ clueId, teamId, delta: r * stake });
      s.used[clueId] = true;
      s.current = null;
      return s;
    }
    case 'cancel':                        // opened by mistake: back out, nothing scored
      if (!s.current) return state;
      for (const [teamId, r] of Object.entries(s.current.results)) {
        const team = s.teams.find(t => t.id === teamId);
        if (team) team.score -= r * stakeFor(state, board);
      }
      s.current = null;
      return s;
    case 'reopen': {                      // undo a closed clue: reverse its points, free the tile
      if (s.current || !s.used[action.clueId]) return state;
      for (const e of s.log.filter(e => e.clueId === action.clueId)) {
        const team = s.teams.find(t => t.id === e.teamId);
        if (team) team.score -= e.delta;
      }
      s.log = s.log.filter(e => e.clueId !== action.clueId);
      delete s.used[action.clueId];
      return s;
    }
    case 'adjust': {                      // host correction
      const team = s.teams.find(t => t.id === action.teamId);
      if (!team) return state;
      team.score += Math.round(Number(action.delta) || 0);
      return s;
    }
    case 'round':
      if (s.current || action.round < 0 || action.round >= board.rounds.length) return state;
      s.round = action.round;
      return s;
    case 'renameTeam': {
      const team = s.teams.find(t => t.id === action.teamId);
      if (!team) return state;
      team.name = String(action.name || '').trim() || team.name;
      return s;
    }
    case 'addTeam':
      s.teams.push({ id: newId('t'), name: action.name || `Team ${s.teams.length + 1}`, score: 0 });
      return s;
    case 'removeTeam':
      if (s.teams.length <= 1) return state;
      s.teams = s.teams.filter(t => t.id !== action.teamId);
      if (s.current) delete s.current.results[action.teamId];
      return s;
    case 'buzz': {                        // a player's phone buzzed in (phase 2)
      // Buzzes arrive with a server timestamp (`at`) and are kept in that
      // order, so arrival jitter can't reorder them. One buzz per team per
      // clue; no buzzing once the answer is up, on a daily double, or for a
      // team the host has already marked.
      const cur = s.current;
      if (!cur || action.clueId !== cur.clueId || cur.revealed || cur.locked || solved(cur)) return state;
      const hit = findClue(board, cur.clueId);
      if (!hit || hit.clue.dailyDouble) return state;
      if (!s.teams.some(t => t.id === action.teamId)) return state;
      cur.buzzes = cur.buzzes || [];
      if (cur.results[action.teamId] || cur.buzzes.some(b => b.teamId === action.teamId)) return state;
      cur.buzzes.push({ teamId: action.teamId, player: String(action.player || '').slice(0, 40), at: Number(action.at) || 0 });
      cur.buzzes.sort((a, b) => a.at - b.at);
      return s;
    }
    case 'openBuzzers':                   // host re-opens buzzing for every team still in
    case 'clearBuzzes':
      if (!s.current || solved(s.current)) return state;
      s.current.buzzes = [];
      s.current.locked = false;
      return s;
    default:
      return state;
  }
}

// --- Buzzers ---------------------------------------------------------------------

// Who should answer now: the earliest buzz from a team the host hasn't marked yet.
export function buzzLeader(state) {
  const cur = state && state.current;
  if (!cur || !cur.buzzes || cur.locked || solved(cur)) return null;
  return cur.buzzes.find(b => !cur.results[b.teamId]) || null;
}
// A buzzer clue is over once a team gets it right.
export const solved = cur => !!(cur && cur.buzzers && Object.values(cur.results || {}).includes(1));
const isUp = (cur, teamId) => { const l = buzzLeader({ current: cur }); return !!l && l.teamId === teamId; };

// Teams that may still buzz on the open clue (not yet marked).
export function teamsStillIn(state) {
  const cur = state && state.current;
  return cur ? state.teams.filter(t => !cur.results[t.id]) : [];
}

// --- Live (multi-device) payloads ---------------------------------------------------
// What gets published to the room. Players can read everything in the room,
// so the board goes out stripped of questions, answers, streets, notes and
// daily-double positions; the open clue's question goes out when it's opened
// and its answer only once the host reveals it.

export function publicBoard(board) {
  return {
    version: 1,
    title: board.title,
    rounds: board.rounds.map(r => ({
      title: r.title,
      categories: r.categories.map(c => ({
        name: c.name,
        clues: c.clues.map(cl => ({ id: cl.id, level: cl.level, question: isPlayable(cl) ? '?' : '', answer: '', streets: [] })),
      })),
    })),
  };
}

export function liveClue(state, board) {
  if (!state.current) return null;
  const hit = findClue(board, state.current.clueId);
  if (!hit) return null;
  const { clue } = hit;
  const out = { id: clue.id, question: clue.question, dailyDouble: !!clue.dailyDouble };
  if (state.current.revealed) {
    out.answer = clue.answer;
    out.streets = clue.streets || [];
    if (clue.district) out.district = clue.district;
  }
  return out;
}

// Rebuild a renderable board on a display/player from the public board plus
// whatever the host has published about the open clue.
export function mergeLiveBoard(pub, clue) {
  const b = JSON.parse(JSON.stringify(pub));
  if (!clue) return b;
  const hit = findClue(b, clue.id);
  if (hit) {
    hit.clue.question = clue.question;
    if (clue.dailyDouble) hit.clue.dailyDouble = true;
    if (clue.answer != null) hit.clue.answer = clue.answer;
    if (clue.streets) hit.clue.streets = clue.streets;
    if (clue.district) hit.clue.district = clue.district;
  }
  return b;
}

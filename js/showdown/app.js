// Street Showdown UI: board, clue screen, scoring and the question editor.
// Game rules live in game.js; this file renders state and dispatches actions.
import {
  reduce, newGame, clueValue, findClue, isPlayable, stakeFor, maxWager, roundComplete,
  normalizeBoard, blankCategory, blankRound, MAX_LEVEL,
  buzzLeader, teamsStillIn, solved, publicBoard, liveClue, mergeLiveBoard,
} from './game.js';
import { connectLive, liveAvailable, normalizeCode, checkProtocol } from './live.js';
import { loadBoard, saveBoard, clearBoard, fetchDefaultBoard, loadGame, saveGame } from './store.js';
import { initBankUi } from './bankUi.js';
import { markPlayed } from './bank.js';
import { loadStreetIndex, allStreetNames, renderAnswerMaps, unknownStreets } from './streetMaps.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let board = null;
let boardEdited = false;
let game = null;
let index = { districts: [], byStreet: new Map() };
let view = 'play';            // 'play' | 'edit'
let editRound = 0;
let editClueId = null;
let preview = null;           // a clue shown from the editor (not scored)

// Roles: 'local' — one screen, nothing online (mirror it to the TV).
//        'host'  — ?host=CODE: runs the game and publishes it to the room.
//        'display' — ?display=CODE: read-only TV screen that follows the room.
const params = new URLSearchParams(location.search);
const role = params.has('display') ? 'display' : params.has('host') ? 'host' : 'local';
const roomCode = normalizeCode(params.get('display') || params.get('host'));
let live = null;              // Firebase backend once connected
let players = {};             // uid → { name, teamId }
let publicBoardCache = null;  // display: board as published by the host
let publishedBoard = '';      // host: last board sent (skip identical re-sends)
document.body.classList.add(`sd-role-${role}`);

// Links that keep the test-only ?emu flag.
function pageUrl(page, query) {
  const u = new URL(page, location.href);
  u.search = query || '';
  if (params.has('emu')) u.searchParams.set('emu', '');
  return u.toString().replace(/emu=(&|$)/, 'emu$1');
}

// --- state plumbing ---------------------------------------------------------
function dispatch(action) {
  if (role === 'display') return;
  const next = reduce(game, action, board);
  if (next === game) return;
  setGame(next);
}

// Every change of game state goes through here (host + local).
function setGame(next) {
  const closed = game && game.current && !next.current;
  // Bank boards: a clue that was played to the end (not put back) is spent.
  if (closed && board.fromBank && next.used && next.used[game.current.clueId]) markPlayed(game.current.clueId);
  // The room's buzz list mirrors the game's: empty it when the clue closes or
  // the host's list is emptied (wrong answer / buzzers reopened), so a host
  // reload never replays stale buzzes. Cleared before the new state goes out.
  const emptied = !closed && next.current && game && game.current && game.current.clueId === next.current.clueId
    && (game.current.buzzes || []).length && !(next.current.buzzes || []).length;
  game = next;
  saveGame(game);
  if (role === 'host' && live) {
    if (closed || emptied) live.clearBuzzes(roomCode).catch(liveError);
    live.publishState(roomCode, game, liveClue(game, board)).catch(liveError);
  }
  render();
}

function publishBoard() {
  if (role !== 'host' || !live) return;
  const pub = publicBoard(board);
  const sig = JSON.stringify(pub);
  if (sig === publishedBoard) return;
  publishedBoard = sig;
  live.publishBoard(roomCode, pub).catch(liveError);
}

function sanitizeGame(g) {
  if (!g || !Array.isArray(g.teams) || !g.teams.length) return newGame();
  if (!(g.round >= 0 && g.round < board.rounds.length)) g.round = 0;
  if (g.current && !findClue(board, g.current.clueId)) g.current = null;
  g.used = g.used || {}; g.log = g.log || [];
  return g;
}

// --- rendering ----------------------------------------------------------------
function render() {
  document.body.classList.toggle('sd-editing', view === 'edit');
  $('sdTitle').textContent = board.title;
  document.title = board.title;
  $('sdPlay').hidden = view !== 'play';
  $('sdEdit').hidden = view !== 'edit';
  $('sdPlayBtn').hidden = view === 'play';
  $('sdEditBtn').hidden = view === 'edit';
  $('sdNewGameBtn').hidden = view === 'edit';
  renderLiveBits();
  renderRounds();
  if (view === 'play') renderBoard(); else renderEditor();
  renderScores();
  renderClue();
}

function renderRounds() {
  const nav = $('sdRounds');
  const active = view === 'play' ? game.round : editRound;
  nav.innerHTML = board.rounds.map((r, i) =>
    `<button class="sd-round${i === active ? ' active' : ''}" data-round="${i}">${esc(r.title)}</button>`).join('');
  nav.querySelectorAll('button').forEach(b => b.onclick = () => {
    if (role === 'display') return;
    const i = +b.dataset.round;
    if (view === 'play') dispatch({ type: 'round', round: i });
    else { editRound = i; editClueId = null; render(); }
  });
}

function renderBoard() {
  const round = board.rounds[game.round];
  const el = $('sdBoard');
  const n = Math.max(1, round.categories.length);
  el.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
  let html = round.categories.map(c => `<div class="sd-cat">${esc(c.name)}</div>`).join('');
  for (let lv = 1; lv <= MAX_LEVEL; lv++) {
    for (const c of round.categories) {
      const clue = c.clues[lv - 1];
      const used = game.used[clue.id];
      const playable = isPlayable(clue);
      const cls = used ? 'used' : playable ? '' : 'empty';
      html += `<button class="sd-tile ${cls}" data-id="${clue.id}" ${used || !playable ? 'tabindex="-1"' : ''}>${used || !playable ? '' : clueValue(lv, game.round)}</button>`;
    }
  }
  el.innerHTML = html;
  el.querySelectorAll('.sd-tile').forEach(t => {
    t.onclick = () => {
      if (role === 'display') return;
      const id = t.dataset.id;
      if (game.used[id]) {
        if (window.confirm('Re-open this clue? Points awarded for it will be taken back.')) dispatch({ type: 'reopen', clueId: id });
        return;
      }
      dispatch({ type: 'open', clueId: id, buzzers: role === 'host' });
    };
  });
  const done = $('sdRoundDone');
  const complete = round.categories.length && roundComplete(game, board);
  done.hidden = !complete;
  if (complete) {
    const nextRound = game.round + 1 < board.rounds.length;
    done.innerHTML = `<div>${esc(round.title)} complete</div>` +
      (nextRound ? `<button class="sd-btn primary" id="sdNextRound">Go to ${esc(board.rounds[game.round + 1].title)} →</button>` : `<div class="sd-final">${winnerLine()}</div>`);
    if (nextRound) $('sdNextRound').onclick = () => dispatch({ type: 'round', round: game.round + 1 });
  }
}

function winnerLine() {
  const top = Math.max(...game.teams.map(t => t.score));
  const winners = game.teams.filter(t => t.score === top).map(t => esc(t.name));
  return winners.length > 1 ? `Tie: ${winners.join(' & ')}` : `${winners[0]} wins!`;
}

function renderScores() {
  const el = $('sdScores');
  const marks = game.current ? game.current.results : {};
  const leader = buzzLeader(game);
  const count = teamId => Object.values(players).filter(p => p.teamId === teamId).length;
  el.innerHTML = game.teams.map((t, i) => `
    <div class="sd-team${marks[t.id] === 1 ? ' right' : marks[t.id] === -1 ? ' wrong' : ''}${leader && leader.teamId === t.id ? ' buzzed' : ''}" data-id="${t.id}" title="Click to adjust score">
      <div class="sd-team-name"><kbd>${i + 1}</kbd> ${esc(t.name)}${role !== 'local' ? ` <small class="sd-team-players">· ${count(t.id)} 📱</small>` : ''}</div>
      <div class="sd-team-score${t.score < 0 ? ' neg' : ''}">${t.score.toLocaleString()}</div>
    </div>`).join('');
  el.querySelectorAll('.sd-team').forEach(d => d.onclick = () => {
    if (role === 'display') return;
    const team = game.teams.find(t => t.id === d.dataset.id);
    const v = window.prompt(`Adjust ${team.name}'s score by (e.g. 200 or -400):`, '');
    if (v == null || v.trim() === '' || isNaN(Number(v))) return;
    dispatch({ type: 'adjust', teamId: team.id, delta: Number(v) });
  });
}

// --- clue screen --------------------------------------------------------------
function activeClue() {
  if (preview) return { hit: findClue(board, preview.clueId), state: preview, scored: false };
  if (game.current) return { hit: findClue(board, game.current.clueId), state: game.current, scored: true };
  return null;
}

let shownClueKey = null;     // avoid re-rendering the maps on every score click
function renderClue() {
  const a = activeClue();
  const box = $('sdClue');
  if (!a || !a.hit) { box.hidden = true; shownClueKey = null; return; }
  const { hit, state, scored } = a;
  const { clue, roundIndex, category } = hit;
  box.hidden = false;
  box.classList.toggle('preview', !scored);
  $('sdClueCat').textContent = category.name + (scored ? '' : ' — preview');
  const needsWager = scored && clue.dailyDouble && state.wager == null;
  $('sdClueVal').textContent = clue.dailyDouble && state.wager != null
    ? `Daily Double · ${state.wager.toLocaleString()}`
    : clueValue(clue.level, roundIndex).toLocaleString();

  $('sdDD').hidden = !needsWager;
  $('sdClueBody').hidden = needsWager;
  $('sdReveal').hidden = needsWager;
  $('sdJudge').hidden = needsWager || !scored;
  if (needsWager) { renderWager(); return; }

  $('sdClueQ').textContent = clue.question;
  // Host's private copy of the answer (never on the shared screens).
  const hostAns = $('sdHostAnswer');
  hostAns.hidden = !(role === 'host' && scored && !state.revealed);
  if (!hostAns.hidden) {
    hostAns.innerHTML = `Answer (only you see this): ${esc(clue.answer || (clue.streets || []).join(', '))}`
      + (clue.source ? `<small class="sd-host-src">Source: ${esc(clue.source)}</small>` : '');
  }
  renderBuzzes(scored ? state : null);
  $('sdReveal').innerHTML = state.revealed ? 'Hide answer <kbd>Space</kbd>' : 'Reveal answer <kbd>Space</kbd>';
  $('sdClueA').hidden = !state.revealed;
  $('sdClueBody').classList.toggle('revealed', !!state.revealed);
  const key = `${clue.id}:${state.revealed}`;
  if (state.revealed && key !== shownClueKey) {
    $('sdClueAText').textContent = clue.answer || (clue.streets || []).join(', ');
    // Editor notes are for whoever writes the board — only previews show them, never the cast screen.
    $('sdClueNote').hidden = scored || !clue.note;
    $('sdClueNote').textContent = clue.note ? `Editor note: ${clue.note}` : '';
    renderAnswerMaps($('sdClueMaps'), clue, index);
  }
  shownClueKey = key;

  if (scored) {
    const onlyTeam = clue.dailyDouble ? state.wagerTeam : null;
    const leader = buzzLeader(game);
    // Buzzer clues: only the team that's up can be judged.
    const judgeable = t => state.buzzers ? !!leader && leader.teamId === t.id : (!onlyTeam || t.id === onlyTeam);
    const shown = game.teams.filter(judgeable);
    const winner = solved(state) && game.teams.find(t => state.results[t.id] === 1);
    const waiting = !state.buzzers || leader ? ''
      : `<span class="sd-hint">${winner ? `${esc(winner.name)} got it` : state.revealed ? '' : state.locked ? 'Buzzers locked' : 'Waiting for a buzz…'}</span>`;
    $('sdJudge').innerHTML = waiting + shown
      .map(t => {
        const r = state.results[t.id] || 0;
        return `<span class="sd-judge-team"><span>${esc(t.name)}</span>
          <button class="sd-mark right${r === 1 ? ' on' : ''}" data-team="${t.id}" data-r="1" title="Correct">✓</button>
          <button class="sd-mark wrong${r === -1 ? ' on' : ''}" data-team="${t.id}" data-r="-1" title="Wrong">✗</button></span>`;
      }).join('') + `<span class="sd-stake">± ${stakeFor(game, board).toLocaleString()}</span>`;
    $('sdJudge').querySelectorAll('.sd-mark').forEach(b =>
      b.onclick = () => dispatch({ type: 'judge', teamId: b.dataset.team, result: +b.dataset.r }));
  }
}

function renderBuzzes(cur) {
  const el = $('sdBuzzes');
  const list = cur && cur.buzzes ? cur.buzzes : [];
  const team = id => (game.teams.find(t => t.id === id) || {}).name || '?';
  // Teams already marked wrong stay listed (struck out) after the queue is cleared.
  const out = cur && cur.buzzers ? Object.keys(cur.results).filter(id => cur.results[id] === -1 && !list.some(b => b.teamId === id)) : [];
  const locked = !!(cur && cur.buzzers && cur.locked && !cur.revealed && !solved(cur) && teamsStillIn(game).length);
  el.hidden = !list.length && !out.length && !locked;
  if (el.hidden) { el.innerHTML = ''; return; }
  const leader = buzzLeader(game);
  el.innerHTML = out.map(id => `<span class="sd-buzz out">${esc(team(id))}</span>`).join('') + list.map((b, i) => {
    const r = cur.results[b.teamId];
    const cls = r === -1 ? 'out' : r === 1 ? 'won' : leader === b ? 'up' : '';
    return `<span class="sd-buzz ${cls}"><b>${i + 1}</b> ${esc(team(b.teamId))}${b.player ? ` <small>${esc(b.player)}</small>` : ''}</span>`;
  }).join('') + (locked
    ? (role === 'host'
      ? `<button class="sd-btn primary" id="sdOpenBuzzers" title="Let every team that's still in buzz again">Open buzzers <kbd>B</kbd></button>`
      : `<span class="sd-buzz-locked">Buzzers locked</span>`)
    : '');
  if (locked && role === 'host') $('sdOpenBuzzers').onclick = () => dispatch({ type: 'openBuzzers' });
}

function renderWager() {
  const cur = game.current;
  $('sdDDInfo').textContent = cur.wagerTeam
    ? `${(game.teams.find(t => t.id === cur.wagerTeam) || {}).name || ''} is wagering…`
    : 'Choosing a team…';
  const teams = $('sdDDTeams');
  const sel = cur.wagerTeam || game.teams[0].id;
  teams.innerHTML = game.teams.map(t =>
    `<button class="sd-btn${t.id === sel ? ' primary' : ''}" data-id="${t.id}">${esc(t.name)} (${t.score.toLocaleString()})</button>`).join('');
  teams.dataset.sel = sel;
  const updMax = () => { $('sdDDMax').textContent = `max ${maxWager(game, board, teams.dataset.sel).toLocaleString()}`; };
  teams.querySelectorAll('button').forEach(b => b.onclick = () => {
    teams.dataset.sel = b.dataset.id;
    teams.querySelectorAll('button').forEach(x => x.classList.toggle('primary', x === b));
    updMax();
  });
  updMax();
  const amt = $('sdDDAmount');
  if (!amt.value) amt.value = clueValue(findClue(board, cur.clueId).clue.level, game.round);
  $('sdDDGo').onclick = () => {
    dispatch({ type: 'wager', teamId: teams.dataset.sel, amount: amt.value });
    amt.value = '';
  };
}

function toggleReveal() {
  if (preview) { preview.revealed = !preview.revealed; renderClue(); return; }
  dispatch({ type: 'reveal' });
}
function closeClue() {
  if (preview) { preview = null; renderClue(); return; }
  if (game.current && findClue(board, game.current.clueId).clue.dailyDouble && game.current.wager == null) {
    dispatch({ type: 'cancel' });
    return;
  }
  dispatch({ type: 'close' });
}

$('sdReveal').onclick = toggleReveal;
$('sdDone').onclick = closeClue;
$('sdCancel').onclick = () => {
  if (preview) { preview = null; renderClue(); return; }
  dispatch({ type: 'cancel' });
};

document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'f' || e.key === 'F') { toggleFullscreen(); return; }
  if (role === 'display') return;
  const a = activeClue();
  if (!a || $('sdTeams').hidden === false) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!$('sdReveal').hidden) toggleReveal(); return; }
  if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); closeClue(); return; }
  if ((e.key === 'b' || e.key === 'B') && a.scored && game.current.locked) { dispatch({ type: 'openBuzzers' }); return; }
  const m = /^Digit([1-9])$/.exec(e.code);
  if (m && a.scored && !$('sdJudge').hidden) {
    const team = game.teams[+m[1] - 1];
    const onlyTeam = a.hit.clue.dailyDouble ? game.current.wagerTeam : null;
    if (team && (!onlyTeam || onlyTeam === team.id)) dispatch({ type: 'judge', teamId: team.id, result: e.shiftKey ? -1 : 1 });
  }
});

// --- teams dialog ---------------------------------------------------------------
function renderTeams() {
  $('sdTeamList').innerHTML = game.teams.map(t => `
    <div class="sd-ed-row" data-id="${t.id}">
      <input type="text" value="${esc(t.name)}" class="sd-team-input">
      <span class="sd-team-pts">${t.score.toLocaleString()}</span>
      <button class="sd-btn sd-team-del" ${game.teams.length <= 1 ? 'disabled' : ''}>Remove</button>
    </div>`).join('');
  $('sdTeamList').querySelectorAll('.sd-ed-row').forEach(row => {
    const id = row.dataset.id;
    row.querySelector('input').onchange = e => dispatch({ type: 'renameTeam', teamId: id, name: e.target.value });
    row.querySelector('.sd-team-del').onclick = () => {
      if (window.confirm('Remove this team and its score?')) { dispatch({ type: 'removeTeam', teamId: id }); renderTeams(); }
    };
  });
}
$('sdTeamsBtn').onclick = () => { renderTeams(); $('sdTeams').hidden = false; };
$('sdTeamsDone').onclick = () => { $('sdTeams').hidden = true; };
$('sdAddTeam').onclick = () => { dispatch({ type: 'addTeam' }); renderTeams(); };

$('sdNewGameBtn').onclick = () => {
  if (!window.confirm('Start a new game? All scores and used clues reset (team names are kept).')) return;
  setGame(newGame(game.teams.map(t => t.name)));
};

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}
$('sdFullBtn').onclick = toggleFullscreen;
// iPhone Safari has no full-screen API for pages (use Add to Home Screen instead),
// and a home-screen launch is already full screen.
const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone;
if (!document.fullscreenEnabled || standalone) $('sdFullBtn').hidden = true;

// Keep the screen from sleeping mid-game (a sleeping phone ends AirPlay mirroring).
async function keepAwake() {
  try { if (navigator.wakeLock && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch { /* unsupported or denied: harmless */ }
}
keepAwake();
document.addEventListener('visibilitychange', keepAwake);

// --- editor ---------------------------------------------------------------------
function persistBoard(msg = 'Saved') {
  board = normalizeBoard(board);
  saveBoard(board);
  boardEdited = true;
  $('sdEdStatus').textContent = `${msg} (on this device)`;
  publishBoard();
}

function renderEditor() {
  if (editRound >= board.rounds.length) editRound = board.rounds.length - 1;
  const round = board.rounds[editRound];
  $('sdEdTitle').value = board.title;
  $('sdEdRoundTitle').value = round.title;
  $('sdEdDelRound').disabled = board.rounds.length <= 1;
  if (!$('sdEdStatus').textContent) $('sdEdStatus').textContent = boardEdited ? 'Edited on this device' : 'Shipped default board';

  const grid = $('sdEdGrid');
  grid.style.gridTemplateColumns = `repeat(${Math.max(1, round.categories.length)}, minmax(150px, 1fr))`;
  let html = round.categories.map((c, ci) => `
    <div class="sd-ed-cat" data-ci="${ci}">
      <input type="text" value="${esc(c.name)}" class="sd-ed-catname">
      <div class="sd-ed-catbtns">
        <button class="sd-mini" data-act="left" ${ci === 0 ? 'disabled' : ''} title="Move left">◀</button>
        <button class="sd-mini" data-act="right" ${ci === round.categories.length - 1 ? 'disabled' : ''} title="Move right">▶</button>
        <button class="sd-mini" data-act="del" title="Delete category">🗑</button>
      </div>
    </div>`).join('');
  for (let lv = 1; lv <= MAX_LEVEL; lv++) {
    for (const c of round.categories) {
      const cl = c.clues[lv - 1];
      const bad = unknownStreets(cl, index).length;
      html += `<button class="sd-ed-tile${cl.id === editClueId ? ' sel' : ''}${isPlayable(cl) ? '' : ' blank'}" data-id="${cl.id}">
        <span class="sd-ed-lv">Level ${lv} · ${clueValue(lv, editRound)}${cl.dailyDouble ? ' · DD' : ''}${bad ? ` · <b class="warn">⚠ ${bad} unknown street${bad > 1 ? 's' : ''}</b>` : ''}</span>
        <span class="sd-ed-qq">${esc(cl.question || '(empty — click to write)')}</span>
        <span class="sd-ed-aa">${esc(cl.answer)}</span>
      </button>`;
    }
  }
  grid.innerHTML = html;

  grid.querySelectorAll('.sd-ed-cat').forEach(h => {
    const ci = +h.dataset.ci;
    h.querySelector('input').onchange = e => { round.categories[ci].name = e.target.value.trim() || 'Untitled'; persistBoard(); render(); };
    h.querySelectorAll('.sd-mini').forEach(b => b.onclick = () => {
      const cats = round.categories;
      if (b.dataset.act === 'del') {
        if (!window.confirm(`Delete category "${cats[ci].name}" and its 5 clues?`)) return;
        if (cats[ci].clues.some(cl => cl.id === editClueId)) editClueId = null;
        cats.splice(ci, 1);
      } else {
        const j = b.dataset.act === 'left' ? ci - 1 : ci + 1;
        [cats[ci], cats[j]] = [cats[j], cats[ci]];
      }
      persistBoard(); render();
    });
  });
  grid.querySelectorAll('.sd-ed-tile').forEach(t => t.onclick = () => { editClueId = t.dataset.id; render(); });
  renderEditForm();
}

function renderEditForm() {
  const hit = editClueId && findClue(board, editClueId);
  const form = $('sdEdForm');
  form.hidden = !hit;
  if (!hit) return;
  const { clue, category, roundIndex } = hit;
  $('sdEdFormTitle').textContent = `${category.name} · Level ${clue.level} (${clueValue(clue.level, roundIndex)})`;
  $('sdEdQ').value = clue.question;
  $('sdEdA').value = clue.answer;
  $('sdEdNote').value = clue.note || '';
  $('sdEdDD').checked = !!clue.dailyDouble;
  $('sdEdDistrict').innerHTML = `<option value="">Auto (from streets)</option>` +
    index.districts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  $('sdEdDistrict').value = clue.district || '';
  renderChips(clue);
}

function renderChips(clue) {
  $('sdEdChips').innerHTML = (clue.streets || []).map((s, i) => {
    const where = index.byStreet.get(s);
    const tag = where ? where.map(id => (index.districts.find(d => d.id === id) || {}).name || id).join(', ') : 'not on any map';
    return `<span class="sd-chip${where ? '' : ' bad'}" title="${esc(tag)}">${esc(s)} <small>${esc(tag)}</small><button data-i="${i}" title="Remove">×</button></span>`;
  }).join('') || '<span class="sd-hint">None — the answer will show without a map.</span>';
  $('sdEdChips').querySelectorAll('button').forEach(b => b.onclick = () => {
    clue.streets.splice(+b.dataset.i, 1); persistBoard(); renderChips(clue); refreshTile();
  });
}

const editing = () => findClue(board, editClueId)?.clue;
function refreshTile() {
  // Re-render the grid without losing focus in the form.
  const active = document.activeElement && document.activeElement.id;
  renderEditor();
  if (active) $(active)?.focus();
}
function bindField(id, apply) {
  $(id).addEventListener('input', () => { const c = editing(); if (!c) return; apply(c, $(id)); persistBoard(); });
  $(id).addEventListener('change', () => refreshTile());
}
bindField('sdEdQ', (c, el) => { c.question = el.value; });
bindField('sdEdA', (c, el) => { c.answer = el.value; });
bindField('sdEdNote', (c, el) => { if (el.value.trim()) c.note = el.value; else delete c.note; });
$('sdEdDD').onchange = () => { const c = editing(); if (!c) return; if ($('sdEdDD').checked) c.dailyDouble = true; else delete c.dailyDouble; persistBoard(); refreshTile(); };
$('sdEdDistrict').onchange = () => { const c = editing(); if (!c) return; if ($('sdEdDistrict').value) c.district = $('sdEdDistrict').value; else delete c.district; persistBoard(); };

function addStreet() {
  const c = editing(); const input = $('sdEdStreetInput');
  const raw = input.value.trim();
  if (!c || !raw) return;
  // Accept a pasted list too: "A Street, B Avenue" or one per line.
  const names = raw.split(/[\n;,]/).map(s => s.trim()).filter(Boolean)
    .map(n => [...index.byStreet.keys()].find(k => k.toLowerCase() === n.toLowerCase()) || n);
  for (const n of names) if (!c.streets.includes(n)) c.streets.push(n);
  input.value = '';
  persistBoard(); renderChips(c); refreshTile();
}
$('sdEdStreetAdd').onclick = addStreet;
$('sdEdStreetInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addStreet(); } });

$('sdEdClear').onclick = () => {
  const c = editing(); if (!c || !window.confirm('Clear this clue?')) return;
  c.question = ''; c.answer = ''; c.streets = []; delete c.note; delete c.dailyDouble; delete c.district;
  persistBoard(); render();
};
$('sdEdDone').onclick = () => { editClueId = null; render(); };
$('sdEdPreview').onclick = () => { if (editClueId) { preview = { clueId: editClueId, revealed: false }; shownClueKey = null; renderClue(); } };

$('sdEdTitle').onchange = e => { board.title = e.target.value.trim() || 'Street Showdown'; persistBoard(); render(); };
$('sdEdRoundTitle').onchange = e => { board.rounds[editRound].title = e.target.value.trim() || `Round ${editRound + 1}`; persistBoard(); render(); };
$('sdEdAddCat').onclick = () => { board.rounds[editRound].categories.push(blankCategory()); persistBoard(); render(); };
$('sdEdAddRound').onclick = () => {
  board.rounds.push(blankRound(`Round ${board.rounds.length + 1}`));
  editRound = board.rounds.length - 1; editClueId = null; persistBoard(); render();
};
$('sdEdDelRound').onclick = () => {
  if (board.rounds.length <= 1 || !window.confirm(`Delete "${board.rounds[editRound].title}" and all its clues?`)) return;
  board.rounds.splice(editRound, 1);
  editRound = Math.max(0, editRound - 1); editClueId = null;
  persistBoard();
  setGame(game.round >= board.rounds.length ? { ...game, round: 0, current: null } : game);
};
$('sdEdExport').onclick = () => {
  const blob = new Blob([JSON.stringify(board, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'default-board.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('sdEdStatus').textContent = 'Exported — commit it as data/showdown/default-board.json to ship it to everyone';
};
$('sdEdImport').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const next = normalizeBoard(JSON.parse(await file.text()));
    if (!window.confirm(`Replace the current board with "${next.title}" (${next.rounds.length} round${next.rounds.length > 1 ? 's' : ''})?`)) return;
    board = next; editRound = 0; editClueId = null;
    persistBoard('Imported'); setGame(sanitizeGame(game));
  } catch (err) {
    window.alert(`Import failed: ${err.message}`);
  }
};
$('sdEdReset').onclick = async () => {
  if (!window.confirm('Discard your edits on this device and go back to the shipped questions?')) return;
  clearBoard();
  board = await fetchDefaultBoard(); boardEdited = false;
  editRound = 0; editClueId = null;
  $('sdEdStatus').textContent = 'Reset to shipped default board';
  publishBoard();
  setGame(sanitizeGame(game));
};

$('sdEditBtn').onclick = () => {
  view = 'edit';
  editRound = game.round;
  render();
};
$('sdPlayBtn').onclick = () => { view = 'play'; editClueId = null; setGame(sanitizeGame(game)); };

// --- question bank ------------------------------------------------------------------
initBankUi({
  getBoard: () => board,
  onDeal(next) {
    board = normalizeBoard(next);
    saveBoard(board); boardEdited = true;
    view = 'play'; editRound = 0; editClueId = null; preview = null;
    publishBoard();
    setGame(newGame(game.teams.map(t => t.name)));
  },
});

// --- boot -------------------------------------------------------------------------
async function main() {
  if (role === 'display') return startDisplay();
  try {
    ({ board, edited: boardEdited } = await loadBoard());
  } catch (err) {
    document.body.innerHTML = `<p style="padding:24px;color:#e74c3c">Failed to load questions: ${esc(err.message)}<br>Serve this folder over HTTP (e.g. <code>python3 -m http.server</code>).</p>`;
    return;
  }
  game = sanitizeGame(loadGame());
  saveGame(game);
  render();
  if (role === 'host') startHost();
  index = await loadStreetIndex();
  $('sdStreetList').innerHTML = allStreetNames(index).map(n => `<option value="${esc(n)}">`).join('');
  if (view === 'edit') render();
}

// --- live games -------------------------------------------------------------------
function liveError(err) {
  console.error(err);
  showStatus(`Connection problem: ${err.message || err}`, 'warn');
}
function showStatus(msg, kind = '') {
  const el = $('sdStatus');
  el.hidden = !msg;
  el.className = `sd-status ${kind}`;
  el.innerHTML = msg || '';
}

function joinUrl() { return pageUrl('buzz.html', `room=${roomCode}`); }
function displayUrl() { return pageUrl('showdown.html', `display=${roomCode}`); }
const prettyUrl = u => u.replace(/^https?:\/\//, '').replace(/[?&]emu\b/, '');

function renderLiveBits() {
  const btn = $('sdLiveBtn');
  btn.hidden = role === 'display' || (role === 'local' && view === 'edit');
  btn.innerHTML = role === 'host' ? `📡<span class="lbl"> Live</span> <b>${roomCode}</b>` : `📡<span class="lbl"> Go live</span>`;
  const join = $('sdJoin');
  join.hidden = role !== 'display';
  if (role === 'display') {
    join.innerHTML = `<span>Buzz in: <b>${esc(prettyUrl(pageUrl('buzz.html')))}</b></span><span class="sd-join-code">Room <b>${roomCode}</b></span>`;
  }
}

$('sdLiveBtn').onclick = () => { renderLiveDialog(); $('sdLive').hidden = false; };
$('sdLiveClose').onclick = () => { $('sdLive').hidden = true; };

function renderLiveDialog() {
  const body = $('sdLiveBody');
  if (role === 'local' && !liveAvailable()) {
    body.innerHTML = `<p>Live games link this screen, a TV display and players' phones. They need a free Firebase project, which hasn't been set up for this site yet.</p>
      <p class="sd-hint">Setup steps are in the README under “Live games”. Until then, mirror this screen to the TV.</p>`;
    return;
  }
  if (role === 'local') {
    body.innerHTML = `<p>Start a live game from <b>this device</b> — it becomes the host remote:</p>
      <ul class="sd-list"><li>You see each answer privately before revealing it.</li>
      <li>The TV shows a display-only screen (open its link on an iPad or Mac that's mirrored to the TV).</li>
      <li>Players join on their phones and buzz in.</li></ul>
      <p class="sd-hint">Scores, teams and questions carry over from this device.</p>
      <div class="sd-ed-row"><span class="sd-spacer"></span><button class="sd-btn primary" id="sdGoLive">Start live game</button></div>`;
    $('sdGoLive').onclick = goLive;
    return;
  }
  const byTeam = game.teams.map(t => {
    const names = Object.values(players).filter(p => p.teamId === t.id).map(p => esc(p.name));
    return `<li><b>${esc(t.name)}</b>: ${names.length ? names.join(', ') : '<span class="sd-hint">nobody yet</span>'}</li>`;
  }).join('');
  const unassigned = Object.values(players).filter(p => !game.teams.some(t => t.id === p.teamId));
  body.innerHTML = `<div class="sd-live-code">Room <b>${roomCode}</b></div>
    <label class="sd-live-link">TV display — open on the device that's on the TV
      <span class="sd-ed-row"><input type="text" readonly value="${esc(displayUrl())}"><button class="sd-btn" data-copy="${esc(displayUrl())}">Copy</button></span></label>
    <label class="sd-live-link">Players — or scan the code on the TV
      <span class="sd-ed-row"><input type="text" readonly value="${esc(joinUrl())}"><button class="sd-btn" data-copy="${esc(joinUrl())}">Copy</button></span></label>
    <div><b>Players</b><ul class="sd-list">${byTeam}${unassigned.length ? `<li class="sd-hint">No team: ${unassigned.map(p => esc(p.name)).join(', ')}</li>` : ''}</ul></div>
    <div class="sd-ed-row"><button class="sd-btn" id="sdEndLive">End live game</button><span class="sd-spacer"></span></div>`;
  body.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; } catch { b.previousElementSibling.select(); }
  });
  $('sdEndLive').onclick = async () => {
    if (!window.confirm('End the live game? The TV display and buzzers disconnect. Scores stay on this device.')) return;
    try { await live.endRoom(roomCode); } catch (err) { liveError(err); }
    location.href = pageUrl('showdown.html');
  };
}

async function goLive() {
  const btn = $('sdGoLive');
  btn.disabled = true; btn.textContent = 'Starting…';
  try {
    live = await connectLive();
    const code = await live.createRoom({ board: publicBoard(board), game, clue: liveClue(game, board) });
    location.href = pageUrl('showdown.html', `host=${code}`);
  } catch (err) {
    btn.disabled = false; btn.textContent = 'Start live game';
    window.alert(`Couldn't start the live game: ${err.message}`);
  }
}

async function startHost() {
  showStatus('Connecting…');
  try {
    live = await connectLive();
    const info = await live.roomInfo(roomCode);
    if (!info || !info.isHost) {
      showStatus(`${info ? `Room ${roomCode} was started on another device.` : `Room ${roomCode} has ended.`} <a href="${esc(pageUrl('showdown.html'))}">Back to the local game</a>`, 'warn');
      live = null;
      return;
    }
    publishBoard();
    await live.publishState(roomCode, game, liveClue(game, board));
    live.watchPlayers(roomCode, p => { players = p; renderScores(); if (!$('sdLive').hidden) renderLiveDialog(); });
    live.watchBuzzes(roomCode, b => {
      if (b && game.current && b.clueId === game.current.clueId) {
        dispatch({ type: 'buzz', clueId: b.clueId, teamId: b.teamId, player: b.player, at: b.at });
      }
    });
    showStatus('');
  } catch (err) {
    live = null;
    showStatus(`Couldn't connect to room ${roomCode}: ${esc(err.message)}`, 'warn');
  }
}

async function startDisplay() {
  view = 'play';
  showStatus(`Connecting to room ${roomCode}…`);
  let latest = null;
  const show = () => {
    if (!publicBoardCache || !latest || !latest.game) return;
    board = mergeLiveBoard(publicBoardCache, latest.clue);
    game = latest.game;
    if (!(game.round >= 0 && game.round < board.rounds.length)) game.round = 0;
    showStatus('');
    render();
    drawJoinQr();
  };
  try {
    live = await connectLive();
    if (!(await live.roomInfo(roomCode))) { showStatus(`Room ${roomCode} doesn't exist (or has ended).`, 'warn'); return; }
    live.watchBoard(roomCode, b => { publicBoardCache = b; show(); });
    live.watchState(roomCode, st => {
      const stale = st && checkProtocol(st.v);
      if (stale) { showStatus(esc(stale), 'warn'); return; }
      latest = st; show();
    });
    live.watchPlayers(roomCode, p => { players = p; if (game) renderScores(); });
    live.watchRoomGone(roomCode, () => showStatus('The host ended this game.', 'warn'));
  } catch (err) {
    showStatus(`Couldn't connect to room ${roomCode}: ${esc(err.message)}`, 'warn');
    return;
  }
  index = await loadStreetIndex();
  shownClueKey = null;
  if (game) render();
}

// QR code on the display so players can join by pointing their camera at the TV.
let qrDrawn = false;
function drawJoinQr() {
  if (qrDrawn || typeof window.qrcode !== 'function') return;
  const qr = window.qrcode(0, 'M');
  qr.addData(joinUrl());
  qr.make();
  $('sdJoinQr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $('sdJoinQr').hidden = false;
  qrDrawn = true;
}

main();

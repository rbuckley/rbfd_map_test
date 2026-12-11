// Player buzzer: join a live room, pick a team, buzz in. Reads the host's
// published state and writes only its own player record and buzzes.
import { connectLive, liveAvailable, normalizeCode, checkProtocol } from './live.js';
import { findClue, clueValue, buzzLeader, solved } from './game.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = 'rbfd-map-test:showdown:player';

function loadMe() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function saveMe() { try { localStorage.setItem(KEY, JSON.stringify(me)); } catch { /* private mode: fine */ } }

const me = Object.assign({ name: '', teams: {} }, loadMe());   // teams: room code → teamId
let code = normalizeCode(new URLSearchParams(location.search).get('room'));
let live = null;
let pub = null;          // public board
let st = null;           // { game, clue }
let pending = null;      // clueId we just buzzed on, until the host's state shows it

$('bzCode').value = code;
$('bzName').value = me.name || '';
if (code && !me.name) $('bzName').focus();

function status(msg) { $('bzStatus').hidden = !msg; $('bzStatus').textContent = msg || ''; }
function show(section) { for (const id of ['bzJoin', 'bzTeam', 'bzPlay']) $(id).hidden = id !== section; }
const myTeamId = () => me.teams[code];
const myTeam = () => st && st.game && st.game.teams.find(t => t.id === myTeamId());

$('bzJoinBtn').onclick = join;
for (const id of ['bzCode', 'bzName']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') join(); });

async function join() {
  code = normalizeCode($('bzCode').value);
  me.name = $('bzName').value.trim().slice(0, 40);
  const err = msg => { $('bzJoinErr').hidden = !msg; $('bzJoinErr').textContent = msg || ''; };
  if (code.length !== 4) return err('Enter the 4-letter room code shown on the TV.');
  if (!me.name) return err('Enter your name.');
  if (!liveAvailable()) return err('Live games are not set up on this site yet.');
  err('');
  $('bzJoinBtn').disabled = true;
  try {
    live = await connectLive();
    if (!(await live.roomInfo(code))) { $('bzJoinBtn').disabled = false; return err(`No game with room code ${code}.`); }
  } catch (e) {
    $('bzJoinBtn').disabled = false;
    return err(`Couldn't connect: ${e.message}`);
  }
  saveMe();
  history.replaceState(null, '', `?room=${code}${new URLSearchParams(location.search).has('emu') ? '&emu' : ''}`);
  live.watchBoard(code, b => { pub = b; render(); });
  live.watchState(code, s => {
    const stale = s && checkProtocol(s.v);
    if (stale) { status(stale); $('bzButton').disabled = true; st = null; return; }
    status('');
    st = s; render();
  });
  live.watchRoomGone(code, () => { status('The host ended this game.'); $('bzButton').disabled = true; });
  await live.setPlayer(code, { name: me.name, teamId: myTeamId() || '' });
  render();
}

function chooseTeam(teamId) {
  me.teams[code] = teamId;
  saveMe();
  live.setPlayer(code, { name: me.name, teamId }).catch(e => status(`Connection problem: ${e.message}`));
  render();
}
$('bzSwitch').onclick = () => { delete me.teams[code]; saveMe(); render(); };

function render() {
  if (!live || !st || !st.game || !pub) return;
  const game = st.game;
  if (!myTeam()) {
    show('bzTeam');
    $('bzTeams').innerHTML = game.teams.map(t => `<button class="bz-btn" data-id="${t.id}">${esc(t.name)}</button>`).join('');
    $('bzTeams').querySelectorAll('button').forEach(b => b.onclick = () => chooseTeam(b.dataset.id));
    return;
  }
  show('bzPlay');
  const team = myTeam();
  $('bzWho').innerHTML = `${esc(me.name)} · <b>${esc(team.name)}</b>`;
  $('bzScore').textContent = `${team.name}: ${team.score.toLocaleString()}`;

  const cur = game.current;
  const btn = $('bzButton');
  let msg = '', can = false, state = 'idle';
  if (!cur) {
    $('bzClue').textContent = '';
    msg = 'Waiting for the next clue…';
    pending = null;
  } else {
    const hit = findClue(pub, cur.clueId);
    const dd = st.clue && st.clue.dailyDouble;
    const value = dd && cur.wager != null ? cur.wager : hit ? clueValue(hit.clue.level, game.round) : '';
    $('bzClue').innerHTML = hit ? `${esc(hit.category.name)} <b>${dd ? 'Daily Double' : value.toLocaleString()}</b>` : '';
    const mine = (cur.buzzes || []).findIndex(b => b.teamId === team.id);
    const leader = buzzLeader(game);
    const result = cur.results[team.id];
    if (pending !== cur.clueId) pending = null;
    if (dd) {
      const who = game.teams.find(t => t.id === cur.wagerTeam);
      msg = `Daily Double — ${who ? who.name : 'one team'} only`;
    } else if (result === 1) {
      msg = 'Correct! 🎉'; state = 'won';
    } else if (result === -1) {
      msg = 'Locked out on this one'; state = 'out';
    } else if (solved(cur)) {
      const w = game.teams.find(t => cur.results[t.id] === 1);
      msg = `${w ? w.name : 'Another team'} got it`;
    } else if (cur.revealed) {
      msg = 'Answer is up';
    } else if (cur.locked) {
      msg = 'Buzzers locked — get ready';
      pending = null;
    } else if (mine >= 0) {
      const b = cur.buzzes[mine];
      const by = b.player && b.player !== me.name ? ` (${b.player})` : '';
      if (leader && leader.teamId === team.id) { msg = `You're up — answer!${by}`; state = 'up'; }
      else {
        const up = leader && game.teams.find(t => t.id === leader.teamId);
        msg = cur.buzzers && up ? `${up.name} beat you to it — wait` : `Your team is #${mine + 1} in line${by}`;
      }
      pending = null;
    } else if (pending === cur.clueId) {
      msg = 'Buzzed…'; state = 'up';
    } else {
      can = true; msg = '';
    }
  }
  btn.disabled = !can;
  btn.className = `bz-buzz ${state}`;
  btn.textContent = state === 'up' ? 'BUZZED' : 'BUZZ';
  $('bzMsg').textContent = msg;
}

// pointerdown fires on first touch — faster and fairer than click.
$('bzButton').addEventListener('pointerdown', async e => {
  e.preventDefault();
  const cur = st && st.game && st.game.current;
  if ($('bzButton').disabled || !cur || pending) return;
  pending = cur.clueId;
  navigator.vibrate?.(60);
  render();
  const clueId = cur.clueId;
  // If the host didn't count it (e.g. the buzzers locked as we tapped), don't
  // leave the phone stuck on "Buzzed…".
  setTimeout(() => {
    const c = st && st.game && st.game.current;
    if (pending !== clueId) return;
    if (c && c.clueId === clueId && (c.buzzes || []).some(b => b.teamId === myTeamId())) return;
    pending = null;
    render();
  }, 3000);
  try {
    await live.buzz(code, { teamId: myTeamId(), player: me.name, clueId });
  } catch (err) {
    pending = null;
    status(`Buzz didn't go through: ${err.message}`);
    render();
  }
});

// Rejoin automatically when coming back with a room code and a saved name.
if (code && me.name) join();

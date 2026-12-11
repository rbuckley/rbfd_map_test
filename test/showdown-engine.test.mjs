// Street Showdown: the pure game engine, and a check that every shipped clue
// points at streets that exist on the shipped maps.
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ok, section, done, ROOT } from './harness.mjs';
const G = await import('../js/showdown/game.js');

const board = G.normalizeBoard({
  title: 'T',
  rounds: [
    { title: 'R1', categories: [
      { name: 'A', clues: [1, 2, 3, 4, 5].map(l => ({ id: `a${l}`, level: l, question: `qa${l}`, answer: 'x', streets: [] })) },
      { name: 'B', clues: [{ id: 'b1', level: 1, question: 'qb1', answer: 'y', dailyDouble: true }] },
    ] },
    { title: 'R2', categories: [{ name: 'C', clues: [{ id: 'c3', level: 3, question: 'qc3', answer: 'z' }] }] },
  ],
});

section('normalizeBoard');
ok(board.rounds[0].categories[1].clues.length === 5, 'short category padded to 5 clues');
ok(board.rounds[0].categories[1].clues.map(c => c.level).join() === '1,2,3,4,5', 'levels 1–5 in order');
ok(!G.isPlayable(board.rounds[0].categories[1].clues[1]), 'padded clue is blank / not playable');
ok(board.rounds[1].categories[0].clues[2].id === 'c3', 'clue kept at its level');
let threw = false; try { G.normalizeBoard({ nope: 1 }); } catch { threw = true; }
ok(threw, 'rejects non-board JSON');
const dupe = G.normalizeBoard({ rounds: [{ categories: [{ name: 'x', clues: [{ id: 'same', level: 1, question: 'a' }, { id: 'same', level: 2, question: 'b' }] }] }] });
ok(dupe.rounds[0].categories[0].clues[0].id !== dupe.rounds[0].categories[0].clues[1].id, 'duplicate ids made unique');

section('values');
ok(G.clueValue(3, 0) === 300 && G.clueValue(3, 1) === 600, 'level × 100 × round');

section('open / judge / close');
let s = G.newGame(['Red', 'Blue']);
const [red, blue] = s.teams.map(t => t.id);
const R = a => { s = G.reduce(s, a, board); };
R({ type: 'open', clueId: 'a4' });
ok(s.current && s.current.clueId === 'a4', 'clue opened');
R({ type: 'open', clueId: 'a1' });
ok(s.current.clueId === 'a4', 'cannot open a second clue while one is open');
R({ type: 'judge', teamId: red, result: -1 });
R({ type: 'judge', teamId: blue, result: 1 });
ok(s.teams[0].score === -400 && s.teams[1].score === 400, 'wrong −400, right +400');
R({ type: 'judge', teamId: red, result: -1 });
ok(s.teams[0].score === 0 && !s.current.results[red], 'same mark again undoes it');
R({ type: 'judge', teamId: red, result: -1 });
R({ type: 'judge', teamId: red, result: 1 });
ok(s.teams[0].score === 400, 'flipping wrong → right swings by 2× value');
R({ type: 'close' });
ok(!s.current && s.used.a4, 'closed clue is used');
ok(s.log.length === 2, 'both results logged');
R({ type: 'open', clueId: 'a4' });
ok(!s.current, 'used clue cannot be reopened by open');

section('reopen (undo a closed clue)');
R({ type: 'reopen', clueId: 'a4' });
ok(!s.used.a4 && s.teams[0].score === 0 && s.teams[1].score === 0 && !s.log.length, 'points reversed, tile freed');

section('cancel');
R({ type: 'open', clueId: 'a2' });
R({ type: 'judge', teamId: red, result: 1 });
R({ type: 'cancel' });
ok(!s.current && !s.used.a2 && s.teams[0].score === 0, 'put back: nothing scored, tile still live');

section('daily double');
R({ type: 'adjust', teamId: red, delta: 1200 });
R({ type: 'open', clueId: 'b1' });
ok(G.maxWager(s, board, red) === 1200, 'max wager = team score when above top value');
ok(G.maxWager(s, board, blue) === 500, 'max wager = top value for a team at 0');
R({ type: 'wager', teamId: red, amount: 5000 });
ok(s.current.wager === 1200 && s.current.wagerTeam === red, 'wager clamped to max');
R({ type: 'judge', teamId: red, result: -1 });
ok(s.teams[0].score === 0, 'wrong daily double loses the wager');
R({ type: 'close' });

section('rounds');
ok(!G.roundComplete(s, board), 'round 1 not complete');
for (const id of ['a1', 'a2', 'a3', 'a4', 'a5']) { R({ type: 'open', clueId: id }); R({ type: 'close' }); }
ok(G.roundComplete(s, board), 'round complete once every playable clue is used (blanks ignored)');
R({ type: 'round', round: 1 });
ok(s.round === 1, 'switch to round 2');
R({ type: 'open', clueId: 'c3' });
R({ type: 'judge', teamId: blue, result: 1 });
ok(s.teams[1].score === 600, 'round 2 values doubled');
R({ type: 'round', round: 0 });
ok(s.round === 1, 'cannot switch rounds with a clue open');

section('teams');
R({ type: 'close' });
R({ type: 'addTeam' });
ok(s.teams.length === 3 && s.teams[2].name === 'Team 3', 'add team');
R({ type: 'renameTeam', teamId: s.teams[2].id, name: '  Engine 61 ' });
ok(s.teams[2].name === 'Engine 61', 'rename trims');
R({ type: 'removeTeam', teamId: s.teams[2].id });
ok(s.teams.length === 2, 'remove team');

section('buzzers');
s = G.newGame(['Red', 'Blue', 'Green']);
const [tr, tb, tg] = s.teams.map(t => t.id);
R({ type: 'open', clueId: 'a3' });
R({ type: 'buzz', clueId: 'a3', teamId: tb, player: 'Bo', at: 200 });
R({ type: 'buzz', clueId: 'a3', teamId: tr, player: 'Al', at: 100 });
ok(s.current.buzzes.map(b => b.teamId).join() === [tr, tb].join(), 'ordered by server time, not arrival');
ok(G.buzzLeader(s).teamId === tr, 'earliest buzz is up');
R({ type: 'buzz', clueId: 'a3', teamId: tr, player: 'Al2', at: 300 });
ok(s.current.buzzes.length === 2, 'one buzz per team');
R({ type: 'buzz', clueId: 'a2', teamId: tg, at: 150 });
ok(s.current.buzzes.length === 2, 'buzz for another clue ignored');
R({ type: 'buzz', clueId: 'a3', teamId: 'nope', at: 150 });
ok(s.current.buzzes.length === 2, 'unknown team ignored');
R({ type: 'judge', teamId: tr, result: -1 });
ok(G.buzzLeader(s).teamId === tb, 'wrong answer passes to the next buzz');
R({ type: 'buzz', clueId: 'a3', teamId: tr, at: 400 });
ok(s.current.buzzes.length === 2, 'team marked wrong cannot buzz again');
R({ type: 'clearBuzzes' });
ok(s.current.buzzes.length === 0 && G.buzzLeader(s) === null, 'reset buzzers');
R({ type: 'reveal' });
R({ type: 'buzz', clueId: 'a3', teamId: tg, at: 500 });
ok(s.current.buzzes.length === 0, 'no buzzing after reveal');
R({ type: 'close' });
R({ type: 'open', clueId: 'b1' });
R({ type: 'buzz', clueId: 'b1', teamId: tg, at: 600 });
ok(s.current.buzzes.length === 0, 'no buzzing on a daily double');
R({ type: 'cancel' });

section('buzzer clues (live): only the team that buzzed is judged');
s = G.newGame(['Red', 'Blue', 'Green']);
{
  const [r, b, g] = s.teams.map(t => t.id);
  R({ type: 'open', clueId: 'a2', buzzers: true });
  ok(s.current.buzzers && !s.current.locked, 'opened in buzzer mode');
  R({ type: 'judge', teamId: r, result: 1 });
  ok(s.teams[0].score === 0 && !s.current.results[r], 'nobody buzzed: no team can be judged');
  R({ type: 'buzz', clueId: 'a2', teamId: b, player: 'Bo', at: 10 });
  R({ type: 'buzz', clueId: 'a2', teamId: r, player: 'Al', at: 20 });
  R({ type: 'judge', teamId: r, result: 1 });
  ok(s.teams[0].score === 0, 'second in line cannot be judged');
  R({ type: 'judge', teamId: b, result: -1 });
  ok(s.teams[1].score === -200, 'team that buzzed first loses points');
  ok(s.current.locked && !s.current.buzzes.length && G.buzzLeader(s) === null, 'wrong answer clears the queue and locks buzzers');
  R({ type: 'buzz', clueId: 'a2', teamId: r, at: 30 });
  ok(!s.current.buzzes.length, 'no buzzing while locked');
  R({ type: 'judge', teamId: r, result: 1 });
  ok(s.teams[0].score === 0, 'cannot judge while locked');
  ok(G.teamsStillIn(s).map(t => t.id).join() === [r, g].join(), 'teams still in');
  R({ type: 'openBuzzers' });
  ok(!s.current.locked, 'host reopens buzzers');
  R({ type: 'buzz', clueId: 'a2', teamId: b, at: 40 });
  ok(!s.current.buzzes.length, 'team already wrong stays out');
  R({ type: 'buzz', clueId: 'a2', teamId: g, at: 50 });
  R({ type: 'buzz', clueId: 'a2', teamId: r, at: 45 });
  ok(G.buzzLeader(s).teamId === r, 'fastest of the rest is up');
  R({ type: 'judge', teamId: g, result: 1 });
  ok(s.teams[2].score === 0, 'team behind in the queue cannot be judged');
  R({ type: 'judge', teamId: r, result: 1 });
  ok(s.teams[0].score === 200 && s.teams[2].score === 0, 'only that team scores');
  ok(G.solved(s.current) && G.buzzLeader(s) === null, 'right answer ends buzzing: nobody else is up');
  R({ type: 'judge', teamId: g, result: 1 });
  ok(s.teams[2].score === 0, 'next in the queue cannot score after a right answer');
  R({ type: 'judge', teamId: r, result: 1 });
  ok(s.teams[0].score === 200, 'right answer cannot be undone');
  R({ type: 'judge', teamId: b, result: -1 });
  R({ type: 'judge', teamId: b, result: 1 });
  ok(s.teams[1].score === -200, 'wrong answer cannot be undone or flipped');
  R({ type: 'openBuzzers' });
  ok(G.buzzLeader(s) === null && s.current.buzzes.length === 2, 'buzzers cannot be reopened after a right answer');
  R({ type: 'cancel' });
  R({ type: 'open', clueId: 'b1', buzzers: true });
  ok(!s.current.buzzers, 'daily doubles are not buzzer clues');
  R({ type: 'cancel' });
}

section('live payloads');
const pub = G.publicBoard(board);
const pubText = JSON.stringify(pub);
ok(!pubText.includes('qa1') && !pubText.includes('"x"') && !pubText.includes('dailyDouble'), 'public board has no questions, answers or daily doubles');
ok(G.isPlayable(pub.rounds[0].categories[0].clues[0]) && !G.isPlayable(pub.rounds[0].categories[1].clues[1]), 'playable/blank tiles preserved');
R({ type: 'open', clueId: 'a1' });
let lc = G.liveClue(s, board);
ok(lc.question === 'qa1' && lc.answer === undefined, 'open clue publishes question, not answer');
R({ type: 'reveal' });
lc = G.liveClue(s, board);
ok(lc.answer === 'x', 'answer published once revealed');
const merged = G.mergeLiveBoard(pub, lc);
ok(G.findClue(merged, 'a1').clue.question === 'qa1' && G.findClue(merged, 'a1').clue.answer === 'x', 'display board rebuilt for the open clue');
ok(G.findClue(merged, 'a2').clue.question === '?', 'other clues stay hidden');
R({ type: 'close' });

section('shipped board');
const shipped = JSON.parse(readFileSync(resolve(ROOT, 'data/showdown/default-board.json'), 'utf8'));
const norm = G.normalizeBoard(shipped);
const streetsOf = id => new Set(JSON.parse(readFileSync(resolve(ROOT, `data/${id}/streets.json`), 'utf8')).streets);
const maps = { d1: streetsOf('d1'), d2: streetsOf('d2') };
const all = norm.rounds.flatMap(r => r.categories.flatMap(c => c.clues));
ok(JSON.stringify(norm) === JSON.stringify({ ...shipped }), 'shipped board is already normalized');
ok(all.length >= 30 && all.every(c => c.question.trim() && c.answer.trim()), `${all.length} clues, all with question + answer`);
ok(new Set(all.map(c => c.id)).size === all.length, 'clue ids unique');
const missing = all.flatMap(c => c.streets.filter(s => !maps.d1.has(s) && !maps.d2.has(s)).map(s => `${c.id}: ${s}`));
ok(!missing.length, 'every highlighted street exists on a shipped map' + (missing.length ? ` — missing ${missing.join('; ')}` : ''));
const misplaced = all.filter(c => c.district).flatMap(c => c.streets.filter(s => !maps[c.district].has(s)).map(s => `${c.id}: ${s}`));
ok(!misplaced.length, 'pinned-district clues only use that district\'s streets' + (misplaced.length ? ` — ${misplaced.join('; ')}` : ''));
for (const r of norm.rounds) ok(r.categories.filter(c => c.clues.some(cl => cl.dailyDouble)).length <= 2, `${r.title}: at most two daily doubles`);

done();

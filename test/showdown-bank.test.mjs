// Street Showdown question bank: normalising/merging banks, dealing boards
// (levels, played questions, daily doubles), and the bank dialog end to end.
import { bootApp, ok, section, done, click, change } from './harness.mjs';
const B = await import('../js/showdown/bank.js');
const G = await import('../js/showdown/game.js');

// Deterministic rng.
const rng = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(42);
const mk = (topic, level, n) => ({ id: `${topic}-${level}-${n}`, topic, level, question: `Q ${topic} L${level} #${n}`, answer: `A${n}`, source: `Doc ${topic}` });
const qs = [];
for (const t of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'])
  for (let l = 1; l <= 5; l++) for (let n = 0; n < 2; n++) qs.push(mk(t, l, n));
qs.push(...[1, 1, 2, 4].map((l, n) => mk('Thin', l, n)));   // no level 3 or 5

section('normalize / merge');
let bank = B.normalizeBank({ questions: [...qs, { topic: 'x', level: 9, question: 'q', answer: '' }, { id: 'Alpha-1-0', topic: 'dup', level: 1, question: 'q', answer: 'a' }] });
ok(bank.questions.length === qs.length + 1, 'empty answers dropped, duplicate id kept as a new question');
ok(new Set(bank.questions.map(q => q.id)).size === bank.questions.length, 'ids unique');
ok(B.normalizeQuestion({ level: 9, question: 'q', answer: 'a' }).level === 5, 'level clamped to 1–5');
ok(B.normalizeBank([{ question: 'q', answer: 'a' }]).questions.length === 1, 'bare array accepted');
let threw = false; try { B.normalizeBank({ nope: 1 }); } catch { threw = true; }
ok(threw, 'rejects non-bank JSON');
const merged = B.mergeBank({ questions: [mk('Alpha', 1, 0)] }, { questions: [{ ...mk('Alpha', 1, 0), answer: 'new' }, mk('Zulu', 1, 0)] });
ok(merged.added === 1 && merged.updated === 1 && merged.bank.questions.find(q => q.id === 'Alpha-1-0').answer === 'new', 'merge: same id replaces, new id added');
bank = B.normalizeBank({ questions: qs });

section('topics');
const stats = B.topicStats(bank, { 'Alpha-1-0': 1 });
const alpha = stats.find(t => t.topic === 'Alpha');
ok(alpha.total === 10 && alpha.fresh === 9 && alpha.freshByLevel[0] === 1, 'per-topic counts, fresh excludes played');
const picked = B.pickTopics(bank, 6, { rng });
ok(picked.length === 6 && !picked.includes('Thin'), 'random pick skips topics that can\'t fill a column');
ok(B.pickTopics(bank, 20, { rng }).length === 7, 'only topics with ≥ 5 questions offered');

section('dealing');
const col = B.dealColumn(bank, 'Thin', { rng });
ok(col.map(c => c.level).join() === '1,2,3,4,5', 'column has slots 1–5');
ok(col.filter(c => c.question).length === 4 && !col[4].question, 'missing levels filled from nearest level; blank when the topic runs out');
ok(col[2].id.startsWith('Thin-2') || col[2].id.startsWith('Thin-4') || col[2].id.startsWith('Thin-1'), 'level 3 slot borrows a nearby level');
const allPlayed = Object.fromEntries(bank.questions.filter(q => q.topic === 'Alpha' && q.level === 3).map(q => [q.id, 1]));
const c2 = B.dealColumn(bank, 'Alpha', { played: allPlayed, rng });
ok(!allPlayed[c2[2].id] && c2[2].question, 'played questions skipped (slot borrows a fresh one)');
const c3 = B.dealColumn(bank, 'Alpha', { played: allPlayed, includePlayed: true, rng });
ok(c3[2].level === 3 && allPlayed[c3[2].id], 'reuse played: exact level comes back');
ok(c2.every(c => c.note && c.note.includes('Source: Doc Alpha')) && c2[0].source === 'Doc Alpha', 'source carried to the clue (note + source)');
const board = B.dealBoard(bank, { title: 'T', rounds: [picked, B.pickTopics(bank, 6, { rng, exclude: [] })], rng });
const norm = G.normalizeBoard(board);
ok(norm.fromBank && norm.rounds.length === 2 && norm.rounds[0].title === 'Round 1', 'dealt board normalises, keeps fromBank');
const dd = r => norm.rounds[r].categories.flatMap(c => c.clues).filter(c => c.dailyDouble);
ok(dd(0).length === 1 && dd(1).length === 2, '1 daily double in round 1, 2 in round 2');
ok([...dd(0), ...dd(1)].every(c => c.level >= 3), 'daily doubles on level 3–5');
ok(new Set(norm.rounds[0].categories.flatMap(c => c.clues).map(c => c.id)).size === 30, 'no question twice on a round');
const pub = JSON.stringify(G.publicBoard(norm));
ok(!pub.includes('Doc ') && !pub.includes('Q Alpha'), 'public (live) board carries no questions or sources');

section('bank dialog');
const app = await bootApp({ page: 'showdown.html', entry: 'js/showdown/app.js', wait: 600, storage: { 'showdown:bank': { version: 1, questions: qs } } });
const { $, $$, ls, state } = app;
click($('#sdBankBtn'));
ok(!$('#sdBank').hidden, 'dialog opens');
ok($('#sdBankSummary').textContent.includes(`${qs.length} questions in 8 topics`), 'summary counts');
ok($$('.sd-bank-topic').length === 8 && $('.sd-bank-topic[data-topic="Thin"]').classList.contains('thin'), 'topics listed; thin topic flagged');
ok($('#sdBankDeal').disabled, 'deal disabled until 12 topics picked');
change($('#sdBankRounds'), '1');
click($('#sdBankRandom'));
ok($$('.sd-bank-topic.on').length === 6 && !$('#sdBankDeal').disabled, '🎲 picks 6 topics');
click($('#sdBankDeal'));
ok($('#sdBank').hidden, 'dialog closes after dealing');
ok($$('.sd-cat').length === 6 && $$('.sd-tile').length === 30, 'board dealt: 6 × 5');
const firstId = $('.sd-tile').dataset.id;
ok(ls('showdown:board').fromBank, 'dealt board saved');
click($('.sd-tile'));
ok($('#sdClueQ').textContent.startsWith('Q '), 'bank question shown');
click($('#sdDone'));
ok(ls('showdown:played')[firstId], 'played clue remembered');
click($('#sdBankBtn'));
ok($('#sdBankSummary').textContent.includes('1 played'), 'summary shows played');
change($('#sdBankFilter'), 'Thin');
ok($$('.sd-bq').length === 4, 'filter by topic');
click($$('.sd-bq')[0]);
ok(!$('#sdBankForm').hidden && $('#sdBqQ').value.startsWith('Q Thin'), 'click a question to edit');
$('#sdBqA').value = 'Edited';
click($('#sdBqSave'));
ok(ls('showdown:bank').questions.some(q => q.topic === 'Thin' && q.answer === 'Edited'), 'edit saved to the bank');
click($('#sdBankNew'));
$('#sdBqTopic').value = 'Thin'; change($('#sdBqLevel'), '5'); $('#sdBqQ').value = 'New q'; $('#sdBqA').value = 'New a';
click($('#sdBqSave'));
ok(ls('showdown:bank').questions.length === qs.length + 1, 'new question added');
ok(!state.errors.length, 'no page errors');

done();

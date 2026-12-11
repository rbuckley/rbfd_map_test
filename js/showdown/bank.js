// Question bank: a big pool of tagged questions (topic + level 1–5 + source)
// that boards are dealt from. The bank is private — it lives only in this
// browser's storage (imported from a file) and is never part of the public
// site. Played questions are remembered so new boards favour fresh ones.
import { MAX_LEVEL, normalizeBoard, newId } from './game.js';

const BANK_KEY = 'rbfd-map-test:showdown:bank';
const PLAYED_KEY = 'rbfd-map-test:showdown:played';

const memory = {};
function get(key) { try { return localStorage.getItem(key); } catch { return memory[key] ?? null; } }
function set(key, value) { try { localStorage.setItem(key, value); } catch { memory[key] = value; } }
function readJson(key) { try { return JSON.parse(get(key)); } catch { return null; } }

// --- shape ------------------------------------------------------------------------
// bank: { version: 1, questions: [question] }
// question: { id, topic, level 1–5, question, answer, accept?, source?, evidence?,
//             streets?: [name], district? }

const str = v => (v == null ? '' : String(v)).trim();

export function normalizeQuestion(q, fallbackId) {
  const level = Math.min(MAX_LEVEL, Math.max(1, Math.round(Number(q && q.level)) || 1));
  const out = {
    id: str(q && q.id) || fallbackId || newId('q'),
    topic: str(q && q.topic) || 'General',
    level,
    question: str(q && q.question),
    answer: str(q && q.answer),
  };
  for (const k of ['accept', 'source', 'evidence', 'district']) if (str(q && q[k])) out[k] = str(q[k]);
  if (Array.isArray(q && q.streets) && q.streets.length) out.streets = q.streets.map(String).filter(Boolean);
  return out;
}

// Accepts { questions: [...] }, a bare array, or several such files concatenated
// into { groups: [...] }. Drops empty questions; keeps the first of duplicate ids.
export function normalizeBank(raw) {
  let list;
  if (Array.isArray(raw)) list = raw;
  else if (raw && Array.isArray(raw.questions)) list = raw.questions;
  else if (raw && Array.isArray(raw.groups)) list = raw.groups.flatMap(g => (g && g.questions) || []);
  else throw new Error('Not a question bank (expected a "questions" list).');
  const seen = new Set();
  const questions = [];
  for (const q of list) {
    const n = normalizeQuestion(q);
    if (!n.question || !n.answer) continue;
    if (seen.has(n.id)) n.id = newId('q');
    seen.add(n.id);
    questions.push(n);
  }
  return { version: 1, questions };
}

// Merge `incoming` into `bank`: same id replaces, new ids are added.
export function mergeBank(bank, incoming) {
  const byId = new Map(bank.questions.map(q => [q.id, q]));
  let added = 0, updated = 0;
  for (const q of incoming.questions) {
    if (byId.has(q.id)) updated++; else added++;
    byId.set(q.id, q);
  }
  return { bank: { version: 1, questions: [...byId.values()] }, added, updated };
}

// Turn a board's clues into bank questions (category → topic).
export function boardToQuestions(board) {
  const b = normalizeBoard(board);
  return b.rounds.flatMap(r => r.categories.flatMap(c => c.clues
    .filter(cl => cl.question.trim() && cl.answer.trim())
    .map(cl => normalizeQuestion({ ...cl, topic: c.name, source: cl.note || `Board: ${b.title}` }))));
}

// --- topics -----------------------------------------------------------------------
export function topicStats(bank, played = {}) {
  const map = new Map();
  for (const q of bank.questions) {
    if (!map.has(q.topic)) map.set(q.topic, { topic: q.topic, total: 0, fresh: 0, byLevel: Array(MAX_LEVEL).fill(0), freshByLevel: Array(MAX_LEVEL).fill(0) });
    const t = map.get(q.topic);
    t.total++; t.byLevel[q.level - 1]++;
    if (!played[q.id]) { t.fresh++; t.freshByLevel[q.level - 1]++; }
  }
  return [...map.values()].sort((a, b) => a.topic.localeCompare(b.topic));
}

// Topics that can fill a column (≥ 5 questions to pick from), best stocked first,
// shuffled among equals.
export function pickTopics(bank, n, { played = {}, includePlayed = false, exclude = [], rng = Math.random } = {}) {
  const avail = topicStats(bank, played)
    .filter(t => !exclude.includes(t.topic))
    .map(t => ({ t, have: includePlayed ? t.total : t.fresh, r: rng() }))
    .filter(x => x.have >= MAX_LEVEL)
    .sort((a, b) => (Math.min(b.have, 10) - Math.min(a.have, 10)) || (a.r - b.r));
  return avail.slice(0, n).map(x => x.t.topic);
}

// --- dealing ----------------------------------------------------------------------
const shuffle = (a, rng) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// One column for a topic: a question per level 1–5. Prefers unplayed questions
// at the exact level, then the nearest level (lower first); played ones only
// when includePlayed. Returns clue objects (level = slot level).
export function dealColumn(bank, topic, { played = {}, includePlayed = false, rng = Math.random } = {}) {
  const pool = bank.questions.filter(q => q.topic === topic && (includePlayed || !played[q.id]));
  const byLevel = Array.from({ length: MAX_LEVEL }, (_, i) => shuffle(pool.filter(q => q.level === i + 1), rng));
  // Fresh before played at every level.
  if (includePlayed) for (const l of byLevel) l.sort((a, b) => (!!played[a.id]) - (!!played[b.id]));
  const used = new Set();
  const take = lv => {
    for (let d = 0; d < MAX_LEVEL; d++) {
      for (const l of [lv - d, lv + d]) {
        if (l < 1 || l > MAX_LEVEL) continue;
        const q = byLevel[l - 1].find(x => !used.has(x.id));
        if (q) { used.add(q.id); return q; }
      }
    }
    return null;
  };
  return Array.from({ length: MAX_LEVEL }, (_, i) => {
    const q = take(i + 1);
    if (!q) return { id: newId('c'), level: i + 1, question: '', answer: '', streets: [] };
    const clue = { id: q.id, level: i + 1, question: q.question, answer: q.answer, streets: q.streets || [] };
    if (q.district) clue.district = q.district;
    if (q.source) clue.source = q.source;
    const note = [q.source && `Source: ${q.source}`, q.accept && `Also accept: ${q.accept}`, q.evidence && `“${q.evidence}”`].filter(Boolean).join('\n');
    if (note) clue.note = note;
    return clue;
  });
}

// A whole board. `rounds` is a list of topic lists, e.g. [[6 topics], [6 topics]].
// Daily doubles: round N gets N of them (max 2), on level 3–5 tiles in
// different categories.
export function dealBoard(bank, { title = 'RBFD Showdown', rounds, played = {}, includePlayed = false, rng = Math.random } = {}) {
  const board = {
    version: 1, title, fromBank: true,
    rounds: rounds.map((topics, ri) => ({
      title: rounds.length > 1 ? (ri === 0 ? 'Round 1' : ri === 1 ? 'Double Showdown' : `Round ${ri + 1}`) : 'Round 1',
      categories: topics.map(topic => ({ name: topic, clues: dealColumn(bank, topic, { played, includePlayed, rng }) })),
    })),
  };
  board.rounds.forEach((r, ri) => {
    const want = Math.min(2, ri + 1);
    const spots = shuffle(r.categories.map((c, ci) => ci), rng);
    let placed = 0;
    for (const ci of spots) {
      if (placed >= want) break;
      const options = r.categories[ci].clues.filter(cl => cl.level >= 3 && cl.question);
      if (!options.length) continue;
      options[Math.floor(rng() * options.length)].dailyDouble = true;
      placed++;
    }
  });
  return board;
}

// --- storage ----------------------------------------------------------------------
export function loadBank() {
  const raw = readJson(BANK_KEY);
  try { return raw ? normalizeBank(raw) : { version: 1, questions: [] }; } catch { return { version: 1, questions: [] }; }
}
export function saveBank(bank) { set(BANK_KEY, JSON.stringify(bank)); }
export function loadPlayed() { return readJson(PLAYED_KEY) || {}; }
export function savePlayed(played) { set(PLAYED_KEY, JSON.stringify(played)); }
export function markPlayed(id) {
  const p = loadPlayed();
  if (!p[id]) { p[id] = Date.now(); savePlayed(p); }
}

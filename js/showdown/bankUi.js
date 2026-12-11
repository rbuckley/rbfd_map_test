// Question bank dialog: import/export the private bank, browse and edit
// questions, pick topics and deal a board from them.
import { MAX_LEVEL } from './game.js';
import {
  loadBank, saveBank, loadPlayed, savePlayed, normalizeBank, mergeBank, normalizeQuestion,
  boardToQuestions, topicStats, pickTopics, dealBoard,
} from './bank.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LIST_LIMIT = 150;

// app: { getBoard(), onDeal(board) }
export function initBankUi(app) {
  let bank = loadBank();
  let played = loadPlayed();
  let picks = [];              // chosen topics, in order (first 6 → round 1)
  let editId = null;           // question being edited ('' = new)

  const roundsWanted = () => Number($('sdBankRounds').value) || 1;
  const need = () => roundsWanted() * 6;
  const includePlayed = () => $('sdBankIncPlayed').checked;
  const save = () => { saveBank(bank); render(); };

  function open() { bank = loadBank(); played = loadPlayed(); render(); $('sdBank').hidden = false; }
  $('sdBankBtn').onclick = open;
  $('sdBankClose').onclick = () => { $('sdBank').hidden = true; };

  function render() {
    const stats = topicStats(bank, played);
    const nPlayed = bank.questions.filter(q => played[q.id]).length;
    $('sdBankSummary').textContent = bank.questions.length
      ? `${bank.questions.length} questions in ${stats.length} topics · ${nPlayed} played`
      : 'The bank is empty. Import a bank file (JSON), or add the current board’s questions.';
    picks = picks.filter(t => stats.some(s => s.topic === t));
    renderTopics(stats);
    $('sdBankFilter').innerHTML = `<option value="">All topics</option>` + stats.map(t => `<option>${esc(t.topic)}</option>`).join('');
    if (filterTopic && !stats.some(s => s.topic === filterTopic)) filterTopic = '';
    $('sdBankFilter').value = filterTopic;
    $('sdBankTopicList').innerHTML = stats.map(t => `<option value="${esc(t.topic)}">`).join('');
    renderList();
  }

  function renderTopics(stats) {
    $('sdBankTopics').innerHTML = stats.map(t => {
      const have = includePlayed() ? t.total : t.fresh;
      const levels = (includePlayed() ? t.byLevel : t.freshByLevel).map((n, i) => `${i + 1}:${n}`).join(' ');
      const ord = picks.indexOf(t.topic);
      return `<div class="sd-bank-topic${ord >= 0 ? ' on' : ''}${have < MAX_LEVEL ? ' thin' : ''}" data-topic="${esc(t.topic)}" title="Questions per level — ${levels}">
        <div><b>${esc(t.topic)}</b><small>${t.fresh} fresh / ${t.total} · L ${levels}</small></div>
        ${ord >= 0 ? `<span class="ord">${ord < 6 ? 'R1' : 'R2'}·${(ord % 6) + 1}</span>` : ''}</div>`;
    }).join('') || '<span class="sd-hint">No topics yet.</span>';
    $('sdBankTopics').querySelectorAll('.sd-bank-topic').forEach(el => el.onclick = () => {
      const t = el.dataset.topic;
      if (picks.includes(t)) picks = picks.filter(x => x !== t);
      else if (picks.length < need()) picks.push(t);
      renderTopics(topicStats(bank, played));
    });
    $('sdBankPicked').textContent = `${picks.length} of ${need()} topics picked`;
    $('sdBankDeal').disabled = picks.length !== need();
  }

  $('sdBankRounds').onchange = () => { picks = picks.slice(0, need()); render(); };
  $('sdBankIncPlayed').onchange = render;
  $('sdBankNone').onclick = () => { picks = []; render(); };
  $('sdBankRandom').onclick = () => {
    const more = pickTopics(bank, need() - picks.length, { played, includePlayed: includePlayed(), exclude: picks });
    picks = picks.concat(more);
    if (picks.length < need()) window.alert(`Only ${picks.length} topics have at least ${MAX_LEVEL} ${includePlayed() ? '' : 'unplayed '}questions. Pick the rest by hand, tick “reuse played questions”, or deal 1 round.`);
    render();
  };
  $('sdBankDeal').onclick = () => {
    if (picks.length !== need()) return;
    const rounds = Array.from({ length: roundsWanted() }, (_, i) => picks.slice(i * 6, i * 6 + 6));
    const board = dealBoard(bank, { title: $('sdBankTitle').value.trim() || 'RBFD Showdown', rounds, played, includePlayed: includePlayed() });
    const blanks = board.rounds.flatMap(r => r.categories.flatMap(c => c.clues)).filter(c => !c.question).length;
    const msg = `Deal “${board.title}” (${rounds.length} round${rounds.length > 1 ? 's' : ''})? It replaces the current board and starts a new game with the same teams.`
      + (blanks ? `\n\n${blanks} tile${blanks > 1 ? 's' : ''} will be blank — those topics don't have enough questions.` : '');
    if (!window.confirm(msg)) return;
    app.onDeal(board);
    $('sdBank').hidden = true;
  };

  // --- import / export -----------------------------------------------------------
  $('sdBankImport').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    if (!files.length) return;
    try {
      let added = 0, updated = 0;
      for (const f of files) {
        const r = mergeBank(bank, normalizeBank(JSON.parse(await f.text())));
        bank = r.bank; added += r.added; updated += r.updated;
      }
      save();
      window.alert(`Imported: ${added} new, ${updated} updated. The bank now has ${bank.questions.length} questions.`);
    } catch (err) {
      window.alert(`Import failed: ${err.message}`);
    }
  };
  $('sdBankExport').onclick = () => {
    const blob = new Blob([JSON.stringify(bank, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rbfd-question-bank.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('sdBankAddBoard').onclick = () => {
    const qs = boardToQuestions(app.getBoard());
    const r = mergeBank(bank, { questions: qs });
    bank = r.bank; save();
    window.alert(`Added ${r.added} questions from the current board${r.updated ? ` (${r.updated} already there, updated)` : ''}.`);
  };
  $('sdBankResetPlayed').onclick = () => {
    if (!window.confirm('Forget which questions have been played? Every question becomes fresh again.')) return;
    played = {}; savePlayed(played); render();
  };
  $('sdBankClear').onclick = () => {
    if (!window.confirm(`Delete all ${bank.questions.length} questions from this device? Export first if you want a copy.`)) return;
    bank = { version: 1, questions: [] }; picks = []; save();
  };

  // --- browse / edit -------------------------------------------------------------
  let filterTopic = '';
  $('sdBankFilter').onchange = e => { filterTopic = e.target.value; renderList(); };
  $('sdBankSearch').oninput = () => renderList();

  function renderList() {
    const q = $('sdBankSearch').value.trim().toLowerCase();
    const rows = bank.questions
      .filter(x => !filterTopic || x.topic === filterTopic)
      .filter(x => !q || [x.question, x.answer, x.source, x.topic].some(v => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => a.topic.localeCompare(b.topic) || a.level - b.level);
    $('sdBankList').innerHTML = rows.slice(0, LIST_LIMIT).map(x => `
      <button class="sd-bq${played[x.id] ? ' played' : ''}" data-id="${esc(x.id)}">
        <span class="lv">L${x.level}</span>
        <span>${filterTopic ? '' : `<small class="src">${esc(x.topic)} · </small>`}${esc(x.question)}${played[x.id] ? ' <small class="src">✓ played</small>' : ''}</span>
        <span class="a">${esc(x.answer)}</span>
        ${x.source ? `<span class="src">${esc(x.source)}</span>` : ''}
      </button>`).join('')
      + (rows.length > LIST_LIMIT ? `<p class="sd-hint">Showing ${LIST_LIMIT} of ${rows.length} — narrow it with a topic or search.</p>` : '')
      + (!rows.length && bank.questions.length ? '<p class="sd-hint">No matches.</p>' : '');
    $('sdBankList').querySelectorAll('.sd-bq').forEach(b => b.onclick = () => edit(b.dataset.id));
  }

  function edit(id) {
    editId = id;
    const x = bank.questions.find(q => q.id === id) || { topic: filterTopic || '', level: 1 };
    $('sdBqTopic').value = x.topic || '';
    $('sdBqLevel').value = String(x.level || 1);
    $('sdBqQ').value = x.question || '';
    $('sdBqA').value = x.answer || '';
    $('sdBqAccept').value = x.accept || '';
    $('sdBqSource').value = x.source || '';
    $('sdBqEvidence').value = x.evidence || '';
    $('sdBqDelete').hidden = !id;
    $('sdBankForm').hidden = false;
    $('sdBankForm').scrollIntoView?.({ block: 'nearest' });
    $('sdBqQ').focus();
  }
  $('sdBankNew').onclick = () => edit('');
  $('sdBqCancel').onclick = () => { editId = null; $('sdBankForm').hidden = true; };
  $('sdBqSave').onclick = () => {
    const prev = bank.questions.find(q => q.id === editId);
    const n = normalizeQuestion({
      ...(prev || {}),
      id: editId || undefined,
      topic: $('sdBqTopic').value, level: $('sdBqLevel').value,
      question: $('sdBqQ').value, answer: $('sdBqA').value,
      accept: $('sdBqAccept').value, source: $('sdBqSource').value, evidence: $('sdBqEvidence').value,
    });
    if (!n.question || !n.answer) { window.alert('A question needs both a question and an answer.'); return; }
    if (prev) bank.questions[bank.questions.indexOf(prev)] = n; else bank.questions.push(n);
    editId = null; $('sdBankForm').hidden = true;
    save();
  };
  $('sdBqDelete').onclick = () => {
    if (!editId || !window.confirm('Delete this question from the bank?')) return;
    bank.questions = bank.questions.filter(q => q.id !== editId);
    editId = null; $('sdBankForm').hidden = true;
    save();
  };
}

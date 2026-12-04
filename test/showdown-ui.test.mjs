// Street Showdown page: boots showdown.html against the shipped board + maps,
// plays a clue with mouse and keyboard, and edits a question.
import { bootApp, ok, section, done, click, change, input, wait } from './harness.mjs';

const { window, d, $, $$, state, ls } = await bootApp({ page: 'showdown.html', entry: 'js/showdown/app.js', wait: 600 });
const key = (k, code, shift = false) => d.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, code, shiftKey: shift, bubbles: true }));
const scores = () => $$('.sd-team-score').map(e => e.textContent);

section('board');
ok($$('.sd-cat').length === 6, '6 categories');
ok($$('.sd-tile').length === 30, '30 tiles');
ok($$('.sd-tile')[0].textContent === '100' && $$('.sd-tile')[29].textContent === '500', 'values 100…500');
ok($$('.sd-team').length === 3, '3 default teams');

section('play a clue');
click($('.sd-tile[data-id="r1c4l2"]'));
ok(!$('#sdClue').hidden, 'clue screen open');
ok($('#sdClueQ').textContent.includes('courts in the South end'), 'question shown');
ok($('#sdClueA').hidden, 'answer hidden until reveal');
key(' ', 'Space');
ok(!$('#sdClueA').hidden && $('#sdClueAText').textContent.includes('Sunset'), 'Space reveals the answer');
ok($$('#sdClueMaps .sd-map').length === 1, 'answer map drawn');
ok($$('#sdClueMaps .street.sd-hl').length === 2, 'both courts highlighted');
key('1', 'Digit1');
key('@', 'Digit2', true);
ok(JSON.stringify(scores()) === JSON.stringify(['200', '-200', '0']), 'keys 1 / Shift+2 score right and wrong');
key('Escape', 'Escape');
ok($('#sdClue').hidden, 'Esc back to board');
ok($('.sd-tile[data-id="r1c4l2"]').classList.contains('used'), 'tile spent');
ok(ls('showdown:game').used.r1c4l2 === true, 'game saved');

section('clue spanning both maps');
click($('.sd-tile[data-id="r1c6l1"]'));
click($('#sdReveal'));
ok($$('#sdClueMaps .sd-map').length === 2, '190th Street clue shows both district maps');
click($('#sdCancel'));
ok($('#sdClue').hidden && !$('.sd-tile[data-id="r1c6l1"]').classList.contains('used'), 'Put back leaves tile live');

section('daily double');
click($('.sd-tile[data-id="r1c2l4"]'));
ok(!$('#sdDD').hidden && $('#sdClueBody').hidden, 'wager screen first');
click($$('#sdDDTeams button')[1]);
change($('#sdDDAmount'), '300');
click($('#sdDDGo'));
ok($('#sdClueVal').textContent.includes('300'), 'wager shown as value');
ok($$('#sdJudge .sd-judge-team').length === 1, 'only the wagering team can be judged');
click($('#sdJudge .sd-mark.right'));
key('Escape', 'Escape');
ok(scores()[1] === '100', 'team 2: −200 + 300 wager');

section('edit a question');
click($('#sdEditBtn'));
ok(!$('#sdEdit').hidden && $('#sdPlay').hidden, 'editor open');
click($('.sd-ed-tile[data-id="r1c1l1"]'));
ok(!$('#sdEdForm').hidden, 'clue form open');
input($('#sdEdQ'), 'Edited question?');
ok(ls('showdown:board').rounds[0].categories[0].clues[0].question === 'Edited question?', 'edit saved to device');
change($('#sdEdStreetInput'), 'topaz street, Not A Real Street');
click($('#sdEdStreetAdd'));
const streets = ls('showdown:board').rounds[0].categories[0].clues[0].streets;
ok(streets.includes('Topaz Street'), 'street name matched case-insensitively');
ok($$('#sdEdChips .sd-chip.bad').length === 1, 'unknown street flagged');
click($('#sdEdPreview'));
ok(!$('#sdClue').hidden && $('#sdClue').classList.contains('preview') && $('#sdClueQ').textContent === 'Edited question?', 'preview shows the edit');
key('Escape', 'Escape');
ok($('#sdClue').hidden && ls('showdown:game').used.r1c1l1 === undefined, 'preview does not spend the tile');

section('categories');
click($('#sdEdAddCat'));
ok(ls('showdown:board').rounds[0].categories.length === 7, 'category added');
click($$('.sd-ed-cat')[6].querySelector('[data-act="del"]'));
ok(ls('showdown:board').rounds[0].categories.length === 6, 'category deleted');

section('reset to default');
click($('#sdEdReset'));
await wait(100);
ok(ls('showdown:board') === null, 'local edits cleared');
click($('#sdPlayBtn'));
ok(!$('#sdPlay').hidden, 'back to the board');
ok(JSON.stringify(scores()) === JSON.stringify(['200', '100', '0']), 'scores survive editing');

ok(!state.errors.length, 'no errors' + (state.errors.length ? `: ${state.errors.join('; ')}` : ''));
done();

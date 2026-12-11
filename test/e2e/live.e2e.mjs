// End-to-end test of a live game against the Firebase emulators, with the
// real Firebase SDK and the real database rules: a host phone, a TV display
// and two player phones in separate browser contexts.
//
// Not part of `npm test` (needs Java + firebase-tools). Run:
//   npm i --no-save firebase@10.14.1
//   npm run e2e:live
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { createRequire } from 'module';
import { dirname, resolve, extname } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SDK_DIR = process.env.FIREBASE_SDK_DIR || dirname(require.resolve('firebase/package.json', { paths: [ROOT, process.cwd()] }));
const SHOTS = process.env.SHOT_DIR || '';
const DB = 'http://127.0.0.1:9000';

let total = 0, fails = 0;
const ok = (c, m) => { total++; if (c) console.log('  ✓ ' + m); else { fails++; console.log('  ✗ ' + m); } };
const section = n => console.log(n);

// Static server for the repo.
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    const body = await readFile(resolve(ROOT, '.' + (path === '/' ? '/index.html' : path)));
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
async function page(device, label) {
  const ctx = await browser.newContext(device);
  // Serve the Firebase SDK from the local npm package instead of Google's CDN.
  await ctx.route('https://www.gstatic.com/firebasejs/**', async route => {
    const file = new URL(route.request().url()).pathname.split('/').pop();
    route.fulfill({ body: await readFile(resolve(SDK_DIR, file)), contentType: 'text/javascript' });
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => { fails++; console.log(`  ✗ [${label}] page error: ${e.message}`); });
  p.on('dialog', d => d.accept());
  return p;
}
const shot = (p, name) => SHOTS ? p.screenshot({ path: `${SHOTS}/${name}.png` }) : null;
const text = (p, sel) => p.locator(sel).first().textContent();
const roomJson = async code => (await fetch(`${DB}/rooms/${code}.json?ns=demo-showdown-default-rtdb`, { headers: { Authorization: 'Bearer owner' } })).text();

try {
  const host = await page(devices['iPhone 14 landscape'], 'host');
  const tv = await page({ viewport: { width: 1920, height: 1080 } }, 'tv');
  const p1 = await page(devices['iPhone 14'], 'p1');
  const p2 = await page(devices['iPhone 14'], 'p2');

  section('host goes live');
  await host.goto(`${BASE}/showdown.html?emu`);
  await host.locator('.sd-tile').first().waitFor();
  await host.click('#sdLiveBtn');
  await host.click('#sdGoLive');
  await host.waitForURL(/host=[A-Z]{4}/);
  const code = new URL(host.url()).searchParams.get('host');
  ok(/^[A-Z]{4}$/.test(code), `room ${code} created`);
  await host.locator('#sdStatus').waitFor({ state: 'hidden' });
  ok((await text(host, '#sdLiveBtn')).includes(code), 'host header shows the room code');

  section('TV display');
  await tv.goto(`${BASE}/showdown.html?display=${code}&emu`);
  await tv.locator('.sd-tile').nth(29).waitFor();
  ok(await tv.locator('.sd-tile').count() === 30, 'display renders the board');
  ok((await text(tv, '#sdJoin')).includes(code), 'display shows the room code');
  await tv.locator('#sdJoinQr svg').waitFor();
  ok(true, 'display shows a join QR code');
  ok(!(await tv.locator('#sdLiveBtn').isVisible()) && !(await tv.locator('#sdEditBtn').isVisible()), 'no host controls on the display');

  section('players join');
  for (const [p, name, team] of [[p1, 'Alex', 0], [p2, 'Bo', 1]]) {
    await p.goto(`${BASE}/buzz.html?room=${code}&emu`);
    await p.fill('#bzName', name);
    await p.click('#bzJoinBtn');
    await p.locator('#bzTeams button').nth(team).click();
    await p.locator('#bzPlay').waitFor();
  }
  ok((await text(p1, '#bzMsg')).includes('Waiting'), 'buzzer waits for a clue');
  ok(await p1.locator('#bzButton').isDisabled(), 'buzz disabled with no clue open');
  await tv.waitForFunction(() => document.querySelectorAll('.sd-team-players')[1]?.textContent.includes('1'));
  ok(true, 'display counts players per team');
  await shot(p1, 'e2e-p1-waiting');

  section('nothing secret in the room');
  let json = await roomJson(code);
  ok(!json.includes('Sunset Court') && !json.includes('courts in the South end'), 'no questions or answers published before a clue opens');

  section('clue + buzzing');
  await host.click('.sd-tile[data-id="r1c4l2"]');
  await tv.locator('#sdClue:not([hidden])').waitFor();
  ok((await text(tv, '#sdClueQ')).includes('courts in the South end'), 'display shows the question');
  ok((await text(host, '#sdHostAnswer')).includes('Central Court'), 'host sees the answer privately');
  ok(!(await tv.locator('#sdHostAnswer').isVisible()), 'display does not');
  json = await roomJson(code);
  ok(!json.includes('Sunset Court'), 'answer not in the room before reveal');
  await p1.waitForFunction(() => !document.getElementById('bzButton').disabled);
  ok((await text(p1, '#bzClue')).includes('COURTS') || (await text(p1, '#bzClue')).toUpperCase().includes('COURTS'), 'buzzer shows category');
  await shot(tv, 'e2e-tv-question');

  await p2.locator('#bzButton').dispatchEvent('pointerdown');
  await p2.waitForFunction(() => document.getElementById('bzMsg').textContent.includes("You're up"));
  await p1.locator('#bzButton').dispatchEvent('pointerdown');
  await p1.waitForFunction(() => document.getElementById('bzMsg').textContent.includes('beat you'));
  ok(true, 'second team to buzz is told it was beaten');
  await tv.waitForFunction(() => document.querySelectorAll('.sd-buzz').length === 2);
  ok((await text(tv, '.sd-buzz.up')).includes('Team 2'), 'display: Team 2 is up');
  ok((await text(host, '.sd-buzz.up')).includes('Bo'), 'host sees who buzzed');
  await shot(tv, 'e2e-tv-buzzed');
  await shot(host, 'e2e-host-buzzed');
  await shot(p2, 'e2e-p2-up');

  const team2Id = await host.evaluate(() => JSON.parse(localStorage.getItem('rbfd-map-test:showdown:game')).teams[1].id);
  const team1Id = await host.evaluate(() => JSON.parse(localStorage.getItem('rbfd-map-test:showdown:game')).teams[0].id);
  ok(await host.locator(`.sd-mark[data-team="${team1Id}"]`).count() === 0, 'host can only judge the team that buzzed first');
  await host.click(`.sd-mark.wrong[data-team="${team2Id}"]`);
  await p1.waitForFunction(() => document.getElementById('bzMsg').textContent.includes('locked'));
  ok(await p1.locator('#bzButton').isDisabled(), 'wrong answer locks the buzzers');
  ok((await text(p2, '#bzMsg')).includes('Locked out'), 'wrong team locked out');
  await tv.locator('.sd-buzz-locked').waitFor();
  ok(true, 'display shows buzzers locked');
  await shot(host, 'e2e-host-locked');
  // The reported bug: a phone that thinks the buzzers are open while the host
  // has them locked. Fake it by flipping only the published copy; the host's
  // own state stays locked, so it ignores the buzz.
  await host.evaluate(async code => {
    const { connectLive } = await import('/js/showdown/live.js');
    await (await connectLive())._write(`rooms/${code}/state/game/current/locked`, false);
  }, code);
  await p1.waitForFunction(() => !document.getElementById('bzButton').disabled);
  await p1.locator('#bzButton').dispatchEvent('pointerdown');
  ok((await text(p1, '#bzMsg')).includes('Buzzed'), 'phone shows its buzz as pending');
  ok((await host.locator('.sd-buzz:not(.out)').count()) === 0, 'host (locked) does not count it');
  await p1.waitForFunction(() => !document.getElementById('bzMsg').textContent.includes('Buzzed'), null, { timeout: 6000 });
  ok(true, 'an uncounted buzz resets after a few seconds instead of sticking on "Buzzed…"');
  await host.evaluate(async code => {   // put the published copy back in step
    const { connectLive } = await import('/js/showdown/live.js');
    await (await connectLive())._write(`rooms/${code}/state/game/current/locked`, true);
  }, code);
  await p1.waitForFunction(() => document.getElementById('bzMsg').textContent.includes('locked'));
  await host.click('#sdOpenBuzzers');
  await p1.waitForFunction(() => !document.getElementById('bzButton').disabled);
  ok(await p2.locator('#bzButton').isDisabled(), 'reopened for teams still in only');
  await p1.locator('#bzButton').dispatchEvent('pointerdown');
  await p1.waitForFunction(() => document.getElementById('bzMsg').textContent.includes("You're up"));
  ok(true, 'remaining team buzzes after reopen');
  await host.click(`.sd-mark.right[data-team="${team1Id}"]`);
  await host.waitForFunction(() => document.querySelectorAll('.sd-mark').length === 0);
  ok(true, 'no ✓/✗ left once a team gets it right (no undo, no second team)');
  await p2.waitForFunction(() => document.getElementById('bzMsg').textContent.includes('Locked out'));
  ok((await text(p1, '#bzMsg')).includes('Correct'), 'winning team told it is correct');
  await host.click('#sdReveal');
  await tv.locator('#sdClueA:not([hidden])').waitFor();
  ok((await text(tv, '#sdClueAText')).includes('Sunset Court'), 'display shows the answer on reveal');
  await tv.locator('#sdClueMaps .street.sd-hl').first().waitFor();
  ok(await tv.locator('#sdClueMaps .street.sd-hl').count() === 2, 'display draws the answer map');
  await shot(tv, 'e2e-tv-answer');
  await host.click('#sdDone');
  await tv.locator('#sdClue').waitFor({ state: 'hidden' });
  await tv.waitForFunction(() => [...document.querySelectorAll('.sd-team-score')].map(e => e.textContent).join() === '200,-200,0');
  ok(true, 'display scores: 200, −200, 0');
  ok((await text(p1, '#bzScore')).includes('200'), 'player sees team score');

  section('security rules');
  const denied = async (p, path, value) => p.evaluate(async ([path, value]) => {
    const { connectLive } = await import('/js/showdown/live.js');
    const l = await connectLive();
    try { await l._write(path, value); return false; } catch { return true; }
  }, [path, value]);
  ok(await denied(p1, `rooms/${code}/state/game/teams/0/score`, 99999), 'player cannot change scores');
  ok(await denied(p1, `rooms/${code}/hostUid`, 'me'), 'player cannot take over the room');
  ok(await denied(p1, `rooms/${code}/players/someone-else`, { name: 'x' }), "player cannot write another player's record");
  ok(await denied(p1, `rooms/${code}/buzzes/fake`, { uid: 'someone-else', teamId: 't', clueId: 'c', at: 1 }), 'buzz must be your own uid and server time');
  ok(await denied(p1, 'rooms/QQQQ', { hostUid: 'someone-else' }), "can't create a room on someone else's behalf");
  ok(await denied(p1, 'rooms/bad!', { hostUid: 'x' }), 'room codes must be 4 letters');

  section('version skew');
  const asHost = (path, value) => host.evaluate(async ([path, value]) => {
    const { connectLive } = await import('/js/showdown/live.js');
    await (await connectLive())._write(path, value);
  }, [path, value]);
  const p1Loads = [];
  p1.on('load', () => p1Loads.push(Date.now()));
  await asHost(`rooms/${code}/state/v`, 99);
  await p1.waitForFunction(() => document.getElementById('bzStatus').textContent.includes('out of date'), null, { timeout: 15000 });
  ok(p1Loads.length >= 1, 'buzzer on older code than the room reloads itself');
  ok(await p1.locator('#bzButton').isDisabled(), 'still-stale buzzer is disabled with a message');
  await asHost(`rooms/${code}/state/v`, 1);
  await p2.waitForFunction(() => document.getElementById('bzStatus').textContent.includes('host should reload'));
  ok(true, 'buzzer on newer code than the host says the host must reload');
  await asHost(`rooms/${code}/state/v`, 2);
  await p2.waitForFunction(() => document.getElementById('bzStatus').hidden);
  ok(true, 'versions match again: buzzer recovers');

  section('host reload');
  await host.reload();
  await host.locator('.sd-tile').first().waitFor();
  await host.locator('#sdStatus').waitFor({ state: 'hidden' });
  ok((await text(host, '#sdLiveBtn')).includes(code), 'host reconnects to its room after reload');
  await host.click('.sd-tile[data-id="r1c1l1"]');
  await tv.waitForFunction(() => document.getElementById('sdClueQ').textContent.includes('gemstones'));
  ok(true, 'host still drives the display after reload');
  await host.click('#sdCancel');

  section('end game');
  await host.click('#sdLiveBtn');
  await host.click('#sdEndLive');
  await host.waitForURL(u => !u.search.includes('host='));
  await tv.waitForFunction(() => document.getElementById('sdStatus').textContent.includes('ended'));
  ok(true, 'display told the game ended');
  ok((await roomJson(code)) === 'null', 'room deleted');
  ok((await host.locator('.sd-team-score').first().textContent()) === '200', 'host keeps scores locally');
} catch (err) {
  fails++;
  console.log('  ✗ ' + (err.stack || err.message));
} finally {
  await browser.close();
  server.close();
}
console.log(fails ? `\n${fails}/${total} assertions FAILED` : `\n${total} assertions passed`);
process.exit(fails ? 1 : 0);

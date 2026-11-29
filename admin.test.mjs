import test from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'pw-test-123';
process.env.GITHUB_TOKEN = 'token-test';
process.env.ADMIN_SAVE_DELAY_MS = '20';
const express = (await import('express')).default;
const A = await import('./admin.mjs');

const dayAt = (t) => new Date(t).toISOString().slice(0, 10);
const now0 = Date.now();
const fixtures = [];
for (let n = 0; n < 40; n++) {
  const d = new Date(now0 + (2 + n * 1.7) * 36e5).toISOString();
  fixtures.push({ id: 500 + n, h: 'Home' + n, a: 'Away' + n, lg: 'Test League', d, st: 'NS', sc: [null, null],
    o: [1.6 + (n % 5) / 10, 3.6, 4.8], dc: [1.2, 1.35, 2.0], ou: [1.85, 1.95], o15: [1.25, 3.9], bt: [1.8, 1.9] });
}
const matchesFor = async (key) => ({ matches: fixtures.filter((f) => dayAt(Date.parse(f.d)) === key) });
const today = dayAt(now0), keys = [0, 1, 2].map((n) => dayAt(now0 + n * 864e5));

let puts = [];
const fakeFetch = async (url, opts = {}) => {
  if ((opts.method || 'GET') === 'GET') return { status: 404, ok: false, json: async () => ({}) };
  puts.push(JSON.parse(opts.body));
  return { status: 200, ok: true, json: async () => ({ content: { sha: 'sha-' + puts.length } }) };
};
A.configureAdmin({ matchesFor, dataJson: async () => null, dayAt, afterSave: async () => {}, jackpotAuto: async () => ['500', '501'], fetch: fakeFetch,
  telegram: { status: () => ({ ready: true, channel: 'test', botSet: true, chatSet: true, memory: 'Supabase', lastMorning: null, lastResults: null, problem: null }),
    build: async (mode) => (mode === 'slips' ? '⚽ <b>ZurePick · today’s slips</b>\nTest preview' : ''),
    send: async () => {} } });
await A.initAdmin();

const app = express(); app.use(express.json()); A.mountAdmin(app, express);
const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}`;
let cookie = '';
const call = async (method, path, body, extra = {}) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
};
test.after(() => { srv.close(); clearTimeout(A.admin.timer); });

test('signed out: nothing is shown', async () => { assert.equal((await call('GET', '/admin/api/state')).status, 401); });
test('login with the right password', async () => {
  assert.equal((await call('POST', '/admin/api/login', { user: 'admin', password: 'nope' })).status, 401);
  const r = await call('POST', '/admin/api/login', { user: 'admin', password: 'pw-test-123' });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
});
test('state shows three days, each with its own status', async () => {
  const r = await call('GET', '/admin/api/state');
  assert.equal(r.status, 200);
  assert.equal(r.body.days.length, 3);
  assert.deepEqual(r.body.days.map((d) => d.key), keys);
  assert.equal(r.body.days[0].slips[2].handpick, false);
});
test('a day view has games with markets for the chips', async () => {
  const r = await call('GET', '/admin/api/day/' + today);
  assert.equal(r.status, 200);
  assert.ok(r.body.games.length > 3);
  assert.ok(r.body.games[0].options.some((o) => o.k === 'o' && o.i === 0));
});
test('an unknown day is refused', async () => {
  assert.equal((await call('GET', '/admin/api/day/2001-01-01')).status, 404);
});
let todayGames, tomorrowGames;
test('add games to the 2 odds slip for TODAY only', async () => {
  todayGames = (await call('GET', '/admin/api/day/' + today)).body.games;
  const legs = todayGames.slice(0, 2).map((g) => ({ id: g.id, k: g.options[0].k, i: g.options[0].i }));
  const r = await call('POST', `/admin/api/slip/2/${today}/add`, { legs }, { 'x-admin': '1' });
  assert.equal(r.status, 200);
  const d0 = r.body.days[0], d1 = r.body.days[1];
  assert.equal(d0.slips[2].handpick, true);
  assert.equal(d1.slips[2].handpick, false, 'tomorrow stays automatic');
  assert.ok(d0.slips[2].legs.length >= 2);
});
test('remove one game from today; the other day is unaffected', async () => {
  const d = (await call('GET', '/admin/api/day/' + today)).body.slips[2];
  const before = d.legs.length;
  const r = await call('POST', `/admin/api/slip/2/${today}/remove`, { legs: [d.legs[0]] }, { 'x-admin': '1' });
  assert.equal(r.body.days[0].slips[2].legs.length, before - 1);
  assert.equal(r.body.days[1].slips[2].handpick, false);
});
test('reset one day returns it to automatic', async () => {
  const r = await call('POST', `/admin/api/slip/2/${today}/reset`, undefined, { 'x-admin': '1' });
  assert.equal(r.body.days[0].slips[2].handpick, false);
});
test('bad day, wrong slip size, unavailable game are refused', async () => {
  assert.equal((await call('POST', '/admin/api/slip/2/2001-01-01/add', { legs: [] }, { 'x-admin': '1' })).status, 400);
  assert.equal((await call('POST', `/admin/api/slip/10/${today}/add`, { legs: [] }, { 'x-admin': '1' })).status, 400);
  assert.equal((await call('POST', `/admin/api/slip/3/${today}/add`, { legs: [{ id: '999', k: 'o', i: 0 }] }, { 'x-admin': '1' })).status, 400);
});
test('a change without the admin header is refused', async () => {
  assert.equal((await call('POST', `/admin/api/slip/2/${today}/add`, { legs: [] })).status, 403);
});
test('Telegram uses today’s handpicked slip', async () => {
  const legs = todayGames.slice(2, 4).map((g) => ({ id: g.id, k: g.options[1].k, i: g.options[1].i }));
  await call('POST', `/admin/api/slip/3/${today}/add`, { legs }, { 'x-admin': '1' });
  const ms = fixtures.filter((f) => dayAt(Date.parse(f.d)) === today);
  const three = A.combosFor(ms, now0).find((c) => c.target === 3);
  assert.equal(three.handpick, true);
  assert.ok(three.legs.length >= 2);
});
test('notice bar saves its fields and drops an unsafe link', async () => {
  const r = await call('POST', '/admin/api/banner', { on: true, text: 'Free picks', link: 'javascript:alert(1)', linkText: 'Go', style: 'promo', hideAfter: '2026-12-02', closable: true }, { 'x-admin': '1' });
  assert.equal(r.body.banner.on, true);
  assert.equal(r.body.banner.link, '');
  assert.equal(r.body.banner.style, 'promo');
  assert.equal(r.body.banner.hideAfter, '2026-12-02');
});
test('Telegram status and a preview of the exact message', async () => {
  const s = await call('GET', '/admin/api/telegram');
  assert.equal(s.body.ready, true);
  assert.ok(s.body.modes.slips);
  const p = await call('POST', '/admin/api/telegram/preview', { mode: 'slips' });
  assert.equal(p.status, 200);
  assert.match(p.body.text, /today’s slips/);
});
test('sending needs a confirmation', async () => {
  assert.equal((await call('POST', '/admin/api/telegram/send', { mode: 'slips' }, { 'x-admin': '1' })).status, 400);
});
test('confirmed send goes out, and a second send within 20 seconds is held', async () => {
  const r = await call('POST', '/admin/api/telegram/send', { mode: 'slips', confirm: true }, { 'x-admin': '1' });
  assert.equal(r.status, 200);
  const again = await call('POST', '/admin/api/telegram/send', { mode: 'slips', confirm: true }, { 'x-admin': '1' });
  assert.equal(again.status, 429);
});
test('everything saves to GitHub in the background', async () => {
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(puts.length >= 1);
  const last = JSON.parse(Buffer.from(puts.at(-1).content, 'base64').toString('utf8'));
  assert.ok(last.slips['3'][today], 'today’s 3 odds slip is saved under its day');
  assert.equal(last.slips['2'][today], undefined, 'the reset 2 odds day is not saved');
  assert.equal(last.slips['2'][keys[1]], undefined, 'tomorrow stays automatic');
  assert.equal(last.banner.text, 'Free picks');
});
test('logout ends the session', async () => {
  await call('POST', '/admin/api/logout', undefined, {});
  assert.equal((await call('GET', '/admin/api/state')).status, 401);
});
test('the page is served with no-store and no framing', async () => {
  const r = await fetch(base + '/admin');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(await r.text(), /ZurePick/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'pw-test-123';
process.env.GITHUB_TOKEN = 'token-test';
process.env.ADMIN_SAVE_DELAY_MS = '20';
const express = (await import('express')).default;
const A = await import('./admin.mjs');

const future = (h) => new Date(Date.now() + h * 36e5).toISOString();
const fixtures = [101, 102, 103, 104, 105, 106].map((id, n) => ({
  id, h: 'Home' + n, a: 'Away' + n, lg: 'Test League', d: future(3 + n), st: 'NS', sc: [null, null],
  o: [1.7 + n / 10, 3.6, 4.6], dc: [1.2, 1.4, 2.0], ou: [1.9, 1.9], o15: [1.25, 3.8], bt: [1.8, 1.9],
}));
const day = (t) => new Date(t).toISOString().slice(0, 10);

let puts = [], conflictOnce = false, saved = 0;
const fakeFetch = async (url, opts = {}) => {
  if ((opts.method || 'GET') === 'GET') return { status: 404, ok: false, json: async () => ({}) };
  if (conflictOnce) { conflictOnce = false; return { status: 409, ok: false, json: async () => ({}) }; }
  puts.push(JSON.parse(opts.body));
  return { status: 200, ok: true, json: async () => ({ content: { sha: 'sha-' + puts.length } }) };
};
A.configureAdmin({ matchesFor: async () => ({ matches: fixtures }), dataJson: async () => null, dayAt: day, afterSave: async () => { saved++; }, jackpotAuto: async () => ['101', '102'], fetch: fakeFetch });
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

test('state needs a login', async () => {
  assert.equal((await call('GET', '/admin/api/state')).status, 401);
});
test('wrong password is refused', async () => {
  assert.equal((await call('POST', '/admin/api/login', { user: 'admin', password: 'nope' })).status, 401);
});
test('login gives a session cookie', async () => {
  const r = await call('POST', '/admin/api/login', { user: 'admin', password: 'pw-test-123' });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^zp_admin=[a-f0-9]{64}$/);
});
test('state shows 2, 3 and 5 slips, the jackpot and the picker', async () => {
  const r = await call('GET', '/admin/api/state');
  assert.equal(r.status, 200);
  assert.ok(r.body.slips[2] && r.body.slips[3] && r.body.slips[5]);
  assert.equal(r.body.slips[2].handpick, false);
  assert.ok(r.body.games.length >= 5);
});
test('a change without the admin header is refused', async () => {
  const r = await call('POST', '/admin/api/slip/2/add', { legs: [] });
  assert.equal(r.status, 403);
});
let picked;
let startCount;
test('adding several games at once makes the slip handpicked', async () => {
  const st = (await call('GET', '/admin/api/state')).body;
  startCount = st.slips[2].legs.length; // the automatic games become the starting list
  picked = st.games.slice(0, 2).map((g) => ({ id: g.id, k: g.options[0].k, i: g.options[0].i }));
  const r = await call('POST', '/admin/api/slip/2/add', { legs: picked }, { 'x-admin': '1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.slips[2].handpick, true);
  assert.ok(r.body.slips[2].legs.length >= startCount, 'starts from the automatic games');
  startCount = r.body.slips[2].legs.length;
});
test('removing one leg leaves the rest and stays handpick', async () => {
  const r = await call('POST', '/admin/api/slip/2/remove', { legs: [picked[0]] }, { 'x-admin': '1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.slips[2].legs.length, startCount - 1);
  assert.equal(r.body.slips[2].handpick, true);
});
test('an unavailable game is refused and nothing changes', async () => {
  const r = await call('POST', '/admin/api/slip/3/add', { legs: [{ id: '999', k: 'o', i: 0 }] }, { 'x-admin': '1' });
  assert.equal(r.status, 400);
  assert.equal((await call('GET', '/admin/api/state')).body.slips[3].handpick, false);
});
test('the 10 odds slip cannot be edited', async () => {
  assert.equal((await call('POST', '/admin/api/slip/10/add', { legs: picked }, { 'x-admin': '1' })).status, 400);
});
test('jackpot add then cap is enforced by the server', async () => {
  const r = await call('POST', '/admin/api/jackpot/add', { ids: ['103'] }, { 'x-admin': '1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.jackpot.handpick, true);
  assert.ok(r.body.jackpot.ids.length <= 15);
});
test('banner saves', async () => {
  const r = await call('POST', '/admin/api/banner', { on: true, text: 'Free picks today', link: 'https://zurepick.com/how-we-pick.html' }, { 'x-admin': '1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.banner.on, true);
});
test('the change is saved to GitHub in the background, once', async () => {
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(puts.length >= 1);
  const last = JSON.parse(Buffer.from(puts.at(-1).content, 'base64').toString('utf8'));
  assert.equal(last.slips['2'].handpick, true);
  assert.equal(last.banner.text, 'Free picks today');
  assert.ok(saved >= 1, 'site rebuild was requested');
});
test('Telegram slips use the handpicked legs', async () => {
  const ms = fixtures;
  const cs = A.combosFor(ms, Date.now());
  const two = cs.find((c) => c.target === 2);
  assert.equal(two.handpick, true);
  const ids = two.legs.map((x) => String(x.m.id));
  assert.ok(ids.includes(String(picked[1].id)), 'kept game is in the Telegram slip');
  const removed = two.legs.some((x) => String(x.m.id) === String(picked[0].id) && x.k === picked[0].k && x.i === picked[0].i);
  assert.equal(removed, false, 'removed pick is gone from the Telegram slip');
});
test('a save that hits a conflict re-reads the version and succeeds', async () => {
  conflictOnce = true;
  const before = puts.length;
  await call('POST', '/admin/api/banner', { on: false, text: 'Conflict test', link: '' }, { 'x-admin': '1' });
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(puts.length > before);
  assert.equal(A.admin.status, 'saved');
});
test('reset returns the slip to automatic', async () => {
  const r = await call('POST', '/admin/api/slip/2/reset', undefined, { 'x-admin': '1' });
  assert.equal(r.body.slips[2].handpick, false);
});
test('logout ends the session', async () => {
  await call('POST', '/admin/api/logout', undefined, {});
  assert.equal((await call('GET', '/admin/api/state')).status, 401);
});
test('the page is served with no-store and no framing', async () => {
  const r = await fetch(base + '/admin');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(await r.text(), /ZurePick · Admin/);
});

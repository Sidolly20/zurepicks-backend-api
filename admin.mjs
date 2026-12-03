// Admin for the 2, 3 and 5 odds slips (per day), the jackpot, the notice bar and Telegram. Password-protected.
// Changes apply at once in memory, then save to GitHub in the background (one save per short pause).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { combos, state, MK, hm } from './render.js';
import { emptyOverrides, normalize, normalizeBanner, addLegs, removeLegs, resetSlip, addJackpot, removeJackpot, resetJackpot, handpickCombo, isHandpick, legKey, SLIP_TARGETS, JACKPOT_MAX } from './overrides.mjs';
import { readRemote, writeRemote, storeReady } from './github-store.mjs';

const MARKETS = ['o', 'dc', 'ou', 'o15', 'bt'];
const DAY_NAMES = ['Today', 'Tomorrow', 'Day after'];
const TG_MODES = { slips: "Today's picks", daily: 'Evening update', recap: 'Results', potd: 'Banker of the day' };
const DELAY = +process.env.ADMIN_SAVE_DELAY_MS || 4000;
export const admin = { o: emptyOverrides(), sha: null, loaded: false, version: 0, savedVersion: 0, status: 'idle', error: null, lastSaved: null, timer: null, flushing: false, lastLoadTry: 0, lastSend: 0 };
const deps = { matchesFor: null, dayAt: null, afterSave: null, jackpotAuto: null, fetch: globalThis.fetch, telegram: null, ai: null };
export function configureAdmin(d) { Object.assign(deps, d); }

// ---- prices (same rule as the site: the bookmaker's price with the margin removed) ----
export function legPrice(m, k, i) {
  const arr = m[k]; if (!arr || arr.some((x) => !(x > 1)) || arr[i] == null) return null;
  const s = arr.reduce((t, x) => t + 1 / x, 0);
  return { od: arr[i], c: Math.round((1 / arr[i] / s) * 100) };
}
const optionsOf = (m) => MARKETS.flatMap((k) => MK[k].n.map((name, i) => { const p = legPrice(m, k, i); return p && { k, i, label: `${MK[k].l}: ${name}`, od: p.od, c: p.c }; }).filter(Boolean));
const dayOf = (m) => deps.dayAt(Date.parse(m.d));

// ---- Telegram: the slips it posts use today's handpicked picks ----
export function combosFor(ms, now = Date.now()) {
  const today = deps.dayAt(now), dayMs = ms.filter((m) => dayOf(m) === today && state(m, now).k === 'ns');
  return combos(ms, now, true).map((c) => (isHandpick(admin.o, c.target, today) ? handpickCombo(admin.o, c.target, today, dayMs, legPrice) : c));
}

// ---- saving ----
const msg = () => 'Admin: picks updated ' + new Date().toISOString().slice(0, 16) + 'Z';
function scheduleSave() { admin.version++; admin.status = 'unsaved'; clearTimeout(admin.timer); admin.timer = setTimeout(flush, DELAY); }
export async function flush() {
  if (admin.flushing || !admin.loaded || admin.version === admin.savedVersion) return;
  admin.flushing = true; admin.status = 'saving';
  const v = admin.version, snap = JSON.parse(JSON.stringify(admin.o));
  let ok = false;
  try {
    let r = await writeRemote(snap, admin.sha, msg(), deps.fetch);
    if (r.conflict) { admin.sha = (await readRemote(deps.fetch)).sha; r = await writeRemote(snap, admin.sha, msg(), deps.fetch); if (r.conflict) throw new Error('GitHub refused the save twice'); }
    admin.sha = r.sha; admin.savedVersion = v; admin.lastSaved = new Date().toISOString(); admin.error = null; admin.status = 'saved'; ok = true;
    if (deps.afterSave) deps.afterSave().catch(() => {});
  } catch (e) { admin.status = 'error'; admin.error = e.message; }
  finally { admin.flushing = false; }
  if (ok && admin.version !== admin.savedVersion) scheduleSave();
  if (!ok) { clearTimeout(admin.timer); admin.timer = setTimeout(flush, 30000); }
}
export async function initAdmin() {
  admin.lastLoadTry = Date.now();
  if (!storeReady()) { admin.status = 'off'; admin.error = 'GITHUB_TOKEN is not set on the backend.'; return; }
  try { const r = await readRemote(deps.fetch); admin.o = r.o; admin.sha = r.sha; admin.loaded = true; admin.status = 'loaded'; admin.error = null; }
  catch (e) { admin.status = 'error'; admin.error = 'Could not load picks from GitHub: ' + e.message; }
}

// ---- data ----
const dayKeys = (now = Date.now()) => [0, 1, 2].map((n) => deps.dayAt(now + n * 864e5));
async function gamesByDay(now = Date.now()) {
  const out = {};
  for (const key of dayKeys(now)) {
    const r = await deps.matchesFor(key), seen = new Set(); out[key] = [];
    for (const m of r.matches || []) if (!seen.has(String(m.id)) && state(m, now).k === 'ns') { seen.add(String(m.id)); const opts = optionsOf(m); if (opts.length) out[key].push({ m, opts }); }
  }
  return out;
}
const fmtDay = (key) => new Date(key + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
function autoFor(list, t, now) { return (combos(list.map((g) => g.m), now, true).find((c) => c.target === t)?.legs || []).map((x) => ({ id: String(x.m.id), k: x.k, i: x.i })); }
function labelsOf(byDay) { const map = new Map(); for (const list of Object.values(byDay)) for (const g of list) for (const o of g.opts) map.set(`${g.m.id}|${o.k}|${o.i}`, { label: `${g.m.h} v ${g.m.a}: ${o.label}`, od: o.od, match: `${g.m.h} v ${g.m.a}`, time: hm(g.m.d) }); return map; }
function dayView(key, byDay, labels) {
  const list = byDay[key] || [], slips = {};
  for (const t of SLIP_TARGETS) {
    const hp = isHandpick(admin.o, t, key), legs = hp ? admin.o.slips[t][key].legs : autoFor(list, t, Date.now());
    slips[t] = { handpick: hp, legs: legs.map((L) => ({ ...L, label: labels.get(legKey(L))?.label || `${L.id} (not open)`, od: labels.get(legKey(L))?.od || 1 })), od: legs.reduce((a, L) => a * (labels.get(legKey(L))?.od || 1), 1) };
  }
  return slips;
}
async function view() {
  const now = Date.now(), byDay = await gamesByDay(now), labels = labelsOf(byDay), keys = dayKeys(now);
  const days = keys.map((key, n) => ({ key, label: DAY_NAMES[n], short: fmtDay(key), games: (byDay[key] || []).length, slips: dayView(key, byDay, labels) }));
  const autoIds = deps.jackpotAuto ? await deps.jackpotAuto().catch(() => []) : [];
  const jpIds = admin.o.jackpot?.handpick ? admin.o.jackpot.ids : autoIds;
  return {
    saving: { status: admin.status, lastSaved: admin.lastSaved, error: admin.error },
    days,
    jackpot: { handpick: !!admin.o.jackpot?.handpick, max: JACKPOT_MAX, ids: jpIds.map((id) => ({ id, label: gameLabel(byDay, id) || `${id} (not open)` })) },
    banner: admin.o.banner,
  };
}
function gameLabel(byDay, id) { for (const list of Object.values(byDay)) { const g = list.find((x) => String(x.m.id) === String(id)); if (g) return `${g.m.h} v ${g.m.a} · ${hm(g.m.d)}`; } return null; }

// ---- auth ----
const sessions = new Map(), attempts = new Map(), SESSION_MS = 12 * 36e5;
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
const ipOf = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
function tooMany(ip) { const now = Date.now(), a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 6e4); attempts.set(ip, a); return a.length >= 10; }
function sessionOf(req) { const m = /(?:^|;\s*)zp_admin=([a-f0-9]{64})/.exec(req.headers.cookie || ''); const exp = m && sessions.get(m[1]); if (!exp) return null; if (exp < Date.now()) { sessions.delete(m[1]); return null; } return m[1]; }

export function mountAdmin(app, express) {
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'admin.html'), 'utf8');
  app.use('/admin', express.json({ limit: '60kb' }));
  const guard = (write) => async (req, res, next) => {
    if (!sessionOf(req)) return res.status(401).json({ error: 'Log in first.' });
    if (write) {
      if (req.get('x-admin') !== '1') return res.status(403).json({ error: 'Request refused.' });
      if (!admin.loaded) { if (Date.now() - admin.lastLoadTry > 30000) await initAdmin(); if (!admin.loaded) return res.status(503).json({ error: admin.error || 'Picks are still loading. Try again in a moment.' }); }
    }
    next();
  };
  const mutate = async (res, fn) => {
    try { const next = JSON.parse(JSON.stringify(admin.o)); await fn(next); admin.o = next; scheduleSave(); res.json({ ok: true, ...(await view()) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  };
  app.get('/admin', (req, res) => { res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline'; img-src 'self' data:" }).type('html').send(page); });
  app.post('/admin/api/login', (req, res) => {
    const ip = ipOf(req); if (tooMany(ip)) return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes.' });
    const user = process.env.ADMIN_USER || 'admin', pass = process.env.ADMIN_PASSWORD;
    if (!pass) return res.status(503).json({ error: 'Admin password is not set on the backend.' });
    const b = req.body || {};
    if (!(safeEq(b.user || '', user) && safeEq(b.password || '', pass))) { (attempts.get(ip) || attempts.set(ip, []).get(ip)).push(Date.now()); return res.status(401).json({ error: 'Wrong username or password.' }); }
    const token = crypto.randomBytes(32).toString('hex'); sessions.set(token, Date.now() + SESSION_MS);
    res.set('Set-Cookie', `zp_admin=${token}; Max-Age=${SESSION_MS / 1000}; Path=/admin; HttpOnly; Secure; SameSite=Strict`).json({ ok: true });
  });
  app.post('/admin/api/logout', (req, res) => { const t = sessionOf(req); if (t) sessions.delete(t); res.set('Set-Cookie', 'zp_admin=; Max-Age=0; Path=/admin; HttpOnly; Secure; SameSite=Strict').json({ ok: true }); });
  app.get('/admin/api/state', guard(false), async (req, res) => { if (!admin.loaded && storeReady() && Date.now() - admin.lastLoadTry > 30000) await initAdmin(); res.set('Cache-Control', 'no-store').json(await view()); });

  // one day: its games (with every market) and its three slips
  app.get('/admin/api/day/:day', guard(false), async (req, res) => {
    const key = req.params.day, now = Date.now(), keys = dayKeys(now);
    if (!keys.includes(key)) return res.status(404).json({ error: 'That day is not on the board.' });
    const byDay = await gamesByDay(now), labels = labelsOf(byDay);
    const games = (byDay[key] || []).map(({ m, opts }) => ({ id: String(m.id), label: `${m.h} v ${m.a}`, league: m.lg || '', time: hm(m.d), options: opts }));
    res.set('Cache-Control', 'no-store').json({ day: key, games, slips: dayView(key, byDay, labels) });
  });

  app.post('/admin/api/slip/:t/:day/:action', guard(true), async (req, res) => {
    const t = +req.params.t, day = req.params.day, legs = Array.isArray(req.body?.legs) ? req.body.legs.slice(0, 50) : [];
    if (!SLIP_TARGETS.includes(t)) return res.status(400).json({ error: 'Only the 2, 3 and 5 odds slips can be edited.' });
    if (!dayKeys().includes(day)) return res.status(400).json({ error: 'That day is not on the board.' });
    const byDay = await gamesByDay(), avail = new Set(); for (const list of Object.values(byDay)) for (const g of list) for (const o of g.opts) avail.add(`${g.m.id}|${o.k}|${o.i}`);
    const autoNow = () => autoFor(byDay[day] || [], t, Date.now());
    if (req.params.action === 'add') {
      if (legs.some((L) => !avail.has(legKey(L)))) return res.status(400).json({ error: 'A game in the list has already started or has no price. Refresh and pick again.' });
      return mutate(res, (o) => addLegs(o, t, day, autoNow(), legs));
    }
    if (req.params.action === 'remove') return mutate(res, (o) => removeLegs(o, t, day, autoNow(), legs));
    if (req.params.action === 'reset') return mutate(res, (o) => resetSlip(o, t, day));
    res.status(404).json({ error: 'Unknown action.' });
  });

  app.post('/admin/api/jackpot/:action', guard(true), async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 50) : [];
    const autoIds = deps.jackpotAuto ? (await deps.jackpotAuto().catch(() => [])).map(String) : [];
    if (req.params.action === 'add') {
      const byDay = await gamesByDay(), open = new Set(); for (const list of Object.values(byDay)) for (const g of list) open.add(String(g.m.id));
      if (ids.some((id) => !open.has(id))) return res.status(400).json({ error: 'A game in the list has already started. Refresh and pick again.' });
      return mutate(res, (o) => addJackpot(o, autoIds, ids));
    }
    if (req.params.action === 'remove') return mutate(res, (o) => removeJackpot(o, autoIds, ids));
    if (req.params.action === 'reset') return mutate(res, (o) => resetJackpot(o));
    res.status(404).json({ error: 'Unknown action.' });
  });

  // AI card creator: build a slip with the AI Picker rules, see it as the card picture, post it to the channel
  const guardAi = (req, res, next) => { if (!sessionOf(req)) return res.status(401).json({ error: 'Log in first.' }); if (req.get('x-admin') !== '1') return res.status(403).json({ error: 'Request refused.' }); if (!deps.ai) return res.status(503).json({ error: 'The AI card creator is not switched on.' }); next(); };
  app.post('/admin/api/ai/build', guardAi, async (req, res) => {
    try {
      const r = await deps.ai.build(req.body || {}); let preview = null, previewError = null;
      try { preview = 'data:image/png;base64,' + (await deps.ai.preview(r)).toString('base64'); } catch (e) { previewError = e.message; }
      res.set('Cache-Control', 'no-store').json({ ...r, preview, previewError });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.get('/admin/api/ai/ready/:id', guardAi, async (req, res) => { const id = String(req.params.id); res.json({ ready: /^[sp][\w-]{4,24}$/.test(id) && await deps.ai.live(id) }); });
  app.post('/admin/api/ai/post', guardAi, async (req, res) => {
    if (req.body?.confirm !== true) return res.status(400).json({ error: 'Confirm before posting.' });
    try { res.json(await deps.ai.post(req.body)); } catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.post('/admin/api/banner', guard(true), (req, res) => mutate(res, (o) => { o.banner = normalizeBanner(req.body || {}); }));

  // Telegram: status, a preview of the exact message, and a confirmed send
  app.get('/admin/api/telegram', guard(false), (req, res) => res.set('Cache-Control', 'no-store').json({ ...(deps.telegram ? deps.telegram.status() : {}), modes: TG_MODES }));
  app.post('/admin/api/telegram/preview', guard(false), async (req, res) => {
    const mode = String(req.body?.mode || ''); if (!TG_MODES[mode]) return res.status(400).json({ error: 'Unknown post.' });
    try { const text = await deps.telegram.build(mode); res.json({ mode, text: text || '' }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.post('/admin/api/telegram/send', guard(true), async (req, res) => {
    const mode = String(req.body?.mode || '');
    if (!TG_MODES[mode]) return res.status(400).json({ error: 'Unknown post.' });
    if (req.body?.confirm !== true) return res.status(400).json({ error: 'Confirm before sending.' });
    if (Date.now() - admin.lastSend < 20000) return res.status(429).json({ error: 'Wait 20 seconds between posts.' });
    try {
      const text = await deps.telegram.build(mode);
      if (!text) return res.status(400).json({ error: 'Nothing to post yet for this one.' });
      await deps.telegram.send(text); admin.lastSend = Date.now();
      res.json({ ok: true, mode, sentAt: new Date().toISOString() });
    } catch (e) { res.status(500).json({ error: 'Telegram said: ' + e.message }); }
  });
}

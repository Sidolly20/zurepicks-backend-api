// Admin page for the 2, 3 and 5 odds slips, the jackpot and the banner. Password-protected.
// Every change is applied at once in memory, then saved to GitHub in the background (one save per short pause).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { combos, state, MK, hm } from './render.js';
import { emptyOverrides, normalize, addLegs, removeLegs, resetSlip, addJackpot, removeJackpot, resetJackpot, handpickCombo, isHandpick, SLIP_TARGETS, JACKPOT_MAX } from './overrides.mjs';
import { readRemote, writeRemote, storeReady } from './github-store.mjs';

const MARKETS = ['o', 'dc', 'ou', 'o15', 'bt'];
const DELAY = +process.env.ADMIN_SAVE_DELAY_MS || 4000;
export const admin = { o: emptyOverrides(), sha: null, loaded: false, version: 0, savedVersion: 0, status: 'idle', error: null, lastSaved: null, timer: null, flushing: false, lastLoadTry: 0 };
const deps = { matchesFor: null, dataJson: null, dayAt: null, afterSave: null, jackpotAuto: null, fetch: globalThis.fetch };
export function configureAdmin(d) { Object.assign(deps, d); }

// ---- prices: the same odds the site shows; chance = the bookmaker's price with the margin removed ----
export function legPrice(m, k, i) {
  const arr = m[k]; if (!arr || arr.some((x) => !(x > 1)) || arr[i] == null) return null;
  const s = arr.reduce((t, x) => t + 1 / x, 0);
  return { od: arr[i], c: Math.round((1 / arr[i] / s) * 100) };
}
const optionsOf = (m) => MARKETS.flatMap((k) => MK[k].n.map((name, i) => { const p = legPrice(m, k, i); return p && { k, i, label: `${MK[k].l}: ${name}`, od: p.od, c: p.c }; }).filter(Boolean));

// ---- the slips the site and Telegram use: manual when handpicked, otherwise the generator's ----
export function combosFor(ms, now = Date.now()) {
  const open = ms.filter((m) => state(m, now).k === 'ns');
  return combos(ms, now, true).map((c) => (isHandpick(admin.o, c.target) ? handpickCombo(admin.o, c.target, open, legPrice) : c));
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

// ---- data for the page ----
const day = (o) => deps.dayAt(Date.now() + o * 864e5);
async function upcoming() {
  const [a, b] = await Promise.all([deps.matchesFor(day(0)), deps.matchesFor(day(1))]);
  const seen = new Map(); for (const m of [...(a.matches || []), ...(b.matches || [])]) seen.set(String(m.id), m);
  return [...seen.values()].filter((m) => state(m).k === 'ns');
}
const keyOf = (L) => `${L.id}|${L.k}|${L.i}`;
async function view() {
  const ms = await upcoming(), now = Date.now();
  const games = new Map(), avail = new Map();
  for (const m of ms) {
    const opts = optionsOf(m); if (!opts.length) continue;
    games.set(String(m.id), { id: String(m.id), label: `${m.h} v ${m.a}`, time: hm(m.d), options: opts });
    for (const o of opts) avail.set(`${m.id}|${o.k}|${o.i}`, { label: `${m.h} v ${m.a}: ${o.label}`, od: o.od });
  }
  const autoBy = new Map(combos(ms, now, true).map((c) => [c.target, c.legs.map((x) => ({ id: String(x.m.id), k: x.k, i: x.i }))]));
  const slips = {};
  for (const t of SLIP_TARGETS) {
    const hp = isHandpick(admin.o, t), legs = hp ? admin.o.slips[t].legs : (autoBy.get(t) || []);
    const shown = legs.map((L) => ({ ...L, label: avail.get(keyOf(L))?.label || `${L.id} (no longer open)` }));
    slips[t] = { handpick: hp, legs: shown, od: legs.reduce((a, L) => a * (avail.get(keyOf(L))?.od || 1), 1) };
  }
  const autoIds = deps.jackpotAuto ? await deps.jackpotAuto().catch(() => []) : [];
  const jpIds = admin.o.jackpot?.handpick ? admin.o.jackpot.ids : autoIds;
  return {
    saving: { status: admin.status, lastSaved: admin.lastSaved, error: admin.error },
    slips, jackpot: { handpick: !!admin.o.jackpot?.handpick, max: JACKPOT_MAX, ids: jpIds.map((id) => ({ id, label: games.get(String(id))?.label || `${id} (no longer open)` })) },
    banner: admin.o.banner,
    games: [...games.values()],
  };
}
const autoLegs = async (t) => { const ms = await upcoming(); return (combos(ms, Date.now(), true).find((c) => c.target === t)?.legs || []).map((x) => ({ id: String(x.m.id), k: x.k, i: x.i })); };

// ---- auth ----
const sessions = new Map(), attempts = new Map(), SESSION_MS = 12 * 36e5;
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
const ipOf = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
function tooMany(ip) { const now = Date.now(), a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 6e4); attempts.set(ip, a); return a.length >= 10; }
function sessionOf(req) { const m = /(?:^|;\s*)zp_admin=([a-f0-9]{64})/.exec(req.headers.cookie || ''); const exp = m && sessions.get(m[1]); if (!exp) return null; if (exp < Date.now()) { sessions.delete(m[1]); return null; } return m[1]; }

export function mountAdmin(app, express) {
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'admin.html'), 'utf8');
  app.use('/admin', express.json({ limit: '20kb' }));
  const guard = (write) => async (req, res, next) => {
    if (!sessionOf(req)) return res.status(401).json({ error: 'Log in first.' });
    if (write) {
      if (req.get('x-admin') !== '1') return res.status(403).json({ error: 'Request refused.' });
      if (!admin.loaded) { if (Date.now() - admin.lastLoadTry > 30000) await initAdmin(); if (!admin.loaded) return res.status(503).json({ error: admin.error || 'Picks are still loading. Try again in a moment.' }); }
    }
    next();
  };
  app.get('/admin', (req, res) => { res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline'" }).type('html').send(page); });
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

  // every change: work on a copy, swap it in only if it is valid, then schedule the save
  const mutate = async (res, fn) => {
    try { const next = JSON.parse(JSON.stringify(admin.o)); await fn(next); admin.o = next; scheduleSave(); res.json({ ok: true, ...(await view()) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  };
  app.post('/admin/api/slip/:t/:action', guard(true), async (req, res) => {
    const t = +req.params.t, legs = Array.isArray(req.body?.legs) ? req.body.legs.slice(0, 50) : [];
    if (!SLIP_TARGETS.includes(t)) return res.status(400).json({ error: 'Only the 2, 3 and 5 odds slips can be edited.' });
    if (req.params.action === 'add') {
      const avail = new Set(); for (const m of await upcoming()) for (const o of optionsOf(m)) avail.add(`${m.id}|${o.k}|${o.i}`);
      if (legs.some((L) => !avail.has(keyOf(L)))) return res.status(400).json({ error: 'A game in the list has already started or has no price. Refresh and pick again.' });
      return mutate(res, async (o) => addLegs(o, t, await autoLegs(t), legs));
    }
    if (req.params.action === 'remove') return mutate(res, async (o) => removeLegs(o, t, await autoLegs(t), legs));
    if (req.params.action === 'reset') return mutate(res, (o) => resetSlip(o, t));
    res.status(404).json({ error: 'Unknown action.' });
  });
  app.post('/admin/api/jackpot/:action', guard(true), async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 50) : [];
    const autoIds = deps.jackpotAuto ? (await deps.jackpotAuto().catch(() => [])).map(String) : [];
    if (req.params.action === 'add') {
      const open = new Set((await upcoming()).map((m) => String(m.id)));
      if (ids.some((id) => !open.has(id))) return res.status(400).json({ error: 'A game in the list has already started. Refresh and pick again.' });
      return mutate(res, (o) => addJackpot(o, autoIds, ids));
    }
    if (req.params.action === 'remove') return mutate(res, (o) => removeJackpot(o, autoIds, ids));
    if (req.params.action === 'reset') return mutate(res, (o) => resetJackpot(o));
    res.status(404).json({ error: 'Unknown action.' });
  });
  app.post('/admin/api/banner', guard(true), (req, res) => mutate(res, (o) => { o.banner = normalize({ banner: req.body || {} }).banner; }));
}

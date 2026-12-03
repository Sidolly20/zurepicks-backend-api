// The backend is the clock: it posts to Telegram at fixed times (Africa/Lagos) and pokes GitHub to refresh the site's data.
// Needs TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID for posting; GITHUB_TOKEN (+ GITHUB_REPO) is optional, for the data refresh.
import { matchesFor, dataJson, dayAt, TZ } from './core.mjs';
import { build, potdResult, logSlips, postedSlips, slipResult, slipLog } from './posts.mjs';
import * as db from './persist.mjs';
import { mirror, fbPost } from './social.mjs';
import { settled, MK, hm } from './render.js';
import { combosFor } from './admin.mjs';
import { postCard, idOfSlip, idOfPotd, shareUrl, configureCards } from './cards.mjs';
const T = () => process.env.TELEGRAM_BOT_TOKEN, C = () => process.env.TELEGRAM_CHAT_ID, API = () => process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';
const SITE_URL = () => (process.env.SITE_URL || 'https://zurepick.com').replace(/\/$/, '');
export const JOBS = [{ id: 'slips', h: 7, m: 30 }, { id: 'potd', h: 8, m: 0 }, { id: 'daily', h: 23, m: 15 }]; // morning slips, morning banker, evening update (Lagos). Delete a line to stop that post.
const WINDOW = 45; // minutes after the set time during which a missed post is still sent
export const state = { sent: {}, lastRun: {}, lastDispatch: null, dispatchError: null, potd: {} };
configureCards({ matchesFor, dayAt, potdOf: (d) => state.potd[d] });
const busy = new Set();

export function clock(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: dayAt(now.getTime()), mins: (+p.hour % 24) * 60 + +p.minute, dow: p.weekday };
}
export const dueJobs = (now = new Date()) => { const c = clock(now); return JOBS.filter((j) => (!j.dow || j.dow == c.dow) && c.mins >= j.h * 60 + j.m && c.mins < j.h * 60 + j.m + WINDOW && !state.sent[j.id + c.date]); };

export async function sendTelegram(text) {
  const r = await fetch(`${API()}/bot${T()}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: C(), text, parse_mode: 'HTML', disable_web_page_preview: true }), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error('Telegram ' + r.status + ' ' + (j.description || ''));
}

// Morning posts as card pictures (one per slip, one for the banker). If a picture cannot be sent, that post goes out as text instead.
const hh = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const FOOT = '\n\n18+ · Picks are chances, not guarantees. Play responsibly.';
async function morningCards(mode, now, text) {
  const t = now.getTime(), today = dayAt(t), notes = [];
  if (mode == 'potd') {
    const st = await dataJson('potd.json').catch(() => null); if (st && st.date && st.id) state.potd[st.date] = st;
    const id = idOfPotd(today), r = await postCard(id, text, text, sendTelegram); notes.push(r.how);
    state.lastRun['social potd'] = { at: new Date().toISOString(), result: JSON.stringify(await mirror('potd', text, process.env, shareUrl(id, 'open'))) };
  } else {
    const cs = combosFor((await matchesFor(today)).matches || [], t).filter((c) => c.legs.length && [2, 3].includes(c.target));
    for (const c of cs) {
      const key = c.legs.map((x) => `${x.m.id}${x.k}${x.i}`).sort().join('|'), id = idOfSlip(key);
      const head = `⚽ <b>ZurePick · ${c.target} odds slip</b>\nTotal ${c.od.toFixed(2)} · ${c.chance}% combined chance`;
      const plain = head + '\n\n' + c.legs.map((x) => `• ${hm(x.m.d)} ${hh(x.m.h)} v ${hh(x.m.a)}: ${hh(MK[x.k].n[x.i])} @${x.od.toFixed(2)}`).join('\n') + '\n\nTimes are WAT.';
      const r = await postCard(id, head + `\n\nAll tips and match previews: ${SITE_URL()}/${FOOT}`, plain + `\nAll tips and match previews: ${SITE_URL()}/${FOOT}`, sendTelegram); notes.push(r.how);
      await mirror('slips', head, process.env, shareUrl(id, 'open')).catch(() => {});
    }
  }
  state.lastRun['cards ' + mode] = { at: new Date().toISOString(), result: notes.join(', ') || 'none' };
}

export async function tick(now = new Date(), deps = {}) {
  const send = deps.send || sendTelegram, builder = deps.build || ((mode, n) => build(mode, n, { matchesFor, dataJson, dayAt, site: SITE_URL(), tz: TZ, combosFor }));
  if (!deps.send && !(T() && C())) return [];
  const out = [];
  for (const j of dueJobs(now)) {
    const key = j.id + clock(now).date; if (busy.has(key)) continue; busy.add(key);
    try { const text = await builder(j.id, now); state.lastRun[j.id] = { at: new Date().toISOString(), result: text ? 'sent' : 'nothing to post yet' }; if (text) { const cards = !deps.send && (j.id == 'slips' || j.id == 'potd'); if (cards) await morningCards(j.id, now, text); else await send(text); state.sent[key] = new Date().toISOString(); persistState().catch(() => {}); out.push(j.id); if (!cards) state.lastRun['social ' + j.id] = { at: new Date().toISOString(), result: JSON.stringify(await (deps.mirror || mirror)(j.id, text)) }; } }
    catch (e) { state.lastRun[j.id] = { at: new Date().toISOString(), result: 'error: ' + e.message }; }
    finally { busy.delete(key); }
  }
  return out;
}

// Facebook Page posts (Lagos time): the banker of the day in the morning, the day's results at night.
export const FB_JOBS = [{ id: 'banker', mode: 'potd', h: 8, m: 0 }, { id: 'night', mode: 'recap', h: 23, m: 15 }];
const fbText = (s) => s.replace(/pick of the day/gi, (w) => (w[0] == 'P' ? 'Banker of the day' : 'banker of the day'));
const fbReady = () => process.env.FB_PAGE_ID && process.env.FB_PAGE_TOKEN;
export async function tickFacebook(now = new Date(), deps = {}) {
  if (!deps.post && !fbReady()) return [];
  const post = deps.post || fbPost, builder = deps.build || ((mode, n) => build(mode, n, { matchesFor, dataJson, dayAt, site: SITE_URL(), tz: TZ, combosFor }));
  const c = clock(now), out = [];
  for (const j of FB_JOBS) {
    const key = 'fb' + j.id + c.date, due = c.mins >= j.h * 60 + j.m && c.mins < j.h * 60 + j.m + WINDOW;
    if (!due || state.sent[key] || busy.has(key)) continue; busy.add(key);
    try {
      const text = await builder(j.mode, now);
      if (!text) { state.lastRun['facebook ' + j.id] = { at: new Date().toISOString(), result: 'nothing to post yet' }; continue; }
      const msg = fbText(text); await post(j.id, msg);
      state.sent[key] = new Date().toISOString(); if (j.id == 'night' && /Banker of the day:/.test(msg)) state.sent['fbbankerresult' + c.date] = state.sent[key];
      state.lastRun['facebook ' + j.id] = { at: state.sent[key], result: 'sent' }; persistState().catch(() => {}); out.push(j.id);
    } catch (e) { state.lastRun['facebook ' + j.id] = { at: new Date().toISOString(), result: 'error: ' + e.message }; }
    finally { busy.delete(key); }
  }
  return out;
}
// If the banker was still playing when the night post went out, its result goes to Facebook once it finishes.
async function lateBanker(date, msg, deps) {
  if (!state.sent['fbnight' + date] || state.sent['fbbankerresult' + date] || (!deps.post && !fbReady())) return;
  try { await (deps.post || fbPost)('night', fbText(msg)); state.sent['fbbankerresult' + date] = new Date().toISOString(); }
  catch (e) { state.lastRun['facebook night'] = { at: new Date().toISOString(), result: 'error: ' + e.message }; }
}

// Posts the pick of the day's result as soon as its game has finished (once per pick; ignored if the game ended over 8 hours ago).
export async function checkPotd(now = new Date(), deps = {}) {
  const send = deps.send || sendTelegram; if (!deps.send && !(T() && C())) return false;
  const getPotd = deps.potd || (() => dataJson('potd.json')), getMatches = deps.matches || matchesFor;
  const c = clock(now), st = await getPotd().catch(() => null);
  if (st && st.date && st.id) state.potd[st.date] = st; // each day's pick is remembered, so a result after midnight is still posted
  let did = false;
  for (const p of Object.values(state.potd)) {
    const key = 'potdresult' + p.date; if (state.sent[key] || busy.has(key)) continue; busy.add(key);
    try {
      const m = ((await getMatches(p.date)).matches || []).find((x) => x.id === p.id);
      if (!m || !settled(m)) continue;
      if (now.getTime() - Date.parse(m.d) > 8 * 36e5) { state.sent[key] = 'skipped (too old)'; continue; }
      const msg = potdResult(p, m, { site: SITE_URL() }); if (deps.send) { await send(msg); await (deps.mirror || mirror)('result', msg); } else { const id = idOfPotd(p.date), r = await postCard(id, msg, msg, sendTelegram); await mirror('result', msg, process.env, shareUrl(id, r.status)); } await lateBanker(p.date, msg, deps);
      state.sent[key] = new Date().toISOString(); persistState().catch(() => {}); state.lastRun.potdresult = { at: new Date().toISOString(), result: 'sent' }; did = true;
    } catch (e) { state.lastRun.potdresult = { at: new Date().toISOString(), result: 'error: ' + e.message }; }
    finally { busy.delete(key); }
  }
  for (const d of Object.keys(state.potd)) if (d < dayAt(now.getTime() - 3 * 864e5)) delete state.potd[d];
  return did;
}

// Posts each published 2/3 odds slip's result as soon as every one of its games has finished (once per slip; dropped after 60 hours).
export async function checkSlips(now = new Date(), deps = {}) {
  const send = deps.send || sendTelegram; if (!deps.send && !(T() && C())) return 0;
  const getMatches = deps.matches || matchesFor, cache = {}; let n = 0;
  for (const sl of postedSlips.values()) {
    const key = 'slipresult' + sl.key; if (state.sent[key] || busy.has(key)) continue; busy.add(key);
    try {
      if (now.getTime() - sl.at > 60 * 36e5) { state.sent[key] = 'skipped (too old)'; continue; }
      const byId = new Map();
      for (const d of new Set(sl.legs.map((x) => x.date))) { cache[d] = cache[d] || ((await getMatches(d)).matches || []); cache[d].forEach((m) => byId.set(m.id, m)); }
      if (sl.legs.some((x) => { const m = byId.get(x.id); return !m || !settled(m); })) continue;
      const msg = slipResult(sl, byId, { site: SITE_URL() }); if (deps.send) { await send(msg); await (deps.mirror || mirror)('result', msg); } else { const id = idOfSlip(sl.key), r = await postCard(id, msg, msg, sendTelegram); await mirror('result', msg, process.env, shareUrl(id, r.status)); }
      state.sent[key] = new Date().toISOString(); persistState().catch(() => {}); state.lastRun.slipresult = { at: new Date().toISOString(), result: 'sent' }; n++;
    } catch (e) { state.lastRun.slipresult = { at: new Date().toISOString(), result: 'error: ' + e.message }; }
    finally { busy.delete(key); }
  }
  for (const [k, sl] of postedSlips) if (now.getTime() - sl.at > 72 * 36e5) postedSlips.delete(k);
  return n;
}

// Ask GitHub to run "Update match data" (its own 10-minute timer is unreliable on free repos).
export async function dispatchUpdate(minGapMs = 9 * 60 * 1000, now = Date.now()) {
  const tok = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPO || 'Sidolly20/zurepick-site';
  if (!tok || (state.lastDispatch && now - Date.parse(state.lastDispatch) < minGapMs)) return false;
  state.lastDispatch = new Date(now).toISOString();
  try { const r = await fetch(`${process.env.GITHUB_API_BASE || 'https://api.github.com'}/repos/${repo}/actions/workflows/update.yml/dispatches`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'zurepick-api', 'content-type': 'application/json' }, body: JSON.stringify({ ref: 'main' }), signal: AbortSignal.timeout(15000) }); state.dispatchError = r.status == 204 ? null : 'GitHub ' + r.status; return r.status == 204; }
  catch (e) { state.dispatchError = e.message; return false; }
}

// --- Memory that survives restarts (Supabase table "kv"; see SUPABASE-SETUP.md). Does nothing if Supabase is not configured. ---
const KEEP_MS = 3 * 864e5; let lastSaved = '';
export async function restoreState() {
  if (!db.enabled()) return false;
  try {
    const v = await db.load('state'); if (!v) return true;
    Object.assign(state.sent, v.sent || {}); Object.assign(state.potd, v.potd || {});
    for (const [k, x] of v.slipLog || []) slipLog.set(k, x);
    for (const [k, x] of v.postedSlips || []) postedSlips.set(k, x);
    lastSaved = JSON.stringify(snapshotState()); console.log('Restored state from Supabase'); return true;
  } catch (e) { console.log('Could not restore state: ' + e.message); return false; }
}
function snapshotState() {
  const cut = Date.now() - KEEP_MS, day = dayAt(cut);
  return { sent: Object.fromEntries(Object.entries(state.sent).filter(([k]) => !/\d{4}-\d\d-\d\d$/.test(k) || k.slice(-10) >= day)),
    potd: state.potd, slipLog: [...slipLog].filter(([, x]) => !x.date || x.date >= day), postedSlips: [...postedSlips].filter(([, x]) => typeof x.at != 'number' || x.at > cut) };
}
export async function persistState() {
  if (!db.enabled()) return;
  try { const snap = snapshotState(), txt = JSON.stringify(snap); if (txt == lastSaved) return; await db.save('state', snap); lastSaved = txt; }
  catch (e) { state.persistError = e.message; }
}
export const startScheduler = () => { const go = () => { tick().catch(() => {}); tickFacebook().catch(() => {}); logSlips(new Date(), { matchesFor, dayAt }).catch(() => {}); checkPotd().catch(() => {}); checkSlips().catch(() => {}); dispatchUpdate().catch(() => {}); persistState().catch(() => {}); }; setInterval(go, 60000); setTimeout(go, 15000); };

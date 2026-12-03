// aihub.mjs: the AI card creator behind the admin "AI card" page. Builds a slip with the same rules as the AI Picker on the site,
// shows it as the card picture, and posts it to the channel. Its result then goes out by itself at full time, like the other slips.
import { MK, state as mstate, hm } from './render.js';
import * as E from './ai-engine.mjs';
import { postedSlips } from './posts.mjs';
import { matchesFor, dayAt } from './core.mjs';
import { sendTelegram, persistState } from './scheduler.mjs';
import { mirror } from './social.mjs';
import { idOfSlip, postCard, sharePage, pageLive } from './cards.mjs';
export { pageLive };

const KEYS = ['o', 'dc', 'ou', 'o15', 'bt'], GROUPS = ['win', 'dc', 'goals', 'btts'];
const SITE = () => (process.env.SITE_URL || 'https://zurepick.com').replace(/\/$/, '');
const foot = '\n\n18+ · Picks are chances, not guarantees. Play responsibly.';
const h = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dayKeys = () => [0, 1, 2].map((n) => dayAt(Date.now() + n * 864e5));
export { dayKeys };

async function open(day) {
  const seen = new Set(), out = [];
  for (const m of (await matchesFor(day)).matches || []) {
    if (seen.has(String(m.id)) || mstate(m).k !== 'ns') continue; seen.add(String(m.id));
    out.push({ ...m, mk: undefined }); // only the five markets that the results checker can grade
  }
  return out;
}
const priceOf = (m, k, i) => { const a = m[k]; if (!Array.isArray(a) || a.length < 2 || a.some((x) => !(x > 1)) || a[i] == null) return null; return { od: a[i], c: Math.round(E.nm(a)[i] * 100) }; };
const legView = (g) => ({ id: String(g.m.id), date: dayAt(Date.parse(g.m.d)), k: g.k, i: g.i, od: g.od, c: Math.round(g.c), h: g.m.h, a: g.m.a, lg: g.m.lg || '', cn: g.m.cn || '', d: g.m.d, pick: MK[g.k].n[g.i], time: hm(g.m.d) });
const keyOf = (legs) => legs.map((x) => `${x.id}${x.k}${x.i}`).sort().join('|');

export async function aiBuild({ day, target, markets = [], shuffle = false, avoid = '' }) {
  if (!dayKeys().includes(day)) throw new Error('That day is not on the board.');
  target = Number(target); if (!(target >= 1.5 && target <= 500)) throw new Error('Pick a target between 1.5 and 500.');
  markets = (Array.isArray(markets) ? markets : []).filter((x) => GROUPS.includes(x));
  const ms = await open(day); if (ms.length < 2) throw new Error('Not enough open games with prices on that day yet.');
  const r = E.buildSlip(ms, { target, markets, shuffle: !!shuffle, avoid: String(avoid || '') });
  if (r.error || !r.legs?.length) throw new Error('The AI could not build that from the games open on this day. Try another day or a different target.');
  const legs = r.legs.filter((g) => KEYS.includes(g.k)).map(legView);
  const od = legs.reduce((t, x) => t * x.od, 1), chance = Math.round(legs.reduce((t, x) => t * (x.c / 100), 1) * 100);
  return { target, legs, od: Math.round(od * 100) / 100, chance, key: keyOf(legs), games: r.games || null };
}

// A preview picture of legs that are not posted yet (same drawing as the channel card).
export async function aiPreview({ legs, target, od, chance }) {
  const { renderZpCard } = await import('./zp-card.mjs');
  const ls = legs.map((x) => ({ h: x.h, a: x.a, lg: x.lg, cn: x.cn, d: x.d, k: x.k, pick: x.pick, od: x.od, mark: 'open', score: '' }));
  const day = new Date(Date.parse(legs[0].d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
  return renderZpCard({ title: `${target} odds slip`, date: day + ' · WAT', chips: [`${ls.length} games`, `chance ${chance}%`, 'AI built'], legs: ls, total: od, chance });
}

const lastPost = { t: 0 };
// legs from the page are only a list of (game, market, option); prices and chances are re-read from the live data here.
export async function aiPost({ legs, target }) {
  if (Date.now() - lastPost.t < 10000) throw new Error('Wait 10 seconds between posts.');
  target = Number(target) || 0; if (!Array.isArray(legs) || legs.length < 1 || legs.length > 15) throw new Error('A slip needs 1 to 15 games.');
  const pool = new Map(), real = [];
  for (const day of dayKeys()) for (const m of await open(day)) pool.set(String(m.id), m);
  const seen = new Set();
  for (const L of legs) {
    const m = pool.get(String(L.id)); if (!m || !KEYS.includes(L.k)) throw new Error('One of the games has already started or has no price. Build again.');
    if (seen.has(String(m.id))) throw new Error('Two picks on the same game.'); seen.add(String(m.id));
    const p = priceOf(m, L.k, +L.i); if (!p) throw new Error('One of the games has no price any more. Build again.');
    real.push({ id: String(m.id), date: dayAt(Date.parse(m.d)), k: L.k, i: +L.i, od: p.od, c: p.c });
  }
  const od = real.reduce((t, x) => t * x.od, 1), chance = Math.round(real.reduce((t, x) => t * (x.c / 100), 1) * 100);
  const key = keyOf(real); if (postedSlips.has(key)) throw new Error('This exact slip is already in the channel.');
  const label = target || Math.round(od);
  const sl = { key, target: label, od, chance, at: Date.now(), ai: true, legs: real.map(({ id, date, k, i, od: o }) => ({ id, date, k, i, od: o })) };
  postedSlips.set(key, sl); lastPost.t = Date.now();
  const id = idOfSlip(key);
  const caption = `⚽ <b>ZurePick · ${label} odds slip</b>\nTotal ${od.toFixed(2)} · ${chance}% combined chance\n\nAll tips and match previews: ${SITE()}/${foot}`;
  const text = `⚽ <b>ZurePick · ${label} odds slip</b>\nTotal ${od.toFixed(2)} · ${chance}% combined chance\n\n` + real.map((x) => { const m = pool.get(x.id); return `• ${hm(m.d)} ${h(m.h)} v ${h(m.a)}: ${h(MK[x.k].n[x.i])} @${x.od.toFixed(2)}`; }).join('\n') + `\n\nTimes are WAT.\nAll tips and match previews: ${SITE()}/${foot}`;
  let res;
  try { res = await postCard(id, caption, text, sendTelegram); }
  catch (e) { postedSlips.delete(key); throw new Error('Telegram said: ' + e.message); }
  persistState().catch(() => {});
  const url = await sharePage(id), wait = url.startsWith(SITE());
  mirror('slips', caption, process.env, url).catch(() => {});
  const tweet = `${label} odds slip · total ${od.toFixed(2)} · ${chance} percent combined chance`;
  const xlink = 'https://x.com/intent/post?text=' + encodeURIComponent(tweet + '\n\n' + url + '\n#FootballTips #Accumulator');
  return { ok: true, id, how: res.how, note: res.note || null, shareUrl: url, wait, xlink, od: Math.round(od * 100) / 100, chance };
}

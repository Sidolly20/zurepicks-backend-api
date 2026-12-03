// cards.mjs: the ZurePick card picture for the channel and for X. A card is rebuilt from the saved slip each time it is asked for,
// so the same link shows the open card in the morning and the WON / LOST card at night.
import crypto from 'node:crypto';
import { MK, won, settled } from './render.js';
import { postedSlips } from './posts.mjs';

const dep = { matchesFor: null, dayAt: null, potdOf: () => null };
export const configureCards = (d) => Object.assign(dep, d);
export const BASE = () => (process.env.PUBLIC_API_URL || 'https://zurepicks-backend-api-berp.onrender.com').replace(/\/$/, '');
const SITE = () => (process.env.SITE_URL || 'https://zurepick.com').replace(/\/$/, '');
export const idOfSlip = (key) => 's' + crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 10);
export const idOfPotd = (date) => 'p' + date;
export const shareUrl = (id, status) => `${BASE()}/card/${id}${status ? '?v=' + status : ''}`;
// The link people share lives on the website (zurepick.com/c/<id>.html), so X shows "from zurepick.com". The backend writes that small page into the
// site repo (same GITHUB_TOKEN the admin already uses). If that is not possible, the backend's own card page is used instead.
export const sitePageUrl = (id, status) => `${SITE()}/c/${id}.html${status ? '?v=' + status : ''}`;
const repo = () => process.env.GITHUB_REPO || 'Sidolly20/zurepick-site';
let q = Promise.resolve();
async function putFile(path, text) {
  const api = process.env.GITHUB_API_BASE || 'https://api.github.com', url = `${api}/repos/${repo()}/contents/${path}`;
  const h = { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'zurepick-cards', 'content-type': 'application/json' };
  for (let n = 0; n < 3; n++) {
    const g = await fetch(url + '?ref=main', { headers: h, signal: AbortSignal.timeout(15000) }); let sha;
    if (g.ok) { const j = await g.json(); sha = j.sha; if (Buffer.from(j.content || '', 'base64').toString('utf8') === text) return; } else if (g.status !== 404) throw new Error('GitHub read ' + g.status);
    const r = await fetch(url, { method: 'PUT', headers: h, body: JSON.stringify({ message: 'Card page ' + path, content: Buffer.from(text).toString('base64'), branch: 'main', ...(sha ? { sha } : {}) }), signal: AbortSignal.timeout(15000) });
    if (r.ok) return; if (r.status !== 409 && r.status !== 422) throw new Error('GitHub write ' + r.status);
  }
  throw new Error('GitHub kept refusing the card page');
}
// Returns the link to share for this card. c = result of cardPng (so the page shows the right state).
export async function sharePage(id, c) {
  try {
    if (!process.env.GITHUB_TOKEN || process.env.CARD_PAGES === 'off') throw new Error('off');
    c ||= await cardPng(id); if (!c) throw new Error('no card');
    const html = cardPage(id, c, sitePageUrl(id, c.status));
    const job = q.then(() => putFile(`c/${id}.html`, html)); q = job.catch(() => {}); await job;
    return sitePageUrl(id, c.status);
  } catch (e) { return shareUrl(id, c ? c.status : 'open'); }
}
export const pageLive = async (id) => { try { const r = await fetch(`${SITE()}/c/${id}.html?_=${Date.now()}`, { signal: AbortSignal.timeout(8000) }); return r.ok; } catch { return false; } };

let zp = null;
const lib = async () => (zp ||= await import('./zp-card.mjs'));
const dayLabel = (date) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// -> { title, chips, legs:[{id,date,k,i,od}], total, chance, ai, date, totalLabel } or null
export function specOf(id) {
  if (/^p\d{4}-\d\d-\d\d$/.test(id)) {
    const st = dep.potdOf(id.slice(1)); if (!st) return null;
    return { title: 'Pick of the day', legs: [{ id: st.id, date: st.date, k: 'o', i: st.i, od: Number(st.od) }], total: Number(st.od), chance: st.c, totalLabel: 'ODDS', date: st.date, single: true };
  }
  for (const sl of postedSlips.values()) if (idOfSlip(sl.key) === id) return { title: `${sl.target} odds slip`, legs: sl.legs, total: Number(sl.od), chance: sl.chance, ai: !!sl.ai, date: sl.legs[0]?.date };
  return null;
}
// Draws the card from live data. Returns { png, status: 'open'|'won'|'lost' } or null when the games cannot be found.
export async function cardPng(id) {
  const sp = specOf(id); if (!sp) return null;
  const cache = {}, legs = [];
  for (const L of sp.legs) {
    cache[L.date] ||= ((await dep.matchesFor(L.date)).matches || []);
    const m = cache[L.date].find((x) => String(x.id) === String(L.id)); if (!m) return null;
    const fin = settled(m), w = fin && !!won(m, L.k, { i: L.i });
    legs.push({ h: m.h, a: m.a, lg: m.lg, cn: m.cn, d: m.d, k: L.k, pick: MK[L.k].n[L.i], od: L.od, mark: fin ? (w ? 'won' : 'lost') : 'open', score: fin ? `${m.sc[0]}-${m.sc[1]}` : '' });
  }
  const lost = legs.some((x) => x.mark === 'lost'), all = legs.every((x) => x.mark === 'won'), status = lost ? 'lost' : all ? 'won' : 'open';
  const { renderZpCard, renderZpShare } = await lib();
  const chips = sp.single ? [`${sp.chance}% chance`] : [`${legs.length} games`, `chance ${sp.chance}%`, ...(sp.ai ? ['AI built'] : [])];
  const args = { title: sp.title, date: dayLabel(sp.date) + (status === 'open' ? ' · WAT' : ' · result'), chips, legs, total: sp.total, chance: sp.chance, totalLabel: sp.totalLabel,
    seal: status === 'lost' ? { text: 'LOST', color: '#ff5a50' } : status === 'won' ? { text: 'WON', color: '#2fd48b' } : null };
  return { png: renderZpCard(args), share: () => renderZpShare(args), status, title: sp.title, total: sp.total };
}
// 30 second memory so a crowd opening one link does not redraw it each time.
const memo = new Map();
export async function cardCached(id) {
  const e = memo.get(id); if (e && Date.now() - e.t < 30000) return e.v;
  const v = await cardPng(id); if (v) memo.set(id, { t: Date.now(), v }); if (memo.size > 40) memo.delete(memo.keys().next().value); return v;
}

export async function sendPhoto(png, caption, env = process.env) {
  const api = env.TELEGRAM_API_BASE || 'https://api.telegram.org', fd = new FormData();
  fd.append('chat_id', env.TELEGRAM_CHAT_ID); fd.append('caption', caption); fd.append('parse_mode', 'HTML');
  fd.append('photo', new Blob([png], { type: 'image/png' }), 'zurepick-card.png');
  const r = await fetch(`${api}/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error('Telegram ' + r.status + ' ' + (j.description || ''));
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Card to the channel; if the picture cannot be made or sent, the plain text goes instead. Returns 'card' or 'text'.
export async function postCard(id, caption, fallbackText, sendText) {
  try { const c = await cardPng(id); if (!c) throw new Error('card not found'); await sendPhoto(c.png, caption); return { how: 'card', status: c.status }; }
  catch (e) { await sendText(fallbackText || caption); return { how: 'text', status: 'open', note: e.message }; }
}
export const cardPage = (id, c, pageUrl) => {
  const url = pageUrl || shareUrl(id, c.status), img = `${BASE()}/card/${id}/share.png?v=${c.status}`, t = `ZurePick · ${c.title}${c.status === 'open' ? '' : ' · ' + c.status.toUpperCase()}`, d = `Total odds ${Number(c.total).toFixed(2)}. Tips and match previews at zurepick.com`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(t)}</title>
<meta property="og:type" content="website"><meta property="og:title" content="${esc(t)}"><meta property="og:description" content="${esc(d)}"><meta property="og:image" content="${img}"><meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(t)}"><meta name="twitter:description" content="${esc(d)}"><meta name="twitter:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<style>body{margin:0;background:#07140e;color:#eaf6ef;font:16px system-ui,sans-serif;text-align:center}img{max-width:min(560px,100%);display:block;margin:18px auto;border-radius:16px}a{color:#3ddc97;font-weight:700}</style></head>
<body><img src="${BASE()}/card/${id}.png?v=${c.status}" alt="${esc(t)}"><p><a href="${SITE()}/">Open ZurePick</a></p><p style="color:#8ea397;font-size:13px">18+ · Picks are chances, not guarantees. Play responsibly.</p></body></html>`;
};

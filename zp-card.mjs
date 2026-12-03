// zp-card.mjs - draws the ZurePick card picture used for Telegram (and any share). Dark emerald glass, one colour per market,
// a chance ring, and a WON / LOST seal once the games are done. Needs @napi-rs/canvas (installed by the workflow).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

import zlib from 'node:zlib';
import { FONTS } from './fonts-data.mjs';
// Fonts come from the packed file first (always present); the fonts folder is the backup.
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');
for (const [f, n] of [['Inter-Regular.otf', 'ZPSans'], ['Inter-SemiBold.otf', 'ZPSans'], ['Inter-Bold.otf', 'ZPSans'], ['DejaVuSans-Bold.ttf', 'ZPMark']]) {
  try { GlobalFonts.register(zlib.gunzipSync(Buffer.from(FONTS[f], 'base64')), n); } catch { try { GlobalFonts.registerFromPath(path.join(dir, f), n); } catch { /* falls back to a system font */ } }
}
const SANS = '"ZPSans", system-ui, Arial, sans-serif', MARK = '"ZPMark", "ZPSans", sans-serif', TZ = 'Africa/Lagos';
export const MIXC = { o: '#3ddc97', dc: '#5ab8ff', ou: '#ffb84d', o15: '#ffb84d', o35: '#ffb84d', bt: '#c58bff' };
export const whereOf = (lg, cn) => { lg = String(lg || '').trim(); cn = String(cn || '').trim(); return !cn || lg.toLowerCase().includes(cn.toLowerCase()) ? lg : `${lg} · ${cn}`; };
export const kickOf = (iso) => { const d = new Date(iso); return Number.isFinite(+d) ? `${d.toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} WAT` : ''; };

// o: { title, date, chips:[..], legs:[{h,a,lg,cn,d,pick,od,k,mark:'won'|'lost'|'open', score}], total, chance, seal:{text,color}|null, totalLabel? }
export function renderZpCard(o) {
  const W = 1080, rowH = 200, top = 440, n = Math.min(8, o.legs.length), H = top + n * rowH + (o.legs.length > 8 ? 50 : 0) + 430;
  const cv = createCanvas(W, H), x = cv.getContext('2d');
  const font = (s, w = 600) => `${w} ${s}px ${SANS}`;
  const fit = (t, w) => { let s = String(t); if (x.measureText(s).width <= w) return s; while (s.length > 4 && x.measureText(s + '…').width > w) s = s.slice(0, -1); return s.trim() + '…'; };
  const rr = (px, py, w, h, r) => { x.beginPath(); x.roundRect(px, py, w, h, r); };
  const put = (t, px, py, size, col, wt = 600, max = W, al = 'left') => { x.font = font(size, wt); x.fillStyle = col; x.textAlign = al; x.fillText(fit(t, max), px, py); x.textAlign = 'left'; };
  // background: deep green to midnight, two glows, a faint pitch circle
  const bg = x.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#05140d'); bg.addColorStop(.55, '#091d15'); bg.addColorStop(1, '#0a0f1f'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  for (const [cx, cy, r, c] of [[W, 120, 700, 'rgba(61,220,151,.28)'], [0, H * .62, 640, 'rgba(90,184,255,.16)']]) { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  x.strokeStyle = 'rgba(255,255,255,.06)'; x.lineWidth = 3; x.beginPath(); x.arc(W - 40, 170, 230, 0, 7); x.stroke(); x.beginPath(); x.arc(W - 40, 170, 120, 0, 7); x.stroke();
  // header
  rr(60, 56, 84, 84, 26); const lg = x.createLinearGradient(60, 56, 144, 140); lg.addColorStop(0, '#3ddc97'); lg.addColorStop(1, '#5ab8ff'); x.fillStyle = lg; x.fill();
  x.font = `bold 56px ${SANS}`; x.fillStyle = '#04110b'; x.textAlign = 'center'; x.fillText('Z', 102, 116); x.textAlign = 'left';
  put('ZurePick', 166, 114, 48, '#ffffff', 700);
  put(String(o.date).toUpperCase(), W - 70, 110, 26, '#9fb3a8', 600, 460, 'right');
  put(o.title, 66, 262, 84, '#ffffff', 700, W - 130);
  // chips
  let cx = 66; (o.chips || []).forEach((c) => { x.font = font(28, 600); const w = x.measureText(c).width + 44; rr(cx, 304, w, 58, 29); x.fillStyle = 'rgba(61,220,151,.14)'; x.fill(); x.strokeStyle = 'rgba(61,220,151,.5)'; x.lineWidth = 2; x.stroke(); put(c, cx + 22, 343, 28, '#7ff0bd', 600); cx += w + 14; });
  // rows
  let y = top;
  o.legs.slice(0, 8).forEach((l, i) => {
    rr(50, y, W - 100, rowH - 24, 34); x.fillStyle = 'rgba(255,255,255,.055)'; x.fill(); x.strokeStyle = 'rgba(255,255,255,.11)'; x.lineWidth = 2; x.stroke();
    const col = MIXC[l.k] || '#3ddc97'; rr(50, y + 30, 10, rowH - 84, 5); x.fillStyle = col; x.fill();
    put(String(i + 1).padStart(2, '0'), 86, y + 62, 22, '#6f877b', 700);
    { const mw = l.mark === 'won' || l.mark === 'lost' ? 560 : 640; let fz = 38; x.font = font(fz, 700); const t = `${l.h} v ${l.a}`; while (x.measureText(t).width > mw && fz > 28) { fz -= 2; x.font = font(fz, 700); } put(t, 140, y + 62, fz, '#ffffff', 700, mw); }
    put(l.score ? `${l.pick} · ${l.score}` : l.pick, 140, y + 108, 31, col, 700, 640);
    put(`${whereOf(l.lg, l.cn)}  ·  ${kickOf(l.d)}`.toUpperCase(), 140, y + 150, 22, '#9fb3a8', 600, 720);
    put(Number(l.od).toFixed(2), W - 96, y + 100, 60, '#ffffff', 700, 200, 'right');
    if (l.mark && l.mark !== 'open') { const bx = W - 330, by = y + 76; x.beginPath(); x.arc(bx, by, 30, 0, 7); x.fillStyle = l.mark === 'won' ? '#1f9d63' : '#d23b33'; x.fill(); x.font = `bold 34px ${MARK}`; x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(l.mark === 'won' ? '✔' : '✘', bx, by + 12); x.textAlign = 'left'; }
    y += rowH;
  });
  if (o.legs.length > 8) put(`+ ${o.legs.length - 8} more games`, 140, y + 8, 28, '#9fb3a8', 600), y += 50;
  // ticket stub with notches
  y += 30; x.setLineDash([12, 12]); x.strokeStyle = 'rgba(255,255,255,.28)'; x.lineWidth = 3; x.beginPath(); x.moveTo(60, y); x.lineTo(W - 60, y); x.stroke(); x.setLineDash([]);
  for (const nx of [0, W]) { x.beginPath(); x.arc(nx, y, 30, 0, 7); x.fillStyle = '#071812'; x.fill(); }
  put(o.totalLabel || 'TOTAL ODDS', 70, y + 90, 28, '#9fb3a8', 700);
  let fs = 130; x.font = font(fs, 700); const tv = Number(o.total) > 0 ? Number(o.total).toFixed(2) : '–'; while (x.measureText(tv).width > 520 && fs > 70) { fs -= 6; x.font = font(fs, 700); }
  put(tv, 66, y + 90 + fs * .92, fs, '#ffffff', 700, 540);
  // chance ring
  const rx = W - 230, ry = y + 170, R = 100, pct = Math.max(0, Math.min(100, Number(o.chance) || 0));
  x.lineWidth = 22; x.lineCap = 'round'; x.strokeStyle = 'rgba(255,255,255,.12)'; x.beginPath(); x.arc(rx, ry, R, 0, 7); x.stroke();
  const rg = x.createLinearGradient(rx - R, ry, rx + R, ry); rg.addColorStop(0, '#3ddc97'); rg.addColorStop(1, '#5ab8ff'); x.strokeStyle = rg; x.beginPath(); x.arc(rx, ry, R, -Math.PI / 2, -Math.PI / 2 + (pct / 100) * Math.PI * 2); x.stroke();
  put(`${pct}%`, rx, ry + 20, 58, '#ffffff', 700, 160, 'center'); put('CHANCE', rx, ry + 62, 22, '#9fb3a8', 700, 160, 'center');
  // seal (results only)
  if (o.seal) { x.save(); x.translate(W / 2 - 10, y + 180); x.rotate(-0.16); x.globalAlpha = .92; x.strokeStyle = o.seal.color; x.fillStyle = o.seal.color; x.lineWidth = 9; rr(-125, -55, 250, 110, 22); x.stroke(); x.lineWidth = 3; rr(-115, -45, 230, 90, 16); x.stroke(); x.font = font(66, 700); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(o.seal.text, 0, 6); x.restore(); }
  put('zurepick.com · 18+ · Chances are estimates, not guarantees. Play responsibly.', W / 2, H - 56, 25, '#9fb3a8', 600, W - 80, 'center');
  return cv.toBuffer('image/png');
}

// Wide share picture (1200x630) for X and link previews: a tall card gets cropped there, so this one shows the headline and the first games.
export function renderZpShare(o) {
  const W = 1200, H = 630, cv = createCanvas(W, H), x = cv.getContext('2d');
  const font = (s, w = 600) => `${w} ${s}px ${SANS}`;
  const fit = (t, w) => { let s = String(t); if (x.measureText(s).width <= w) return s; while (s.length > 4 && x.measureText(s + '…').width > w) s = s.slice(0, -1); return s.trim() + '…'; };
  const rr = (px, py, w, h, r) => { x.beginPath(); x.roundRect(px, py, w, h, r); };
  const put = (t, px, py, size, col, wt = 600, max = W, al = 'left') => { x.font = font(size, wt); x.fillStyle = col; x.textAlign = al; x.fillText(fit(t, max), px, py); x.textAlign = 'left'; };
  const bg = x.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#05140d'); bg.addColorStop(.55, '#091d15'); bg.addColorStop(1, '#0a0f1f'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  for (const [cx, cy, r, c] of [[W, 0, 620, 'rgba(61,220,151,.28)'], [0, H, 520, 'rgba(90,184,255,.16)']]) { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  rr(56, 48, 64, 64, 20); const lg = x.createLinearGradient(56, 48, 120, 112); lg.addColorStop(0, '#3ddc97'); lg.addColorStop(1, '#5ab8ff'); x.fillStyle = lg; x.fill();
  x.font = `bold 44px ${SANS}`; x.fillStyle = '#04110b'; x.textAlign = 'center'; x.fillText('Z', 88, 95); x.textAlign = 'left';
  put('ZurePick', 138, 92, 40, '#ffffff', 700);
  put(o.title, 56, 230, 66, '#ffffff', 700, 470);
  let cx = 56; (o.chips || []).slice(0, 2).forEach((c) => { x.font = font(24, 600); const w = x.measureText(c).width + 36; rr(cx, 262, w, 48, 24); x.fillStyle = 'rgba(61,220,151,.14)'; x.fill(); x.strokeStyle = 'rgba(61,220,151,.5)'; x.lineWidth = 2; x.stroke(); put(c, cx + 18, 296, 24, '#7ff0bd', 600); cx += w + 12; });
  put(o.totalLabel || 'TOTAL ODDS', 56, 400, 26, '#9fb3a8', 600);
  put(Number(o.total).toFixed(2), 52, 500, 116, '#ffffff', 700, 480);
  put('zurepick.com · 18+ · Play responsibly', 56, 590, 22, '#9fb3a8', 600, 520);
  // right: the first games
  const L = o.legs, show = Math.min(4, L.length), rowH = 112, top = L.length > 4 ? 54 : 78;
  for (let k = 0; k < show; k++) {
    const l = L[k], y = top + k * (rowH + 12), mc = MIXC[l.k] || '#3ddc97';
    rr(600, y, 560, rowH, 22); x.fillStyle = 'rgba(255,255,255,.06)'; x.fill(); x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 2; x.stroke();
    rr(600, y + 18, 7, rowH - 36, 4); x.fillStyle = mc; x.fill();
    { const t = `${l.h} v ${l.a}`; let fz = 29; x.font = font(fz, 700); while (x.measureText(t).width > 340 && fz > 21) { fz -= 1; x.font = font(fz, 700); } put(t, 628, y + 46, fz, '#ffffff', 700, 340); }
    put(l.pick + (l.score ? ' · ' + l.score : ''), 628, y + 84, 26, mc, 700, 340);
    put(Number(l.od).toFixed(2), 1136, y + 66, 40, '#ffffff', 700, 120, 'right');
    if (l.mark === 'won' || l.mark === 'lost') { x.beginPath(); x.arc(1000, y + rowH / 2, 22, 0, 7); x.fillStyle = l.mark === 'won' ? '#1f9d63' : '#d94438'; x.fill(); x.font = `bold 28px ${MARK}`; x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(l.mark === 'won' ? '✔' : '✘', 1000, y + rowH / 2 + 10); x.textAlign = 'left'; }
  }
  if (L.length > show) put(`+ ${L.length - show} more game${L.length - show > 1 ? 's' : ''} on the full card`, 880, top + show * (rowH + 12) + 28, 26, '#9fb3a8', 600, 540, 'center');
  if (o.seal) { x.save(); x.translate(450, 452); x.rotate(-0.16); x.globalAlpha = .92; x.strokeStyle = o.seal.color; x.fillStyle = o.seal.color; x.lineWidth = 8; rr(-110, -48, 220, 96, 20); x.stroke(); x.lineWidth = 3; rr(-101, -39, 202, 78, 14); x.stroke(); x.font = font(58, 700); x.textAlign = 'center'; x.fillText(o.seal.text, 0, 20); x.restore(); }
  return cv.toBuffer('image/png');
}

// ZurePick API: serves each day's games with LIVE scores laid over the site's saved data, and keeps time for the Telegram posts.
import express from 'express';
import cors from 'cors';
import { mapStatus, rank } from './live.mjs';
import { matchesFor, liveNow, store, dayAt, dataJson } from './core.mjs';
import { startScheduler, restoreState, state, JOBS, dispatchUpdate } from './scheduler.mjs';
import { mountAdmin, initAdmin, configureAdmin, combosFor } from './admin.mjs';
import { build } from './posts.mjs';
import { enabled as memoryOn } from './persist.mjs';
import { TZ } from './core.mjs';
import { sendTelegram } from './scheduler.mjs';
import { cardCached, cardPage } from './cards.mjs';
import { aiBuild, aiPreview, aiPost, pageLive } from './aihub.mjs';

const PORT = process.env.PORT || 3000, app = express(); app.use(cors());
configureAdmin({ ai: { build: aiBuild, preview: aiPreview, post: aiPost, live: pageLive }, matchesFor, dataJson, dayAt, afterSave: () => dispatchUpdate(60000), jackpotAuto: async () => ((await dataJson('jackpot-auto.json')) || {}).ids || [],
  telegram: {
    status: () => { const lr = state.lastRun || {}, bad = Object.values(lr).find((x) => /^error/.test(x.result || '')); return { ready: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID), channel: process.env.TELEGRAM_CHANNEL || '', botSet: !!process.env.TELEGRAM_BOT_TOKEN, chatSet: !!process.env.TELEGRAM_CHAT_ID, memory: memoryOn() ? 'Supabase' : 'Not set', lastMorning: lr.slips?.at || null, lastResults: lr.daily?.at || null, problem: state.persistError || bad?.result || null }; },
    build: (mode) => build(mode, new Date(), { matchesFor, dataJson, dayAt, site: process.env.SITE_URL || 'https://zurepick.com', tz: TZ, combosFor }),
    send: (text) => sendTelegram(text),
  } });
const age = (k) => { const e = store.get(k); return { ageSec: e?.t ? Math.round((Date.now() - e.t) / 1000) : null, error: e?.err || null }; };

app.get('/api/health', (req, res) => res.json({ status: 'healthy', uptimeSec: Math.round(process.uptime()), live: age('live'), finished: age('fin'),
  telegram: { configured: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID), jobs: JOBS.map((j) => j.id + ' ' + String(j.h).padStart(2, '0') + ':' + String(j.m).padStart(2, '0')), sentToday: Object.keys(state.sent).filter((k) => k.endsWith(dayAt(Date.now()))), lastRun: state.lastRun },
  memory: { supabase: !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY), error: state.persistError || null }, dataRefresh: { configured: !!process.env.GITHUB_TOKEN, last: state.lastDispatch, error: state.dispatchError }, timestamp: new Date() }));

app.get('/api/matches', async (req, res) => {
  const date = /^\d{4}-\d\d-\d\d$/.test(req.query.date || '') ? req.query.date : dayAt(Date.now());
  res.set('Cache-Control', 'public, max-age=10'); res.json(await matchesFor(date));
});

app.get('/api/live', async (req, res) => {
  const l = await liveNow(); res.set('Cache-Control', 'public, max-age=10');
  res.json({ updated: l.t ? new Date(l.t).toISOString() : null, error: l.err, live: (l.v || []).filter((e) => rank(mapStatus(e)) == 2).map((e) => ({ id: e.id, home: e.home_team, away: e.away_team, score: [e.home_score, e.away_score], minute: e.current_minute, status: mapStatus(e) })) });
});

app.use(['/api/ai-chat'], (req, res) => res.status(410).json({ error: 'Retired. Use the AI Picker on the website.' }));
// Public card pages: the picture, and a share page whose preview tags make X show the card under a tweet.
const okId = (id) => /^[sp][\w-]{4,24}$/.test(id);
app.get('/card/:id.png', async (req, res) => {
  try { const id = req.params.id; const c = okId(id) && await cardCached(id); if (!c) return res.status(404).type('text').send('Card not found'); res.set('Cache-Control', 'public, max-age=60').type('png').send(c.png); }
  catch (e) { res.status(500).type('text').send('Could not draw the card'); }
});
app.get('/card/:id/share.png', async (req, res) => {
  try { const id = req.params.id; const c = okId(id) && await cardCached(id); if (!c) return res.status(404).type('text').send('Card not found'); res.set('Cache-Control', 'public, max-age=60').type('png').send(c.share()); }
  catch (e) { res.status(500).type('text').send('Could not draw the card'); }
});
app.get('/card/:id', async (req, res) => {
  try { const id = req.params.id; const c = okId(id) && await cardCached(id); if (!c) return res.status(404).type('text').send('Card not found'); res.set('Cache-Control', 'public, max-age=60').type('html').send(cardPage(id, c)); }
  catch (e) { res.status(500).type('text').send('Could not draw the card'); }
});
mountAdmin(app, express);
app.use((req, res) => res.status(404).json({ error: 'API route not found.' }));
app.listen(PORT, () => { console.log('ZurePick live API on port ' + PORT); liveNow(); initAdmin().catch(() => {}); restoreState().finally(startScheduler); });

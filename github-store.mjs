// Reads and writes data/overrides.json in the site repo. The admin is the only writer, so a conflict just re-reads the file's version and saves again.
import { emptyOverrides, normalize } from './overrides.mjs';
const PATH = 'data/overrides.json';
const repo = () => process.env.GITHUB_REPO || 'Sidolly20/zurepick-site';
const api = () => process.env.GITHUB_API_BASE || 'https://api.github.com';
const url = () => `${api()}/repos/${repo()}/contents/${PATH}`;
const headers = () => ({ Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'zurepick-admin', 'content-type': 'application/json' });
export const storeReady = () => !!process.env.GITHUB_TOKEN;

export async function readRemote(f = fetch) {
  const r = await f(url() + '?ref=main', { headers: headers(), signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return { o: emptyOverrides(), sha: null };
  if (!r.ok) throw new Error('GitHub read ' + r.status);
  const j = await r.json();
  const text = Buffer.from(j.content || '', 'base64').toString('utf8');
  return { o: normalize(JSON.parse(text || '{}')), sha: j.sha };
}

export async function writeRemote(o, sha, message, f = fetch) {
  const body = { message, content: Buffer.from(JSON.stringify(o, null, 2) + '\n').toString('base64'), branch: 'main' };
  if (sha) body.sha = sha;
  const r = await f(url(), { method: 'PUT', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (r.status === 409 || r.status === 422) return { conflict: true };
  if (!r.ok) throw new Error('GitHub write ' + r.status);
  const j = await r.json(); return { sha: j.content.sha };
}

// Runs Backstory.
//   /app/          the app: your upcoming meetings, their briefs, and settings
// Settings:
//   PORT, HOST              where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   BACKSTORY_PASSWORD      your password (needed when not on your own computer)
//   BACKSTORY_AI_KEY        your Claude or OpenAI API key (or enter it in Settings)
//   BACKSTORY_AI_PROVIDER   anthropic (default) or openai
//   BACKSTORY_AI_MODEL      a model name, if you want a different one from the default
//   BACKSTORY_SEARCH_KEY    your Brave Search or Tavily key (or enter it in Settings)
//   BACKSTORY_SEARCH_PROVIDER  brave (default) or tavily
//   BACKSTORY_EMAIL_KEY     your Resend key, to email briefs (or enter it in Settings)
//   BACKSTORY_AUTO          set to off to write briefs only when you press Write
//   BACKSTORY_DATA_DIR      where everything is kept (default ./data)
//   BACKSTORY_TRUST_PROXY   set to 1 behind a proxy such as Render's
//   BACKSTORY_SECRET        signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError } from './src/store.js';
import { ask, AiError } from './src/ai.js';
import { search, SearchError } from './src/search.js';
import { sendBrief, MailError } from './src/mail.js';
import { queries, briefAsk, briefText } from './src/brief.js';
import { appState, handle } from './src/api.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const KNOWN = (e) => e instanceof AiError || e instanceof SearchError || e instanceof MailError || e instanceof InputError;

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch } = {}) {
  const dir = dataDir ?? env.BACKSTORY_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.BACKSTORY_PASSWORD || '';
  const trustProxy = env.BACKSTORY_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const s = () => store.settings;
  const ai = () => ({ provider: env.BACKSTORY_AI_PROVIDER || s().ai.provider, model: env.BACKSTORY_AI_MODEL || s().ai.model, key: env.BACKSTORY_AI_KEY || s().ai.key, fetch: doFetch, apiBase: env.BACKSTORY_AI_BASE || undefined });
  const finder = () => ({ provider: env.BACKSTORY_SEARCH_PROVIDER || s().search.provider, key: env.BACKSTORY_SEARCH_KEY || s().search.key, fetch: doFetch, apiBase: env.BACKSTORY_SEARCH_BASE || undefined });
  const mailer = () => ({ key: env.BACKSTORY_EMAIL_KEY || s().email.key, from: s().email.from, to: s().email.to, fetch: doFetch, apiBase: env.BACKSTORY_EMAIL_BASE || undefined });

  /* ------------------------------------------------------------ the work */
  async function refreshCalendar() {
    const url = s().calendarUrl;
    if (!url) throw new InputError('Add your calendar\'s secret address in Settings first.');
    try {
      const res = await doFetch(url, { headers: { Accept: 'text/calendar, */*' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new InputError(`The calendar address answered ${res.status}. Check it's the secret address, and that it hasn't been reset.`);
      const text = await res.text();
      if (text.length > 15e6) throw new InputError('That calendar is too big to read.');
      store.setCalendar(text, 'url');
    } catch (e) {
      const msg = e instanceof InputError ? e.message : `Backstory couldn't read the calendar: ${e.message}`;
      store.calendarFailed(msg);
      throw new InputError(msg);
    }
  }
  /** Researches a meeting's guests and companies and writes its brief. */
  async function writeBrief(id) {
    const m = store.meeting(id);
    if (!m.external) throw new InputError('Backstory only writes briefs for meetings with people outside your company.');
    store.briefStarted(id, m.start);
    try {
      const sources = [];
      for (const q of queries(m)) {
        for (const r of await search(finder(), q.q, { count: 5 })) if (!sources.some((x) => x.url === r.url) && sources.length < 24) sources.push(r);
      }
      const raw = await ask(ai(), briefAsk(m, sources, { lastMet: store.history(), yourCompany: s().yourCompany }));
      return store.saveBrief(id, m, raw, sources);
    } catch (e) {
      if (!KNOWN(e)) log(e);
      store.briefFailed(id, KNOWN(e) ? e.message : 'Something went wrong. Try again.');
      throw KNOWN(e) ? new InputError(e.message) : e;
    }
  }
  async function emailBrief(id) {
    const m = store.meeting(id);
    if (m.status !== 'ready') throw new InputError('Write the brief first.');
    const when = new Date(m.start).toLocaleTimeString('en-GB', { timeZone: s().timeZone, hour: '2-digit', minute: '2-digit' });
    try { await sendBrief(mailer(), `Brief: ${m.title} at ${when}`, briefText(m, m.brief, { tz: s().timeZone })); } catch (e) { throw new InputError(e.message); }
    store.emailed(id);
  }
  // One piece of work at a time, so the same brief is never researched twice at once.
  let queue = Promise.resolve();
  const running = new Map();
  const once = (key, fn) => {
    if (!running.has(key)) { const p = (queue = queue.then(fn, fn)); running.set(key, p.finally(() => running.delete(key))); }
    return running.get(key);
  };
  /** Every few minutes: read the calendar, write the briefs that are due, and email them. */
  async function tick() {
    const t = now();
    store.tidy();
    if (s().calendarUrl && (!store.calendar.fetchedAt || t - Date.parse(store.calendar.fetchedAt) > 15 * 60e3) && !(store.calendar.triedAt && t - Date.parse(store.calendar.triedAt) < 15 * 60e3)) {
      try { await once('calendar', refreshCalendar); } catch { /* shown in the app */ }
    }
    const hours = s().hoursBefore;
    if (!hours || !ai().key || !finder().key) return;
    for (const m of store.meetings({ back: 0 })) {
      if (!m.external || m.skipped || m.start <= t || m.start - t > hours * 3600e3) continue;
      if (m.status === 'waiting') { try { await once(`brief:${m.id}`, () => writeBrief(m.id)); } catch { continue; } }
      const fresh = store.meeting(m.id);
      if (fresh.status === 'ready' && !fresh.emailedAt && mailer().key && mailer().to && mailer().from) { try { await once(`mail:${m.id}`, () => emailBrief(m.id)); } catch (e) { log(`Emailing a brief failed: ${e.message}`); } }
    }
  }

  /* ------------------------------------------------------------ HTTP */
  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readJson(req, max = 2e6) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big. Calendar files up to 15 MB work.'); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  const state = () => appState(store, { passwordSet: Boolean(password), env: { aiKey: env.BACKSTORY_AI_KEY || undefined, aiProvider: env.BACKSTORY_AI_PROVIDER || undefined, searchKey: env.BACKSTORY_SEARCH_KEY || undefined, searchProvider: env.BACKSTORY_SEARCH_PROVIDER || undefined, emailKey: env.BACKSTORY_EMAIL_KEY || undefined } });

  async function routes(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-backstory'] !== '1') return send(res, 403, { error: 'Sign in from the app.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set BACKSTORY_PASSWORD to sign in from another device.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 60 }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-backstory'] !== '1') return send(res, 403, { error: 'Changes must come from the app.' });

    if (route === '/api/state' && method === 'GET') return send(res, 200, state());
    if (route === '/api/calendar/refresh' && method === 'POST') { await once('calendar', refreshCalendar); return send(res, 200, state()); }
    if ((m = route.match(/^\/api\/meetings\/([a-f0-9]{16})\/write$/)) && method === 'POST') { await once(`brief:${m[1]}`, () => writeBrief(m[1])); return send(res, 200, state()); }
    if ((m = route.match(/^\/api\/meetings\/([a-f0-9]{16})\/email$/)) && method === 'POST') { await once(`mail:${m[1]}`, () => emailBrief(m[1])); return send(res, 200, state()); }
    if ((m = route.match(/^\/api\/meetings\/([a-f0-9]{16})\/brief\.txt$/)) && method === 'GET') {
      const mt = store.meeting(m[1]);
      if (!mt.brief) throw new InputError('There\'s no brief for that meeting.');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="brief.txt"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(briefText(mt, mt.brief, { tz: s().timeZone }));
    }
    const body = method === 'GET' || method === 'DELETE' ? {} : await readJson(req, route === '/api/calendar/file' ? 16e6 : 2e6);
    const r = handle(store, method, route, body);
    if (r) return send(res, r.status, { ...state(), ...r.data });
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await routes(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') return redirect(res, '/app/');
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  // Briefs that were being researched when Backstory stopped can be written again.
  for (const b of Object.values(store.briefs)) if (b.status === 'researching') b.status = 'waiting';
  Object.assign(server, { store, password, tick });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Backstory is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No BACKSTORY_PASSWORD set, so it only works from this computer.');
  });
  if (process.env.BACKSTORY_AUTO !== 'off') {
    const run = () => server.tick().catch((e) => console.log(e));
    setTimeout(run, 5000).unref();
    setInterval(run, 5 * 60e3).unref();
  }
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}

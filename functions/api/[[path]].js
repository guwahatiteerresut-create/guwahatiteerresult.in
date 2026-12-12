// language: JavaScript (Cloudflare Pages Function), file: functions/api/[[path]].js
// Backend for guwahatiteerresult.in running entirely on Cloudflare's free tier.
// Storage: a single KV namespace (GT_STORE) holding one JSON document, plus
// per-key records for sessions and login attempts. No server, no database to
// provision, no PC that has to stay on.

const DEFAULT_CONFIG = { adminUsername: 'admin', adminPassword: 'guwahati@2026' };
const SESSION_TTL = 8 * 3600;
const MAX_FAILS = 5;
const LOCK_SECONDS = 600;

const HEX = /^#[0-9a-fA-F]{6}$/;
const STATUSES = new Set(['draft', 'live']);

const DEFAULT_THEME = { brand: '#00695c', deep: '#004d40', mid: '#00897b', soft: '#e0f2f1', line: '#b2dfdb' };
const DEFAULT_SITE = {
  name: 'Dispur Teer Result', brandName: 'DispurTeerResult', domain: 'guwahatiteerresult.in',
  ticker1: 'Dispur Teer Result: numbers posted the minute each round closes',
  ticker2: 'First round 4:00 PM • Second round 5:00 PM • no draw on Sunday',
  ticker3: 'Common number, house-ending and previous result list updated daily',
  notice: 'Results are logged after each round closes. No draw on Sunday.',
  footer: 'We do not conduct draws, accept stakes or hold money. Play responsibly.',
  phone: '', email: '', whatsapp: '', telegram: ''
};
const DEFAULT_PAGES = {
  home: { title: 'Dispur Teer Result Today {date} | Teer Common Number | Previous Result List', h1: 'Dispur Teer Result Today {date} | Teer Common Number | Previous Result List' },
  history: { title: 'Dispur Teer Result History — All Previous Results', h1: 'Dispur Teer Result History' },
  record: { title: 'Dispur Teer Result Record — Full Draw History', h1: 'Dispur Teer Result Record' },
  target: { title: 'Dispur Teer Target Number — Chart & Reference', h1: 'Dispur Teer Target Number' },
  about: { title: 'About Dispur Teer — How the Draw Works', h1: 'About Dispur Teer' },
  contact: { title: 'Contact — Dispur Teer Result', h1: 'Contact' },
  blog: { title: 'Dispur Teer Blog — News & Guides', h1: 'Dispur Teer Blog' }
};
const DEFAULT_SETTINGS = { fr: '16:00', sr: '17:00', theme: { ...DEFAULT_THEME }, site: { ...DEFAULT_SITE }, pages: structuredClone(DEFAULT_PAGES) };
const SITE_KEYS = Object.keys(DEFAULT_SITE);
const THEME_KEYS = Object.keys(DEFAULT_THEME);
const PAGE_KEYS = Object.keys(DEFAULT_PAGES);

/* ---------- helpers ---------- */

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
  });
}

async function readBody(request, limit = 16384) {
  const text = await request.text();
  if (text.length > limit) throw new Error('body too large');
  if (text === '') return {};
  try { const d = JSON.parse(text); if (d && typeof d === 'object') return d; } catch {}
  throw new Error('Body must be a JSON object.');
}

function toHex(b) { return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); }
function fromHex(h) { const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16); return out; }
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function hashPassword(plain) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(plain), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return 'pbkdf2$' + toHex(salt) + '$100000$' + toHex(new Uint8Array(bits));
}
async function verifyPassword(plain, stored) {
  if (!stored || typeof stored !== 'string' || !stored.startsWith('pbkdf2$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const salt = fromHex(parts[1]); const iters = Number(parts[2]); const hash = parts[3];
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(plain), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' }, key, 256);
  return timingSafeEqual(toHex(new Uint8Array(bits)), hash);
}

function cleanText(v, max, label) {
  const s = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (s.length > max) throw new Error(label + ' is too long (max ' + max + ' chars).');
  if (s.includes('<') || s.includes('>')) throw new Error(label + ' cannot contain < or >.');
  return s;
}
function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}
function cleanColour(v, label) {
  const s = String(v || '').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new Error(label + ' must be a hex colour like #00695c.');
  return s.toLowerCase();
}
function cleanTime(v, label) {
  const s = String(v || '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error(label + ' must be HH:MM (24h)');
  return s;
}
function cleanRound(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  if (!/^\d{1,2}$/.test(s) || Number(s) > 99) throw new Error(label + ' must be 0-99');
  return String(Number(s)).padStart(2, '0');
}
function validDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
}
function istNow() { return new Date(Date.now() + 19800000).toISOString(); }
function istToday() { return new Date(Date.now() + 19800000).toISOString().slice(0, 10); }

/* ---------- release scheduling: a round is stored now, shown only after its draw time ---------- */

const DEFAULT_RELEASE = { r1: '16:00', r2: '17:00' };

function normRelease(v) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(v || '').trim());
  return m ? m[1] + ':' + m[2] : null;
}

function releaseMs(date, key, row) {
  const hhmm = normRelease(row && row[key === 'r1' ? 'rel1' : 'rel2']) || DEFAULT_RELEASE[key];
  const ms = Date.parse(String(date) + 'T' + hhmm + ':00+05:30');
  return Number.isFinite(ms) ? ms : 0;
}

function roundReleasedAt(row, key, now) {
  return now >= releaseMs(row.date, key, row);
}

function maskRow(row, now) {
  const ok1 = roundReleasedAt(row, 'r1', now);
  const ok2 = roundReleasedAt(row, 'r2', now);
  return {
    date: row.date,
    r1: ok1 ? row.r1 : null,
    r2: ok2 ? row.r2 : null,
    status: row.status,
    rel1: row.rel1 || DEFAULT_RELEASE.r1,
    rel2: row.rel2 || DEFAULT_RELEASE.r2,
    pending: { r1: !ok1 && row.r1 !== null, r2: !ok2 && row.r2 !== null },
  };
}

function normaliseSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = { fr: DEFAULT_SETTINGS.fr, sr: DEFAULT_SETTINGS.sr, theme: { ...DEFAULT_THEME }, site: { ...DEFAULT_SITE }, pages: structuredClone(DEFAULT_PAGES) };
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.fr || ''))) out.fr = s.fr;
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.sr || ''))) out.sr = s.sr;
  if (s.theme && typeof s.theme === 'object') for (const k of THEME_KEYS) if (HEX.test(String(s.theme[k] || ''))) out.theme[k] = String(s.theme[k]).toLowerCase();
  if (s.site && typeof s.site === 'object') for (const k of SITE_KEYS) if (typeof s.site[k] === 'string') out.site[k] = s.site[k].slice(0, 400);
  if (s.pages && typeof s.pages === 'object') for (const k of PAGE_KEYS) if (s.pages[k] && typeof s.pages[k] === 'object') for (const f of ['title', 'h1']) if (typeof s.pages[k][f] === 'string' && s.pages[k][f].trim()) out.pages[k][f] = s.pages[k][f].slice(0, 200);
  return out;
}
function hydratePost(p) {
  if (!p || typeof p !== 'object') return null;
  const slug = String(p.slug || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) return null;
  const title = String(p.title || '').slice(0, 140);
  if (!title) return null;
  return { slug, title, excerpt: String(p.excerpt || '').slice(0, 300), body: String(p.body || '').slice(0, 60000), status: STATUSES.has(p.status) ? p.status : 'draft', created: p.created || null, updated: p.updated || null };
}
function hydrate(parsed) {
  const rows = Array.isArray(parsed?.results) ? parsed.results : [];
  const store = { updated: parsed?.updated || null, settings: normaliseSettings(parsed?.settings), results: [], posts: [] };
  for (const r of rows) {
    if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) continue;
    store.results.push({ date: r.date, r1: /^\d{2}$/.test(String(r.r1)) ? String(r.r1) : null, r2: /^\d{2}$/.test(String(r.r2)) ? String(r.r2) : null, rel1: normRelease(r.rel1), rel2: normRelease(r.rel2), status: STATUSES.has(r.status) ? r.status : 'live' });
  }
  for (const p of (Array.isArray(parsed?.posts) ? parsed.posts : [])) { const hp = hydratePost(p); if (hp) store.posts.push(hp); }
  return store;
}
function emptyStore() { return { updated: null, settings: structuredClone(DEFAULT_SETTINGS), results: [], posts: [] }; }

function liveRows(store) { return store.results.filter(r => r.status === 'live'); }
function publicSnapshot(store) {
  const now = Date.now();
  return { updated: store.updated, settings: store.settings, results: liveRows(store).map(r => maskRow(r, now)) };
}

/* ---------- KV store access ---------- */

const STORE_KEY = 'store';
const CONFIG_KEY = 'config';

async function getConfig(env) {
  let cfg = await env.GT_STORE.get(CONFIG_KEY, 'json');
  if (!cfg) {
    const hash = await hashPassword(DEFAULT_CONFIG.adminPassword);
    cfg = { adminUsername: DEFAULT_CONFIG.adminUsername, adminPasswordHash: hash };
    await kvPut(env, CONFIG_KEY, JSON.stringify(cfg));
  }
  return cfg;
}
async function readStore(env) {
  for (let i = 0; i < 3; i++) {
    try {
      const raw = await env.GT_STORE.get(STORE_KEY, 'json');
      if (raw) return hydrate(raw);
    } catch {}
    if (i < 2) await new Promise(r => setTimeout(r, 200 * (i + 1)));
  }
  return emptyStore();
}
async function kvPut(env, key, value, options = {}) {
  for (let i = 0; i < 3; i++) {
    try {
      await env.GT_STORE.put(key, value, options);
      return;
    } catch (e) {
      if (i === 2) throw new Error('Storage is busy. Try again in a moment.');
      await new Promise(r => setTimeout(r, 300 * (i + 1)));
    }
  }
}

async function writeStore(env, store) {
  if (!store.results || store.results.length === 0) {
    try {
      const existing = await env.GT_STORE.get(STORE_KEY, 'json');
      if (existing && Array.isArray(existing.results) && existing.results.length > 0) {
        throw new Error('Refusing to overwrite existing results with an empty store.');
      }
    } catch (e) {
      if (e && e.message && e.message.includes('Refusing')) throw e;
    }
  }
  try {
    const latest = await env.GT_STORE.get(STORE_KEY, 'json');
    if (latest && Array.isArray(latest.results)) {
      const localDates = new Set(store.results.map(function(r) { return r.date; }));
      for (const r of latest.results) {
        if (!localDates.has(r.date)) store.results.push(r);
      }
      const localSlugs = new Set(store.posts.map(function(p) { return p.slug; }));
      for (const p of (Array.isArray(latest.posts) ? latest.posts : [])) {
        if (!localSlugs.has(p.slug)) store.posts.push(p);
      }
    }
  } catch (e) {}
  try {
    const prev = await env.GT_STORE.get(STORE_KEY, 'json');
    if (prev) {
      await kvPut(env, 'store:backup:' + Date.now(), JSON.stringify(prev), { expirationTtl: 30 * 86400 });
    }
  } catch (e) {}
  store.results.sort(function(a, b) { return a.date < b.date ? 1 : -1; });
  store.updated = istNow();
  await kvPut(env, STORE_KEY, JSON.stringify(store));
  try { await kvPut(env, 'public_snapshot', JSON.stringify(publicSnapshot(store))); } catch (e) {}
}
async function commit(env, mutate) {
  const store = await readStore(env);
  try {
    const out = await mutate(store);
    await writeStore(env, store);
    return out;
  } catch (err) {
    throw err;
  }
}

/* ---------- auth ---------- */

function clientIp(request) {
  const a = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
  if (!a.includes(':')) return a;
  return a.split(':').slice(0, 4).join(':') + '::/64';
}
function sameOrigin(request) {
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.get('Origin');
  const referer = request.headers.get('Referer');
  const src = origin || referer;
  if (!src) return true;
  if (src === 'null') return false;
  try {
    const u = new URL(src);
    const host = request.headers.get('Host') || '';
    return u.host.toLowerCase() === host.toLowerCase();
  } catch { return false; }
}
async function isAuthed(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)gt_admin=([^;]+)/);
  if (!m) return false;
  const token = m[1];
  const sess = await env.GT_STORE.get('session:' + token, 'json');
  if (!sess) return false;
  if (Date.now() / 1000 - (sess.seen || 0) > SESSION_TTL) {
    await env.GT_STORE.delete('session:' + token);
    return false;
  }
  sess.seen = Date.now() / 1000;
  await kvPut(env, 'session:' + token, JSON.stringify(sess), { expirationTtl: SESSION_TTL });
  return true;
}
async function newSession(env, user, ip) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await kvPut(env, 'session:' + token, JSON.stringify({ user, seen: Date.now() / 1000, ip }), { expirationTtl: SESSION_TTL });
  return token;
}
async function dropSession(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)gt_admin=([^;]+)/);
  if (m) await env.GT_STORE.delete('session:' + m[1]);
}
async function loginLocked(env, ip) {
  const a = await env.GT_STORE.get('attempts:' + ip, 'json');
  if (!a) return 0;
  const left = (a.until || 0) - Date.now() / 1000;
  return left > 0 ? left : 0;
}
async function noteFailure(env, ip) {
  const a = (await env.GT_STORE.get('attempts:' + ip, 'json')) || { fails: 0, until: 0 };
  a.fails = (a.fails || 0) + 1;
  if (a.fails >= MAX_FAILS) { a.until = Date.now() / 1000 + LOCK_SECONDS; a.fails = 0; }
  await kvPut(env, 'attempts:' + ip, JSON.stringify(a), { expirationTtl: LOCK_SECONDS + 60 });
}
async function clearFailures(env, ip) { await env.GT_STORE.delete('attempts:' + ip); }

function cookieHeader(token, maxAge, secure) {
  return `gt_admin=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

/* ---------- settings merge ---------- */

function mergeSettings(body, current) {
  const next = JSON.parse(JSON.stringify(current));
  if (body.fr !== undefined || body.sr !== undefined) {
    next.fr = cleanTime(body.fr !== undefined ? body.fr : next.fr, 'First round');
    next.sr = cleanTime(body.sr !== undefined ? body.sr : next.sr, 'Second round');
  }
  if (body.theme !== undefined) {
    if (!body.theme || typeof body.theme !== 'object') throw new Error('theme must be an object.');
    for (const k of Object.keys(body.theme)) {
      if (!THEME_KEYS.includes(k)) throw new Error('Unknown theme key: ' + k);
      if (body.theme[k] !== undefined && body.theme[k] !== '') next.theme[k] = cleanColour(body.theme[k], k);
    }
  }
  if (body.site !== undefined) {
    if (!body.site || typeof body.site !== 'object') throw new Error('site must be an object.');
    for (const k of Object.keys(body.site)) {
      if (!SITE_KEYS.includes(k)) throw new Error('Unknown site field: ' + k);
      if (body.site[k] !== undefined) {
        const max = (k === 'phone' || k === 'email' || k === 'whatsapp' || k === 'telegram') ? 120 : 300;
        next.site[k] = cleanText(body.site[k], max, k);
      }
    }
  }
  if (body.pages !== undefined) {
    if (!body.pages || typeof body.pages !== 'object') throw new Error('pages must be an object.');
    for (const k of Object.keys(body.pages)) {
      if (!PAGE_KEYS.includes(k)) throw new Error('Unknown page: ' + k);
      const p = body.pages[k];
      if (!p || typeof p !== 'object') throw new Error('pages.' + k + ' must be an object.');
      for (const f of Object.keys(p)) {
        if (f !== 'title' && f !== 'h1') throw new Error('Unknown page field: ' + f);
        if (p[f] !== undefined) next.pages[k][f] = cleanText(p[f], 200, k + '.' + f);
      }
    }
  }
  return next;
}

function upsertRow(store, date, r1, r2, status, rel) {
  let row = store.results.find(r => r.date === date);
  if (!row) { row = { date, r1: null, r2: null, rel1: null, rel2: null, status: 'draft' }; store.results.push(row); }
  if (r1 !== null) row.r1 = r1;
  if (r2 !== null) row.r2 = r2;
  if (rel && normRelease(rel.r1)) row.rel1 = normRelease(rel.r1);
  if (rel && normRelease(rel.r2)) row.rel2 = normRelease(rel.r2);
  if (STATUSES.has(status)) row.status = status;
  return row;
}

/* ---------- main handler ---------- */

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const segments = (context.params?.path || []);
  const path = '/api/' + segments.join('/');
  const method = request.method.toUpperCase();
  const ip = clientIp(request);

  const adminUsername = (await getConfig(env)).adminUsername;

  const respond = (data, status = 200, headers = {}) => json(data, status, headers);

  // GET /api/results
  if (path === '/api/results' && method === 'GET') {
    const store = await readStore(env);
    return respond(publicSnapshot(store));
  }
  // GET /api/settings
  if (path === '/api/settings' && method === 'GET') {
    const store = await readStore(env);
    return respond({ settings: store.settings, updated: store.updated });
  }
  // GET /api/admin/results
  if (path === '/api/admin/results' && method === 'GET') {
    if (!(await isAuthed(request, env))) return respond({ error: 'Sign in first.' }, 401);
    const store = await readStore(env);
    return respond({ updated: store.updated, settings: store.settings, results: store.results, counts: { total: store.results.length, live: liveRows(store).length, draft: store.results.filter(r => r.status === 'draft').length } });
  }
  // GET /api/posts
  if (path === '/api/posts' && method === 'GET') {
    const store = await readStore(env);
    const posts = store.posts.filter(p => p.status === 'live').sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || ''))).map(p => ({ slug: p.slug, title: p.title, excerpt: p.excerpt, updated: p.updated, created: p.created }));
    return respond({ posts });
  }
  // GET /api/posts/:slug
  if (path.startsWith('/api/posts/') && method === 'GET') {
    const slug = decodeURIComponent(path.slice('/api/posts/'.length));
    const store = await readStore(env);
    const post = store.posts.find(p => p.slug === slug && p.status === 'live');
    if (!post) return respond({ error: 'Post not found.' }, 404);
    return respond({ post });
  }
  // GET /api/admin/posts
  if (path === '/api/admin/posts' && method === 'GET') {
    if (!(await isAuthed(request, env))) return respond({ error: 'Sign in first.' }, 401);
    const store = await readStore(env);
    const posts = [...store.posts].sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')));
    return respond({ posts });
  }
  // GET /api/external-results — Shillong only (live display, never in history)
  //
  // Source: shillong-teer-ground.com. It publishes a dated "Shillong Teer Result Today"
  // box plus a dated history table. A number is published only when all of these hold:
  //   1. the row or box carries TODAY's date (the box heading rolls at midnight even
  //      when the numbers have not — that is how a stale number used to leak through)
  //   2. the cell holds exactly two digits ("xx" / "OFF" means not out yet)
  //   3. that round's scheduled time has passed — F/R 15:30, S/R 16:20 IST
  //   4. F/R appears before S/R; a second round never shows without a first
  // When the history table already has today's row, that row wins over the box.
  // Anything else returns null and the page prints XX. The KV cache is same-day only and
  // is written exclusively from values that already cleared every gate.
  if (path === '/api/external-results' && method === 'GET') {
    const today = istToday();
    const istClock = istNow();
    const nowMin = Number(istClock.slice(11, 13)) * 60 + Number(istClock.slice(14, 16));
    const ROUNDS = { fr: 15 * 60 + 30, sr: 16 * 60 + 20 };
    const display = today.split('-').reverse().join('.');
    const blank = () => ({ date: today, dateDisplay: display, shillong: { fr: null, sr: null }, source: null, updated: istClock });
    let cached = null, override = null;
    try { cached = await env.GT_STORE.get('external_results_v2', 'json'); } catch (e) {}
    try { override = await env.GT_STORE.get('external_override', 'json'); } catch (e) {}
    const usable = c => (c && c.date === today ? c : null);
    cached = usable(cached);
    override = usable(override);

    let data;
    try {
      const res = await fetch('https://shillong-teer-ground.com/', { cf: { cacheTtl: 60 } });
      if (!res.ok) throw new Error('source ' + res.status);
      const html = await res.text();

      const strip = s => String(s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
        .replace(/^[>\s]+/, '').replace(/\s+/g, ' ').trim();
      const two = v => (/^\d{2}$/.test(v || '') ? v : null);
      const isoFrom = (d, m, y) => y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');

      // the Shillong box: heading, date in brackets, then a two-row table
      function liveBox() {
        const marker = html.match(/<strong>\s*SHILLONG TEER RESULT TODAY\s*<\/strong>/i);
        if (!marker) return null;
        const seg = html.slice(marker.index, marker.index + 3000);
        const dm = seg.match(/\((\d{1,2})-(\d{1,2})-(\d{4})\)/);
        if (!dm) return null;
        const cells = (seg.split(/<tr/i)[2] || '').split(/<\/td>/i).map(strip);
        return { date: isoFrom(dm[1], dm[2], dm[3]), fr: two(cells[0]), sr: two(cells[1]) };
      }

      // the dated history table, anchored so a neighbour market's rows never bleed in
      function historyRow() {
        let at = html.indexOf('id="shillong-result-table"');
        if (at < 0) at = html.indexOf("id='shillong-result-table'");
        if (at < 0) return null;
        const end = html.indexOf('</table>', at);
        const seg = end < 0 ? html.slice(at) : html.slice(at, end);
        const re = /<td[^>]*>\s*(\d{1,2})-(\d{1,2})-(\d{4})\s*<\/td>\s*<td[^>]*>([^<]*)<\/td>\s*<td[^>]*>([^<]*)<\/td>/g;
        let m;
        while ((m = re.exec(seg))) {
          if (isoFrom(m[1], m[2], m[3]) === today) {
            return { fr: two(strip(m[4])), sr: two(strip(m[5])) };
          }
        }
        return null;
      }

      const hist = historyRow();
      const box = liveBox();
      let fr = null, sr = null;
      if (hist) {
        fr = hist.fr; sr = hist.sr;
      } else if (box && box.date === today) {
        fr = box.fr; sr = box.sr;
      }
      if (!fr || nowMin < ROUNDS.fr) fr = null;
      if (!sr || nowMin < ROUNDS.sr || !fr) sr = null;

      if (!fr) {
        // the source answered but has not published today's number yet — XX, and the
        // source field still records that we reached it (null means fetch failed)
        data = cached || Object.assign(blank(), { source: 'shillong-teer-ground.com' });
      } else {
        data = { date: today, dateDisplay: display, shillong: { fr, sr }, source: 'shillong-teer-ground.com', updated: istClock };
        const same = cached
          && JSON.stringify(cached.shillong) === JSON.stringify(data.shillong);
        if (!same) { try { await kvPut(env, 'external_results_v2', JSON.stringify(data)); } catch (e) {} }
      }
    } catch (e) {
      data = cached || blank();
    }

    // admin-pinned numbers win over the source (used when the source lags or mislabels)
    if (override && override.shillong && (override.shillong.fr || override.shillong.sr)) {
      data = {
        date: today,
        dateDisplay: display,
        shillong: {
          fr: override.shillong.fr ? String(override.shillong.fr) : data.shillong.fr,
          sr: override.shillong.sr ? String(override.shillong.sr) : data.shillong.sr
        },
        source: 'admin',
        updated: data.updated
      };
    }
    data.pending = { shillong: { fr: !data.shillong.fr, sr: !data.shillong.sr } };
    return respond(data);
  }

  // POST /api/external-override — pin today's Shillong numbers by hand.
  // Used when the source feed lags, mislabels, or is down. Admin only, display only,
  // never written into the history table. Send an empty body to clear it.
  if (path === '/api/external-override' && method === 'POST') {
    let body; try { body = await readBody(request, 2048); } catch (e) { return respond({ error: e.message }, 400); }
    const date = String(body.date || istToday());
    if (!validDate(date)) return respond({ error: 'Date must be YYYY-MM-DD.' }, 400);
    const two = v => { const s = String(v == null ? '' : v).trim(); return /^\d{2}$/.test(s) ? s : null; };
    const sh = body.shillong || {};
    const entry = { date, shillong: { fr: two(sh.fr), sr: two(sh.sr) } };
    if (!entry.shillong.fr && !entry.shillong.sr) {
      await env.GT_STORE.delete('external_override');
      return respond({ ok: true, cleared: true });
    }
    entry.updated = istNow();
    await kvPut(env, 'external_override', JSON.stringify(entry));
    return respond({ ok: true, override: entry });
  }

  if (path === '/api/login' && method === 'POST') {
    const cfg = await getConfig(env);
    const locked = await loginLocked(env, ip);
    if (locked > 0) return respond({ error: 'Too many wrong passwords. Locked for ' + Math.ceil(locked / 60) + ' more minute(s).' }, 429, { 'Retry-After': String(locked) });
    let body; try { body = await readBody(request, 4096); } catch (e) { return respond({ error: e.message }, 400); }
    const givenUser = String(body.username || '');
    const givenPass = String(body.password || '');
    const userOk = givenUser === cfg.adminUsername;
    const passOk = await verifyPassword(givenPass, cfg.adminPasswordHash);
    if (!(userOk && passOk)) {
      await noteFailure(env, ip);
      await new Promise(r => setTimeout(r, 400));
      return respond({ error: 'Wrong username or password.' }, 401);
    }
    await clearFailures(env, ip);
    const token = await newSession(env, cfg.adminUsername, ip);
    return respond({ ok: true, user: cfg.adminUsername }, 200, { 'Set-Cookie': cookieHeader(token, SESSION_TTL, request.url.startsWith('https')) });
  }
  // POST /api/logout
  if (path === '/api/logout' && method === 'POST') {
    await dropSession(request, env);
    const secure = request.url.startsWith('https');
    return respond({ ok: true }, 200, { 'Set-Cookie': `gt_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}` });
  }

  // guarded writes
  const isWrite = ['/api/results', '/api/settings', '/api/backup', '/api/posts', '/api/admin/password', '/api/admin/purge-drafts', '/api/external-override'].includes(path)
    || path.startsWith('/api/results/') || path.startsWith('/api/posts/');
  if (isWrite) {
    if (!(await isAuthed(request, env))) return respond({ error: 'Sign in first.' }, 401);
    if (!sameOrigin(request)) return respond({ error: 'Cross-origin write refused.' }, 403);
  }

  // POST /api/results
  if (path === '/api/results' && method === 'POST') {
    let body; try { body = await readBody(request); } catch (e) { return respond({ error: e.message }, 400); }
    const date = String(body.date || '');
    if (!validDate(date)) return respond({ error: 'Date must be YYYY-MM-DD.' }, 400);
    let r1, r2;
    try { r1 = cleanRound(body.r1, '1st round'); r2 = cleanRound(body.r2, '2nd round'); } catch (e) { return respond({ error: e.message }, 400); }
    if (r1 === null && r2 === null) return respond({ error: 'Enter at least one round.' }, 400);
    let row;
    try {
      row = await commit(env, async (store) => upsertRow(store, date, r1, r2, body.status, { r1: body.rel1, r2: body.rel2 }));
    } catch (e) { return respond({ error: e.message }, 400); }
    const fresh = await readStore(env);
    return respond({ ok: true, row, updated: fresh.updated });
  }
  // POST /api/results/:date/status
  if (path.startsWith('/api/results/') && path.endsWith('/status') && method === 'POST') {
    const date = decodeURIComponent(path.slice('/api/results/'.length, -'/status'.length));
    if (!validDate(date)) return respond({ error: 'Bad date.' }, 400);
    let body; try { body = await readBody(request, 2048); } catch (e) { return respond({ error: e.message }, 400); }
    const status = body.status;
    if (!STATUSES.has(status)) return respond({ error: 'status must be draft or live.' }, 400);
    let row;
    try {
      row = await commit(env, async (store) => {
        const r = store.results.find(x => x.date === date);
        if (!r) throw new Error('No entry for that date.');
        if (status === 'live' && r.r1 === null && r.r2 === null) throw new Error('Enter a number before publishing.');
        r.status = status;
        return r;
      });
    } catch (e) { return respond({ error: e.message }, 400); }
    const fresh = await readStore(env);
    return respond({ ok: true, row, updated: fresh.updated });
  }
  // POST /api/settings
  if (path === '/api/settings' && method === 'POST') {
    let body; try { body = await readBody(request); } catch (e) { return respond({ error: e.message }, 400); }
    const store = await readStore(env);
    let next;
    try { next = mergeSettings(body, store.settings); } catch (e) { return respond({ error: e.message }, 400); }
    await commit(env, async (s) => { s.settings = next; return true; });
    return respond({ ok: true, settings: next });
  }
  // POST /api/posts
  if (path === '/api/posts' && method === 'POST') {
    let body; try { body = await readBody(request, 80 * 1024); } catch (e) { return respond({ error: e.message }, 400); }
    let title, excerpt, text;
    try {
      title = cleanText(body.title, 140, 'Title');
      excerpt = cleanText(body.excerpt || '', 300, 'Excerpt');
      text = String(body.body || '').replace(/\r\n/g, '\n').trim();
      if (title.length < 3) throw new Error('Title needs at least 3 characters.');
      if (!text) throw new Error('Post body is empty.');
      if (text.length > 60000) throw new Error('Post body is too long (60,000 chars max).');
    } catch (e) { return respond({ error: e.message }, 400); }
    const status = STATUSES.has(body.status) ? body.status : 'draft';
    const original = String(body.original || '').trim();
    const store = await readStore(env);
    let existingIndex = null;
    if (original) {
      existingIndex = store.posts.findIndex(p => p.slug === original);
      if (existingIndex === -1) return respond({ error: 'That post no longer exists.' }, 404);
    }
    let slug = slugify((String(body.slug || '').trim()) || title);
    if (!slug) return respond({ error: 'Could not build a URL from that title — set a slug.' }, 400);
    const taken = store.posts.some((p, i) => p.slug === slug && i !== existingIndex);
    if (taken) {
      if (existingIndex !== null) return respond({ error: 'Another post already uses that slug.' }, 409);
      let n = 2;
      while (store.posts.some(p => p.slug === slug + '-' + n)) n++;
      slug = slug + '-' + n;
    }
    const now = istNow();
    const post = existingIndex !== null ? store.posts[existingIndex] : { slug, created: now, updated: now };
    post.slug = slug; post.title = title;
    post.excerpt = excerpt || text.replace(/\s+/g, ' ').slice(0, 160);
    post.body = text; post.status = status; post.updated = now;

    await commit(env, async (s) => {
      if (existingIndex === null) s.posts.push(post); else s.posts[existingIndex] = post;
      return post;
    });
    return respond({ ok: true, post });
  }
  // DELETE /api/posts/:slug
  if (path.startsWith('/api/posts/') && method === 'DELETE') {
    const slug = decodeURIComponent(path.slice('/api/posts/'.length));
    let removed = 0;
    try {
      removed = await commit(env, async (store) => {
        const before = store.posts.length;
        store.posts = store.posts.filter(p => p.slug !== slug);
        return before - store.posts.length;
      });
    } catch (e) { return respond({ error: e.message }, 400); }
    if (!removed) return respond({ error: 'Post not found.' }, 404);
    return respond({ ok: true, removed });
  }
  // POST /api/backup
  if (path === '/api/backup' && method === 'POST') {
    const store = await readStore(env);
    const name = 'backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    await kvPut(env, 'backup:' + name, JSON.stringify(store));
    return respond({ ok: true, file: name, rows: store.results.length });
  }
  // POST /api/admin/purge-drafts
  if (path === '/api/admin/purge-drafts' && method === 'POST') {
    const snap = await readStore(env);
    await kvPut(env, 'backup:pre-purge-' + Date.now() + '.json', JSON.stringify(snap));
    const removed = await commit(env, async (store) => {
      const before = store.results.length;
      store.results = store.results.filter(r => r.status !== 'draft');
      return before - store.results.length;
    });
    return respond({ ok: true, removed, backup: 'pre-purge' });
  }
  // POST /api/admin/password
  if (path === '/api/admin/password' && method === 'POST') {
    let body; try { body = await readBody(request, 4096); } catch (e) { return respond({ error: e.message }, 400); }
    const current = String(body.current || '');
    const next = String(body.next || '');
    const cfg = await getConfig(env);
    const ok = await verifyPassword(current, cfg.adminPasswordHash);
    if (!ok) return respond({ error: 'Current password is wrong.' }, 401);
    if (next.length < 8) return respond({ error: 'New password must be at least 8 characters.' }, 400);
    if (next.length > 128) return respond({ error: 'New password is too long.' }, 400);
    cfg.adminPasswordHash = await hashPassword(next);
    await kvPut(env, CONFIG_KEY, JSON.stringify(cfg));
    // kill all sessions so the new password takes effect everywhere
    try {
      let cursor;
      do {
        const list = await env.GT_STORE.list({ prefix: 'session:', cursor });
        for (const k of (list.keys || [])) await env.GT_STORE.delete(k.name);
        cursor = list.list_complete ? undefined : list.cursor;
      } while (cursor);
    } catch {}
    return respond({ ok: true });
  }
  // GET /api/admin/export
  if (path === '/api/admin/export' && method === 'GET') {
    if (!(await isAuthed(request, env))) return respond({ error: 'Sign in first.' }, 401);
    const store = await readStore(env);
    return new Response(JSON.stringify(store), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="guwahatiteer-database.json"', 'Cache-Control': 'no-store' } });
  }
  // DELETE /api/results/:date
  if (path.startsWith('/api/results/') && method === 'DELETE') {
    const date = decodeURIComponent(path.slice('/api/results/'.length));
    if (!validDate(date)) return respond({ error: 'Bad date.' }, 400);
    let removed = 0;
    try {
      removed = await commit(env, async (store) => {
        const before = store.results.length;
        store.results = store.results.filter(r => r.date !== date);
        return before - store.results.length;
      });
    } catch (e) { return respond({ error: e.message }, 400); }
    if (!removed) return respond({ error: 'No entry for that date.' }, 404);
    return respond({ ok: true, removed });
  }

  return respond({ error: 'Unknown endpoint.' }, 404);
  } catch (e) { return new Response(JSON.stringify({ error: String(e && e.message ? e.message : e) }), { status: 500, headers: { "Content-Type": "application/json" } }); }
}


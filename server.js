#!/usr/bin/env node
/* language: JavaScript (Node), file: server.js
   Zero-dependency server + local JSON database for guwahatiteerresult.in

   Run:  node server.js          (PORT / HOST env override config.json)

   Database : database/database.json      (canonical store, never served)
   Backups  : database/backups/*.json
   Public   : data/results.json           (live rows only, safe static fallback)

   Auth: username + password from config.json. Password may be stored as a
   scrypt hash (adminPasswordHash) once changed from the panel. */

'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const ROOT_REAL = fs.realpathSync(ROOT);
const CONFIG_DIR = path.join(ROOT, 'config');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const LEGACY_CONFIG = path.join(ROOT, 'config.json');
const DB_DIR = path.join(ROOT, 'database');
const DB_FILE = path.join(DB_DIR, 'database.json');
const BACKUP_DIR = path.join(DB_DIR, 'backups');
const LEGACY_FILE = path.join(ROOT, 'data', 'results.json');
const PUBLIC_SNAPSHOT = path.join(ROOT, 'data', 'results.json');

/* ---------- config ---------- */

const DEFAULT_CONFIG = {
  host: '127.0.0.1',
  port: 3000,
  adminUsername: 'admin',
  adminPassword: 'guwahati@2026'
};

/** Credentials live outside the web root, in config/config.json (mode 0600).
 *  A config.json left in the project root from an older build is moved here
 *  on first boot, so it can never be served by mistake. */
function ensureConfig() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  if (fs.existsSync(CONFIG_FILE)) return;

  let cfg = { ...DEFAULT_CONFIG };
  if (fs.existsSync(LEGACY_CONFIG)) {
    try {
      cfg = { ...cfg, ...JSON.parse(fs.readFileSync(LEGACY_CONFIG, 'utf8')) };
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
      fs.rmSync(LEGACY_CONFIG, { force: true });
      console.log('  moved config.json -> config/config.json (no longer web-reachable)');
      return;
    } catch (err) {
      console.warn('legacy config.json unreadable:', err.message);
    }
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
}

ensureConfig();

function loadConfig() {
  let cfg = { ...DEFAULT_CONFIG };
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) };
    } catch (err) {
      console.warn('config.json is not valid JSON, using defaults:', err.message);
    }
  }
  return cfg;
}

const CONFIG = loadConfig();
const HOST = process.env.HOST || CONFIG.host;
const PORT = Number(process.env.PORT || CONFIG.port);
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || CONFIG.adminUsername || 'admin';

/* mutable so a password change from the panel takes effect without a restart */
let adminPlain = process.env.ADMIN_PASSWORD || CONFIG.adminPassword || DEFAULT_CONFIG.adminPassword;
let adminHash = process.env.ADMIN_PASSWORD ? null : (CONFIG.adminPasswordHash || null);

/* First boot on an older config: hash the plaintext password and drop it.
   From then on config/config.json never holds a readable secret. */
if (!adminHash && adminPlain && !process.env.ADMIN_PASSWORD) {
  try {
    adminHash = hashPassword(adminPlain);
    adminPlain = null;
    writeConfig((cfg) => {
      cfg.adminUsername = ADMIN_USERNAME;
      cfg.adminPasswordHash = adminHash;
      delete cfg.adminPassword;
    });
    console.log('  admin password migrated to scrypt hash (plaintext removed)');
  } catch (err) {
    console.error('  could not hash admin password:', err.message);
    adminHash = null;
    adminPlain = process.env.ADMIN_PASSWORD || CONFIG.adminPassword || DEFAULT_CONFIG.adminPassword;
  }
}

/* ---------- settings / store ---------- */

const HEX = /^#[0-9a-fA-F]{6}$/;

const DEFAULT_THEME = {
  brand: '#00695c',
  deep: '#004d40',
  mid: '#00897b',
  soft: '#e0f2f1',
  line: '#b2dfdb'
};

const DEFAULT_SITE = {
  name: 'Guwahati Teer Result',
  brandName: 'GuwahatiTeerResult',
  domain: 'guwahatiteerresult.in',
  ticker1: 'Guwahati Teer Result: numbers posted the minute each round closes',
  ticker2: 'First round 4:00 PM \u2022 Second round 5:00 PM \u2022 no draw on Sunday',
  ticker3: 'Common number, house-ending and previous result list updated daily',
  notice: 'Results are logged after each round closes. No draw on Sunday.',
  footer: 'We do not conduct draws, accept stakes or hold money. Play responsibly.',
  phone: '',
  email: '',
  whatsapp: '',
  telegram: ''
};

const DEFAULT_PAGES = {
  home: {
    title: 'Guwahati Teer Result Today {date} | Teer Common Number | Previous Result List',
    h1: 'Guwahati Teer Result Today {date} | Teer Common Number | Previous Result List'
  },
  history: {
    title: 'Guwahati Teer Result History — All Previous Results',
    h1: 'Guwahati Teer Result History'
  },
  record: {
    title: 'Guwahati Teer Result Record — Full Draw History',
    h1: 'Guwahati Teer Result Record'
  },
  target: {
    title: 'Guwahati Teer Target Number — Chart & Reference',
    h1: 'Guwahati Teer Target Number'
  },
  about: {
    title: 'About Guwahati Teer — How the Draw Works',
    h1: 'About Guwahati Teer'
  },
  contact: {
    title: 'Contact — Guwahati Teer Result',
    h1: 'Contact'
  },
  blog: {
    title: 'Guwahati Teer Blog — News & Guides',
    h1: 'Guwahati Teer Blog'
  }
};

const DEFAULT_SETTINGS = {
  fr: '16:00',
  sr: '17:00',
  theme: { ...DEFAULT_THEME },
  site: { ...DEFAULT_SITE },
  pages: structuredClone(DEFAULT_PAGES)
};

const STATUSES = new Set(['draft', 'live']);
const SITE_KEYS = Object.keys(DEFAULT_SITE);
const THEME_KEYS = Object.keys(DEFAULT_THEME);
const PAGE_KEYS = Object.keys(DEFAULT_PAGES);

let store = { updated: null, settings: structuredClone(DEFAULT_SETTINGS), results: [], posts: [] };
let writeQueue = Promise.resolve();

function cleanText(v, max, label) {
  const s = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (s.length > max) throw new Error(label + ' is too long (max ' + max + ' chars).');
  if (s.includes('<') || s.includes('>')) throw new Error(label + ' cannot contain < or >.');
  return s;
}

function slugify(s) {
  return String(s || '').toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
function cleanColour(v, label) {
  const s = String(v || '').trim();
  if (!HEX.test(s)) throw new Error(label + ' must be a hex colour like #00695c.');
  return s.toLowerCase();
}

function normaliseSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = {
    fr: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.fr)) ? String(s.fr) : DEFAULT_SETTINGS.fr,
    sr: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.sr)) ? String(s.sr) : DEFAULT_SETTINGS.sr,
    theme: { ...DEFAULT_THEME },
    site: { ...DEFAULT_SITE },
    pages: structuredClone(DEFAULT_PAGES)
  };
  for (const k of THEME_KEYS) {
    if (s.theme && HEX.test(String(s.theme[k] || ''))) out.theme[k] = String(s.theme[k]).toLowerCase();
  }
  for (const k of SITE_KEYS) {
    if (s.site && typeof s.site[k] === 'string') out.site[k] = s.site[k].slice(0, 400);
  }
  for (const k of PAGE_KEYS) {
    if (s.pages && s.pages[k] && typeof s.pages[k] === 'object') {
      for (const f of ['title', 'h1']) {
        if (typeof s.pages[k][f] === 'string' && s.pages[k][f].trim()) {
          out.pages[k][f] = s.pages[k][f].slice(0, 200);
        }
      }
    }
  }
  return out;
}

function hydratePost(p) {
  if (!p || typeof p !== 'object') return null;
  const slug = String(p.slug || '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) return null;
  const title = String(p.title || '').slice(0, 140);
  if (!title) return null;
  return {
    slug,
    title,
    excerpt: String(p.excerpt || '').slice(0, 300),
    body: String(p.body || '').slice(0, 60000),
    status: STATUSES.has(p.status) ? p.status : 'draft',
    created: p.created || null,
    updated: p.updated || null
  };
}

function hydrate(parsed) {
  const rows = Array.isArray(parsed.results) ? parsed.results : [];
  return {
    updated: parsed.updated || null,
    settings: normaliseSettings(parsed.settings),
    /* old rows predate drafts — they were published, so they stay live */
    results: rows
      .filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')))
      .map((r) => ({
        date: r.date,
        r1: /^\d{2}$/.test(String(r.r1)) ? String(r.r1) : null,
        r2: /^\d{2}$/.test(String(r.r2)) ? String(r.r2) : null,
        status: STATUSES.has(r.status) ? r.status : 'live'
      })),
    posts: (Array.isArray(parsed.posts) ? parsed.posts : []).map(hydratePost).filter(Boolean)
  };
}

function readStore() {
  try {
    store = hydrate(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (err) {
    if (err.code === 'ENOENT') {
      store = { updated: null, settings: structuredClone(DEFAULT_SETTINGS), results: [], posts: [] };
      return store;
    }

    /* never overwrite a damaged file with an empty one — quarantine and restore */
    const quarantine = DB_FILE + '.corrupt-' + Date.now();
    try { fs.renameSync(DB_FILE, quarantine); } catch {}
    console.error('database.json unreadable:', err.message, '-> quarantined as', path.basename(quarantine));

    let restored = false;
    try {
      const files = fs.readdirSync(BACKUP_DIR)
        .filter((f) => /^database-.*\.json$/.test(f))
        .sort()
        .reverse();
      for (const f of files) {
        try {
          store = hydrate(JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, f), 'utf8')));
          console.log('  restored from backup/' + f + ' (' + store.results.length + ' rows)');
          restored = true;
          break;
        } catch { /* try the next one */ }
      }
    } catch { /* no backups yet */ }

    if (!restored) {
      store = { updated: null, settings: structuredClone(DEFAULT_SETTINGS), results: [], posts: [] };
      console.error('  no usable backup — starting empty, restore database/backups manually');
    }
  }
  return store;
}

/** First boot: build database/database.json from the old data/results.json. */
function ensureDatabase() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) return;
  let seed = { updated: null, settings: DEFAULT_SETTINGS, results: [], posts: [] };
  if (fs.existsSync(LEGACY_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
      seed = {
        updated: parsed.updated || null,
        settings: normaliseSettings(parsed.settings),
        results: Array.isArray(parsed.results) ? parsed.results : []
      };
      console.log('  migrated data/results.json -> database/database.json');
    } catch (err) {
      console.warn('legacy data/results.json unreadable, starting empty:', err.message);
    }
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2) + '\n');
}

const liveRows = () => store.results.filter((r) => r.status === 'live');
const pad = (n) => String(n).padStart(2, '0');
const istNow = () => new Date(Date.now() + 19800000).toISOString().replace('Z', '+05:30');

function publicSnapshot() {
  return {
    updated: store.updated,
    settings: store.settings,
    results: liveRows()
  };
}

async function runWrite() {
  store.results.sort((a, b) => (a.date < b.date ? 1 : -1));
  store.updated = istNow();

  const body = JSON.stringify(store, null, 2) + '\n';
  const tmp = DB_FILE + '.tmp';
  await fsp.mkdir(path.dirname(DB_FILE), { recursive: true });
  await fsp.writeFile(tmp, body, { mode: 0o600 });
  await fsp.rename(tmp, DB_FILE);

  /* keep a live-only copy for static hosting / CDN fallback — no drafts in it */
  const pubTmp = PUBLIC_SNAPSHOT + '.tmp';
  await fsp.mkdir(path.dirname(PUBLIC_SNAPSHOT), { recursive: true });
  await fsp.writeFile(pubTmp, JSON.stringify(publicSnapshot(), null, 2) + '\n');
  await fsp.rename(pubTmp, PUBLIC_SNAPSHOT);
}

function persist() {
  /* serialise writes; recover from a previous failure instead of wedging forever */
  writeQueue = writeQueue.then(runWrite, runWrite);
  writeQueue.catch((err) => console.error('persist failed:', err && (err.code || err.message)));
  return writeQueue;
}

/** Run a mutation and roll memory back if the disk write fails. */
async function commit(mutate) {
  const snapshot = structuredClone(store);
  try {
    const out = mutate();
    await persist();
    return out;
  } catch (err) {
    store = snapshot;
    throw err;
  }
}

function upsert(date, r1, r2, status) {
  let row = store.results.find((r) => r.date === date);
  if (!row) {
    row = { date, r1: null, r2: null, status: 'draft' };
    store.results.push(row);
  }
  if (r1 !== null) row.r1 = r1;
  if (r2 !== null) row.r2 = r2;
  if (STATUSES.has(status)) row.status = status;
  return row;
}

function remove(date) {
  const before = store.results.length;
  store.results = store.results.filter((r) => r.date !== date);
  return store.results.length < before;
}

/* ---------- password hashing ---------- */

function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(plain, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return 'scrypt$' + salt + '$' + key;
}

/* constant-time string compare — hashing first hides the length */
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function verifyPassword(plain) {
  if (adminHash && adminHash.startsWith('scrypt$')) {
    const parts = adminHash.split('$');
    if (parts.length !== 3) return false;
    const salt = parts[1];
    const want = Buffer.from(parts[2], 'hex');
    let got;
    try {
      got = crypto.scryptSync(plain, salt, want.length, { N: 16384, r: 8, p: 1 });
    } catch {
      return false;
    }
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }
  return safeEqual(plain, adminPlain || '');
}

function writeConfig(mutate) {
  let cfg = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { cfg = {}; }
  }
  mutate(cfg);
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_FILE);
}

/** Write a timestamped snapshot into database/backups and prune to the newest 20. */
async function writeBackup() {
  const stamp = istNow().replace(/[:.]/g, '-').replace('+05-30', '');
  const name = 'database-' + stamp + '-' + crypto.randomBytes(2).toString('hex') + '.json';
  const dest = path.join(BACKUP_DIR, name);
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  await fsp.writeFile(dest, JSON.stringify(store, null, 2) + '\n', { mode: 0o600 });

  const files = (await fsp.readdir(BACKUP_DIR))
    .filter((f) => f.startsWith('database-') && f.endsWith('.json'))
    .sort();
  while (files.length > 20) {
    const old = files.shift();
    await fsp.rm(path.join(BACKUP_DIR, old), { force: true });
  }
  return { file: name, rows: store.results.length };
}

/* ---------- sessions (in memory, 12h) ---------- */

const sessions = new Map();
const SESSION_TTL = 12 * 60 * 60 * 1000;
const SESSION_MAX = 200;
const COOKIE = 'gt_sid';

function newSession(ip) {
  /* cap sessions so a leaked token ring cannot grow without bound */
  if (sessions.size >= SESSION_MAX) {
    const oldest = sessions.keys().next().value;
    sessions.delete(oldest);
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { exp: Date.now() + SESSION_TTL, ip });
  return token;
}

function cookieToken(req) {
  const raw = req.headers.cookie || '';
  const hit = raw.split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='));
  return hit ? hit.slice(COOKIE.length + 1) : null;
}

function getSession(req) {
  const token = cookieToken(req);
  if (!token) return null;
  const rec = sessions.get(token);
  if (!rec) return null;
  if (rec.exp < Date.now()) { sessions.delete(token); return null; }
  return token;
}

function dropSession(req) {
  const token = cookieToken(req);
  if (token) sessions.delete(token);
}

function dropAllSessions() {
  sessions.clear();
}

setInterval(() => {
  const now = Date.now();
  for (const [token, rec] of sessions) if (rec.exp < now) sessions.delete(token);
}, 10 * 60 * 1000).unref();

/* ---------- rate limiting ---------- */

const hits = new Map();   /* ip -> {start, n} per window */

function limit(ip, bucket, max, windowMs) {
  const now = Date.now();
  const key = bucket + ':' + ip;
  const rec = hits.get(key);
  if (!rec || now - rec.start > windowMs) {
    if (hits.size > 20000) hits.clear();      /* hard cap: no memory growth attack */
    hits.set(key, { start: now, n: 1 });
    return { blocked: false, retry: 0 };
  }
  rec.n += 1;
  if (rec.n > max) return { blocked: true, retry: Math.ceil((windowMs - (now - rec.start)) / 1000) };
  return { blocked: false, retry: 0 };
}

/* login lockout: 5 wrong attempts from one IP -> 10 minutes locked */
const MAX_LOGIN_FAILS = 5;
const LOGIN_LOCK_MS = 10 * 60 * 1000;
const loginFails = new Map();

function loginLocked(ip) {
  const rec = loginFails.get(ip);
  if (!rec) return 0;
  const now = Date.now();
  if (rec.lockedUntil > now) return Math.ceil((rec.lockedUntil - now) / 1000);
  if (now - rec.start > 15 * 60 * 1000) { loginFails.delete(ip); return 0; }
  return 0;
}

function noteLoginFailure(ip) {
  const now = Date.now();
  let rec = loginFails.get(ip);
  if (!rec || now - rec.start > 15 * 60 * 1000) {
    if (loginFails.size > 5000) loginFails.clear();
    rec = { start: now, n: 0, lockedUntil: 0 };
    loginFails.set(ip, rec);
  }
  rec.n += 1;
  if (rec.n >= MAX_LOGIN_FAILS) {
    rec.lockedUntil = now + LOGIN_LOCK_MS;
    rec.n = 0;
    rec.start = now;
  }
  return Math.max(0, MAX_LOGIN_FAILS - rec.n);
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (now - v.start > 5 * 60 * 1000) hits.delete(k);
  for (const [k, v] of loginFails) if (now - v.start > 30 * 60 * 1000) loginFails.delete(k);
}, 5 * 60 * 1000).unref();

/* ---------- static files ---------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2'
};

const ROUTES = {
  '/': '/index.html',
  '/history': '/history.html',
  '/record': '/record.html',
  '/target': '/target-numbers.html',
  '/about': '/about.html',
  '/contact': '/contact.html',
  '/blog': '/blog.html',
  '/blog/': '/blog.html',
  '/login': '/admin/pages/login.html',
  '/login.html': '/admin/pages/login.html',
  '/dashboard': '/admin/pages/dashboard.html',
  '/dashboard.html': '/admin/pages/dashboard.html',
  '/admin': '/admin/index.html',
  '/admin/': '/admin/index.html',
  '/admin/login': '/admin/pages/login.html',
  '/admin/login.html': '/admin/pages/login.html',
  '/admin/dashboard': '/admin/pages/dashboard.html',
  '/admin/dashboard.html': '/admin/pages/dashboard.html'
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "script-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'"
].join('; ');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': CSP
};

/* paths that must never leave the machine */
const STATIC_EXT = new Set([
  '.html', '.css', '.js', '.json', '.svg', '.png', '.jpg', '.jpeg',
  '.webp', '.ico', '.txt', '.xml', '.woff2'
]);

function blockedPath(p) {
  if (typeof p !== 'string') return true;
  let s = p;
  try { s = decodeURIComponent(s); } catch { return true; }

  /* NUL, backslash, and ':' (drive letters + NTFS alternate data streams
     such as config.json::$DATA) are never legitimate in a static path */
  if (s.includes('\0') || s.includes('\\') || s.includes(':')) return true;

  const segs = s.split('/').filter(Boolean).map((x) => x.toLowerCase());
  if (!segs.length) return false;

  /* dotfiles, and Windows strips trailing dots/spaces — both bypass a name list */
  if (segs.some((x) => x.startsWith('.') || /[. ]$/.test(x))) return true;

  const first = segs[0];
  if (first === 'database' || first === 'scripts' || first === 'config' || first === 'node_modules') return true;
  if (segs.length === 1) {
    const f = first;
    if (f === 'server.js' || f === 'package.json' || f === 'package-lock.json' || f === 'config.json' || f === 'readme.md') return true;
  }
  if (first === 'data' && segs.length === 2 && segs[1] === 'results.json') return false; /* live-only snapshot */
  if (first === 'data') return true;                              /* nothing else from data/ */
  return false;
}

function safeJoin(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const target = path.normalize(path.join(ROOT, decoded));
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null;
  return target;
}

async function resolveStatic(urlPath) {
  if (ROUTES[urlPath]) return path.join(ROOT, ROUTES[urlPath]);

  /* /blog/<slug> and /blog/<slug>/ → the post template; the slug is read client-side */
  if (urlPath.startsWith('/blog/') && urlPath.replace(/\/+$/, '') !== '/blog') {
    return path.join(ROOT, '/blog-post.html');
  }

  const direct = safeJoin(urlPath);
  if (!direct) return { error: 403 };

  try {
    const stat = await fsp.stat(direct);
    if (stat.isDirectory()) {
      const idx = path.join(direct, 'index.html');
      if (fs.existsSync(idx)) return idx;
      return { error: 404 };
    }
    if (!stat.isFile()) return { error: 404 };
    if (!STATIC_EXT.has(path.extname(direct).toLowerCase())) return { error: 404 };
    return direct;
  } catch {
    if (!path.extname(urlPath) && fs.existsSync(direct + '.html')) return direct + '.html';
    return { error: 404 };
  }
}

/* ---------- http helpers ---------- */

function send(res, status, headers, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  if (body === undefined || body === null) return res.end();
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function json(res, status, payload, extraHeaders) {
  return send(res, status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(extraHeaders || {})
  }, payload);
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let over = false;
    const chunks = [];

    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        /* drain instead of destroying, so the client still receives a clean 413 */
        over = true;
        chunks.length = 0;
        return;
      }
      if (!over) chunks.push(c);
    });

    req.on('end', () => {
      if (over) return reject(new Error('body too large'));
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('invalid json')); }
    });

    req.on('error', reject);
  });
}

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function cleanRound(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  if (!/^\d{1,2}$/.test(s) || Number(s) > 99) throw new Error(label + ' must be 0-99');
  return pad(Number(s));
}

function cleanTime(v, label) {
  const s = String(v || '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error(label + ' must be HH:MM (24h)');
  return s;
}

function sameOrigin(req) {
  /* Fetch metadata, when the browser sends it, is the cheapest check */
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;

  const origin = req.headers.origin;
  if (!origin) return true;                     /* same-origin fetch / curl / PowerShell */
  if (origin === 'null') return false;
  try {
    const u = new URL(origin);
    return u.host === (req.headers.host || '');
  } catch {
    return false;
  }
}

/* bucket IPv6 by /64 so an attacker cannot rotate through 2^64 addresses */
function clientIp(req) {
  const a = req.socket.remoteAddress || 'unknown';
  if (!a.includes(':')) return a;
  const parts = a.split(':').filter(Boolean);
  return parts.slice(0, 4).join(':') + '::/64';
}

function mergeSettings(body) {
  const next = structuredClone(store.settings);

  if (body.fr !== undefined || body.sr !== undefined) {
    next.fr = cleanTime(body.fr !== undefined ? body.fr : next.fr, 'First round');
    next.sr = cleanTime(body.sr !== undefined ? body.sr : next.sr, 'Second round');
  }

  if (body.theme !== undefined) {
    if (!body.theme || typeof body.theme !== 'object') throw new Error('theme must be an object.');
    for (const k of Object.keys(body.theme)) {
      if (!THEME_KEYS.includes(k)) throw new Error('Unknown theme key: ' + k);
      if (body.theme[k] !== undefined && body.theme[k] !== '') {
        next.theme[k] = cleanColour(body.theme[k], k);
      }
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

/* ---------- api ---------- */

async function api(req, res, url) {
  const authed = Boolean(getSession(req));
  const ip = clientIp(req);

  /* GET /api/results — public: published rows only */
  if (url === '/api/results' && req.method === 'GET') {
    return json(res, 200, publicSnapshot());
  }

  /* GET /api/settings — public: times, theme, site text */
  if (url === '/api/settings' && req.method === 'GET') {
    return json(res, 200, { settings: store.settings, updated: store.updated });
  }

  /* GET /api/admin/results — every row, drafts included */
  if (url === '/api/admin/results' && req.method === 'GET') {
    if (!authed) return json(res, 401, { error: 'Sign in first.' });
    return json(res, 200, {
      updated: store.updated,
      settings: store.settings,
      results: store.results,
      counts: {
        total: store.results.length,
        live: liveRows().length,
        draft: store.results.filter((r) => r.status === 'draft').length
      }
    });
  }

  /* ---------- blog ---------- */

  /* GET /api/posts — public: published posts, newest first */
  if (url === '/api/posts' && req.method === 'GET') {
    const posts = store.posts
      .filter((p) => p.status === 'live')
      .sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')))
      .map((p) => ({ slug: p.slug, title: p.title, excerpt: p.excerpt, updated: p.updated, created: p.created }));
    return json(res, 200, { posts });
  }

  /* GET /api/posts/:slug — public: one published post */
  if (url.startsWith('/api/posts/') && req.method === 'GET') {
    const slug = decodeURIComponent(url.slice('/api/posts/'.length));
    const post = store.posts.find((p) => p.slug === slug && p.status === 'live');
    if (!post) return json(res, 404, { error: 'Post not found.' });
    return json(res, 200, { post });
  }

  /* GET /api/admin/posts — every post, drafts included */
  if (url === '/api/admin/posts' && req.method === 'GET') {
    if (!authed) return json(res, 401, { error: 'Sign in first.' });
    const posts = store.posts
      .slice()
      .sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')));
    return json(res, 200, { posts });
  }

  /* POST /api/posts — create or update a post
     body: { original?, slug?, title, excerpt?, body, status? } */
  if (url === '/api/posts' && req.method === 'POST') {
    const body = await readBody(req, 80 * 1024);

    let title, excerpt, text;
    try {
      title = cleanText(body.title, 140, 'Title');
      excerpt = cleanText(body.excerpt || '', 300, 'Excerpt');
      text = String(body.body || '').replace(/\r\n/g, '\n').trim();
      if (title.length < 3) throw new Error('Title needs at least 3 characters.');
      if (!text) throw new Error('Post body is empty.');
      if (text.length > 60000) throw new Error('Post body is too long (60,000 chars max).');
    } catch (err) {
      return json(res, 400, { error: err.message });
    }

    const status = STATUSES.has(body.status) ? body.status : 'draft';
    const original = String(body.original || '').trim();
    const existing = original ? store.posts.find((p) => p.slug === original) : null;
    if (original && !existing) return json(res, 404, { error: 'That post no longer exists.' });

    let slug = slugify(String(body.slug || '').trim() || title);
    if (!slug) return json(res, 400, { error: 'Could not build a URL from that title — set a slug.' });

    /* slug must be unique across all posts except the one being edited */
    const taken = store.posts.some((p) => p.slug === slug && p !== existing);
    if (taken) {
      if (original) return json(res, 409, { error: 'Another post already uses that slug.' });
      let n = 2;
      while (store.posts.some((p) => p.slug === slug + '-' + n)) n += 1;
      slug = slug + '-' + n;
    }

    const now = istNow();
    const post = existing || { slug, created: now, updated: now };
    post.slug = slug;
    post.title = title;
    post.excerpt = excerpt || text.replace(/\s+/g, ' ').slice(0, 160);
    post.body = text;
    post.status = status;
    post.updated = now;

    if (!existing) store.posts.push(post);

    await commit(() => post);
    return json(res, 200, { ok: true, post });
  }

  /* DELETE /api/posts/:slug */
  if (url.startsWith('/api/posts/') && req.method === 'DELETE') {
    const slug = decodeURIComponent(url.slice('/api/posts/'.length));
    const before = store.posts.length;
    const removed = await commit(() => {
      store.posts = store.posts.filter((p) => p.slug !== slug);
      return before - store.posts.length;
    });
    if (!removed) return json(res, 404, { error: 'Post not found.' });
    return json(res, 200, { ok: true, removed });
  }

  /* GET /api/session */
  if (url === '/api/session' && req.method === 'GET') {
    return json(res, 200, { auth: authed, user: authed ? ADMIN_USERNAME : null });
  }

  /* POST /api/login */
  if (url === '/api/login' && req.method === 'POST') {
    const lim = limit(ip, 'login', 10, 60 * 1000);
    if (lim.blocked) {
      return json(res, 429, { error: 'Too many attempts. Wait ' + lim.retry + 's.' }, { 'Retry-After': String(lim.retry) });
    }
    const locked = loginLocked(ip);
    if (locked) {
      return json(res, 429,
        { error: 'Too many wrong passwords. Locked for ' + Math.ceil(locked / 60) + ' more minute(s).' },
        { 'Retry-After': String(locked) });
    }

    const body = await readBody(req, 4 * 1024);
    const givenUser = String(body.username || '');
    const givenPass = String(body.password || '');

    const userOk = safeEqual(givenUser, ADMIN_USERNAME);
    const passOk = verifyPassword(givenPass);

    if (!(userOk && passOk)) {
      noteLoginFailure(ip);
      await new Promise((r) => setTimeout(r, 400)); /* slow down guessing */
      return json(res, 401, { error: 'Wrong username or password.' });
    }

    loginFails.delete(ip);
    const token = newSession(ip);
    return json(res, 200, { ok: true, user: ADMIN_USERNAME }, {
      'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}`
    });
  }

  /* POST /api/logout */
  if (url === '/api/logout' && req.method === 'POST') {
    dropSession(req);
    return json(res, 200, { ok: true }, {
      'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
    });
  }

  /* every write below needs a session and a same-origin request */
  const WRITES = new Set([
    '/api/results', '/api/settings', '/api/backup',
    '/api/posts',
    '/api/admin/password', '/api/admin/purge-drafts'
  ]);

  if (WRITES.has(url) || url.startsWith('/api/results/') || url.startsWith('/api/posts/')) {
    if (!authed) return json(res, 401, { error: 'Sign in first.' });
    if (!sameOrigin(req)) return json(res, 403, { error: 'Cross-origin write refused.' });
    const lim = limit(ip, 'write', 120, 60 * 1000);
    if (lim.blocked) return json(res, 429, { error: 'Slow down — too many writes.' });
  }

  /* POST /api/results — save or update one draw
     body: { date, r1?, r2?, status?: 'draft' | 'live' } */
  if (url === '/api/results' && req.method === 'POST') {
    const body = await readBody(req);
    if (!validDate(body.date)) return json(res, 400, { error: 'Date must be YYYY-MM-DD.' });

    let r1, r2;
    try {
      r1 = cleanRound(body.r1, '1st round');
      r2 = cleanRound(body.r2, '2nd round');
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
    if (r1 === null && r2 === null) return json(res, 400, { error: 'Enter at least one round.' });

    const row = await commit(() => upsert(body.date, r1, r2, body.status));
    return json(res, 200, { ok: true, row, updated: store.updated });
  }

  /* POST /api/results/:date/status — publish or unpublish */
  if (url.startsWith('/api/results/') && url.endsWith('/status') && req.method === 'POST') {
    const date = decodeURIComponent(url.slice('/api/results/'.length, -'/status'.length));
    if (!validDate(date)) return json(res, 400, { error: 'Bad date.' });

    const body = await readBody(req, 2 * 1024);
    if (!STATUSES.has(body.status)) return json(res, 400, { error: 'status must be draft or live.' });

    const row = store.results.find((r) => r.date === date);
    if (!row) return json(res, 404, { error: 'No entry for that date.' });
    if (body.status === 'live' && row.r1 === null && row.r2 === null) {
      return json(res, 400, { error: 'Enter a number before publishing.' });
    }

    await commit(() => { row.status = body.status; return row; });
    return json(res, 200, { ok: true, row, updated: store.updated });
  }

  /* POST /api/settings — times, theme, site text (partial merge) */
  if (url === '/api/settings' && req.method === 'POST') {
    const body = await readBody(req);
    let next;
    try {
      next = mergeSettings(body);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }

    await commit(() => { store.settings = next; });
    return json(res, 200, { ok: true, settings: store.settings });
  }

  /* POST /api/backup — snapshot the database */
  if (url === '/api/backup' && req.method === 'POST') {
    const snap = await writeBackup();
    return json(res, 200, { ok: true, file: snap.file, rows: snap.rows });
  }

  /* POST /api/admin/purge-drafts — delete every unpublished row */
  if (url === '/api/admin/purge-drafts' && req.method === 'POST') {
    const snap = await writeBackup();     /* always recoverable */
    const removed = await commit(() => {
      const before = store.results.length;
      store.results = store.results.filter((r) => r.status !== 'draft');
      return before - store.results.length;
    });
    return json(res, 200, { ok: true, removed, backup: snap.file });
  }

  /* POST /api/admin/password — rotate credentials */
  if (url === '/api/admin/password' && req.method === 'POST') {
    const body = await readBody(req, 4 * 1024);
    const current = String(body.current || '');
    const next = String(body.next || '');

    if (!verifyPassword(current)) return json(res, 401, { error: 'Current password is wrong.' });
    if (next.length < 8) return json(res, 400, { error: 'New password must be at least 8 characters.' });
    if (next.length > 128) return json(res, 400, { error: 'New password is too long.' });

    adminHash = hashPassword(next);
    adminPlain = null;
    writeConfig((cfg) => {
      cfg.adminUsername = ADMIN_USERNAME;
      cfg.adminPasswordHash = adminHash;
      delete cfg.adminPassword;
    });
    dropAllSessions();     /* force a fresh sign-in everywhere */
    return json(res, 200, { ok: true });
  }

  /* GET /api/admin/export — download a full copy of the database */
  if (url === '/api/admin/export' && req.method === 'GET') {
    if (!authed) return json(res, 401, { error: 'Sign in first.' });
    if (!sameOrigin(req)) return json(res, 403, { error: 'Cross-origin read refused.' });
    const stamp = istNow().slice(0, 10);
    return send(res, 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="guwahati-teer-' + stamp + '.json"',
      'Cache-Control': 'no-store'
    }, JSON.stringify(store, null, 2) + '\n');
  }

  /* DELETE /api/results/:date */
  if (url.startsWith('/api/results/') && req.method === 'DELETE') {
    const date = decodeURIComponent(url.slice('/api/results/'.length));
    if (!validDate(date)) return json(res, 400, { error: 'Bad date.' });
    const existed = await commit(() => remove(date));
    if (!existed) return json(res, 404, { error: 'No entry for that date.' });
    return json(res, 200, { ok: true, updated: store.updated });
  }

  return json(res, 404, { error: 'Unknown endpoint.' });
}

/* ---------- request router ---------- */

async function handle(req, res) {
  const url = (req.url.split('?')[0] || '/').replace(/\/+$/, '') || '/';

  if (url.startsWith('/api/')) {
    try {
      return await api(req, res, url);
    } catch (err) {
      if (err.message === 'invalid json') return json(res, 400, { error: 'Bad JSON body.' });
      if (err.message === 'body too large') return json(res, 413, { error: 'Request body too large.' });
      console.error('api error:', err.code || err.message);
      return json(res, 500, { error: 'Request failed. Try again.' });
    }
  }

  const method = req.method;
  if (method !== 'GET' && method !== 'HEAD') {
    return send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, 'Method Not Allowed');
  }

  if (blockedPath(url)) return send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Forbidden');

  const resolved = await resolveStatic(url);

  if (typeof resolved === 'object' && resolved.error) {
    if (resolved.error === 404) {
      try {
        const page = await fsp.readFile(path.join(ROOT, '404.html'));
        return send(res, 404, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }, method === 'HEAD' ? null : page);
      } catch {
        return send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 Not Found');
      }
    }
    return send(res, resolved.error, { 'Content-Type': 'text/plain; charset=utf-8' }, String(resolved.error));
  }

  if (blockedPath(resolved.slice(ROOT.length).split(path.sep).join('/'))) {
    return send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Forbidden');
  }

  /* a symlink inside the project must not point outside it */
  let real;
  try {
    real = await fsp.realpath(resolved);
  } catch {
    return send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 Not Found');
  }
  if (real !== ROOT_REAL && !real.startsWith(ROOT_REAL + path.sep)) {
    return send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Forbidden');
  }

  const ext = path.extname(real).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  /* html and json change on publish — never let a proxy hold a stale draw */
  const cache = (ext === '.html' || ext === '.json') ? 'no-store' : 'public, max-age=3600';

  let data;
  try {
    data = await fsp.readFile(real);
  } catch {
    return send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 Not Found');
  }

  const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '"';
  if (req.headers['if-none-match'] === etag) {
    return send(res, 304, { ETag: etag, 'Cache-Control': cache });
  }

  send(res, 200, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': cache,
    ETag: etag
  }, method === 'HEAD' ? null : data);
}

/* ---------- boot ---------- */

ensureDatabase();
readStore();

const server = http.createServer((req, res) => {
  const started = Date.now();
  handle(req, res)
    .catch((err) => {
      console.error('handler error:', err && (err.code || err.message));
      try {
        if (!res.headersSent) {
          send(res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, '500 Internal Server Error');
        } else {
          res.end();
        }
      } catch { /* socket already gone */ }
    })
    .finally(() => {
      console.log(`${req.method} ${req.url} -> ${res.statusCode} (${Date.now() - started}ms)`);
    })
    .catch(() => {});
});

server.headersTimeout = 20000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  guwahatiteerresult.in');
  console.log(`  site     http://localhost:${PORT}`);
  console.log(`  admin    http://localhost:${PORT}/admin`);
  console.log(`  database ${DB_FILE}  (${store.results.length} rows)`);
  console.log(`  backups  ${BACKUP_DIR}`);
  if (!adminHash && adminPlain === DEFAULT_CONFIG.adminPassword) {
    console.log('  ! admin password is still the default — change it from the panel');
  }
  console.log('');
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

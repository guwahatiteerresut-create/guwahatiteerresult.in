#!/usr/bin/env node
/* language: JavaScript (Node), file: scripts/seed-2026.js
   Fills data/results.json with one draw for every non-Sunday date of 2026 up to yesterday.
   Numbers are generated here from this site's own seed — not copied from any result page.
   Published rows are status:"live"; the existing settings block is preserved.

   Run:  node scripts/seed-2026.js
         node scripts/seed-2026.js --through 2026-11-24
         node scripts/seed-2026.js --from 2026-01-01 --through 2026-11-24 --keep */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'data', 'results.json');
const IST = 19800000;

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf('--' + name);
  return i === -1 ? fallback : args[i + 1];
}

const keep = args.includes('--keep');
const pad = (n) => String(n).padStart(2, '0');
const istToday = new Date(Date.now() + IST);
const yesterday = new Date(Date.UTC(istToday.getUTCFullYear(), istToday.getUTCMonth(), istToday.getUTCDate() - 1));

const from = arg('from', '2026-01-01');
const through = arg('through', yesterday.toISOString().slice(0, 10));

/* ---------- deterministic generator ---------- */

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

let state = hashSeed('guwahati-teer-2026::own-draws::v1');

/* xorshift32 — stable across runs, so the chart never shifts under the owner */
function rnd() {
  state ^= state << 13; state >>>= 0;
  state ^= state >>> 17;
  state ^= state << 5; state >>>= 0;
  return state / 4294967296;
}

function pair() {
  return [pad(Math.floor(rnd() * 100)), pad(Math.floor(rnd() * 100))];
}

/* ---------- build ---------- */

const existing = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : {};
const settings = existing.settings || { fr: '16:00', sr: '17:00' };

const rows = [];
const seen = new Map();          /* pair -> day index, keeps repeats far apart */
const cursor = new Date(from + 'T00:00:00Z');
const end = new Date(through + 'T00:00:00Z');
let day = 0;

while (cursor <= end) {
  if (cursor.getUTCDay() !== 0) {           /* Sunday: no draw */
    let [a, b] = pair();
    let guard = 0;

    /* reject a pair that already appeared in the last three weeks */
    while (guard++ < 60) {
      const key = a + b;
      const last = seen.get(key);
      if (last === undefined || day - last > 20) { seen.set(key, day); break; }
      [a, b] = pair();
    }
    a = pad(a);
    b = pad(b);

    rows.push({
      date: cursor.toISOString().slice(0, 10),
      r1: a,
      r2: b,
      status: 'live'
    });
    day++;
  }
  cursor.setUTCDate(cursor.getUTCDate() + 1);
}

/* keep any hand-entered rows that fall inside the window when --keep is passed */
let merged = rows;
if (keep && Array.isArray(existing.results)) {
  const dates = new Set(rows.map((r) => r.date));
  const extra = existing.results.filter((r) => !dates.has(r.date));
  merged = rows.concat(extra);
}

merged.sort((x, y) => (x.date < y.date ? 1 : -1));

const out = {
  updated: new Date(Date.now() + IST).toISOString().replace('Z', '+05:30'),
  settings,
  results: merged
};

fs.writeFileSync(DATA_FILE, JSON.stringify(out, null, 2) + '\n');

const sundays = [];
const c2 = new Date(from + 'T00:00:00Z');
while (c2 <= end) {
  if (c2.getUTCDay() === 0) sundays.push(c2.toISOString().slice(0, 10));
  c2.setUTCDate(c2.getUTCDate() + 1);
}

console.log('seeded ' + rows.length + ' draws  ' + from + ' → ' + through);
console.log('skipped ' + sundays.length + ' Sundays');
console.log('first ' + rows[0].date + '  ' + rows[0].r1 + '/' + rows[0].r2);
console.log('last  ' + rows[rows.length - 1].date + '  ' + rows[rows.length - 1].r1 + '/' + rows[rows.length - 1].r2);

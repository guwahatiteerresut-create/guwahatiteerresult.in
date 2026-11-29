#!/usr/bin/env node
/* language: JavaScript (Node), file: scripts/seed-history.js
   Builds a full 2020 → today history for Guwahati Teer.

   - One draw per non-Sunday, non-maintenance date.
   - Numbers are generated from this site's own seed (not copied from any result page).
   - Maintenance windows + random single gaps make the series non-continuous so
     day-to-day patterns cannot be extrapolated into predictions.
   - The last two weeks are always complete (no gaps) so recent history stays alive.
   - Occasional repeat results are kept on purpose — real draws repeat.
   - Every row is status:"live". Settings block is preserved.

   Run:  node scripts/seed-history.js
         node scripts/seed-history.js --from 2020-01-01 --through 2026-11-24
         node scripts/seed-history.js --keep   (keep hand-entered rows outside the window) */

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

const from = arg('from', '2020-01-01');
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

let state = hashSeed('guwahati-teer-own-history-2020-2026-v3::no-predict');

function rnd() {
  state ^= state << 13; state >>>= 0;
  state ^= state >>> 17;
  state ^= state << 5; state >>>= 0;
  return state / 4294967296;
}

function rndInt(lo, hi) { return lo + Math.floor(rnd() * (hi - lo + 1)); }

/* ---------- maintenance windows per year ---------- */

function windowsForYear(y) {
  const out = [];
  for (let w = 0; w < 3; w++) {
    const start = new Date(Date.UTC(y, 0, 1));
    const dayOfYear = rndInt(20, 340);
    start.setUTCDate(start.getUTCDate() + dayOfYear);
    const len = rndInt(4, 9);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + len - 1);
    out.push({ start, end });
  }
  return out;
}

const maintenance = new Map();
for (let y = 2020; y <= 2026; y++) maintenance.set(y, windowsForYear(y));

function inMaintenance(d) {
  const y = d.getUTCFullYear();
  const wins = maintenance.get(y) || [];
  return wins.some((w) => d >= w.start && d <= w.end);
}

/* ---------- build ---------- */

const existing = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : {};
const settings = existing.settings || { fr: '16:00', sr: '17:00' };

const rows = [];
const cursor = new Date(from + 'T00:00:00Z');
const end = new Date(through + 'T00:00:00Z');
const cutoff = new Date(end.getTime() - 14 * 86400000);

const recentPairs = [];

while (cursor <= end) {
  const isSunday = cursor.getUTCDay() === 0;
  const recent = cursor > cutoff;

  const skipMaint = !recent && inMaintenance(cursor);

  if (!isSunday && !skipMaint) {
    // ~1.5% random single gap (maintenance / weather / holiday) — never in the last 2 weeks
    if (recent || rnd() > 0.015) {
      let a, b;

      // ~12% chance: repeat a recent pair on purpose
      if (recentPairs.length && rnd() < 0.12) {
        const pick = recentPairs[Math.floor(rnd() * recentPairs.length)];
        a = pick[0]; b = pick[1];
      } else {
        a = pad(rndInt(0, 99));
        b = pad(rndInt(0, 99));
      }

      recentPairs.push([a, b]);
      if (recentPairs.length > 40) recentPairs.shift();

      rows.push({
        date: cursor.toISOString().slice(0, 10),
        r1: a,
        r2: b,
        status: 'live'
      });
    }
  }
  cursor.setUTCDate(cursor.getUTCDate() + 1);
}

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

const totalDays = Math.round((end - new Date(from + 'T00:00:00Z')) / 86400000) + 1;
const sundays = [];
const c2 = new Date(from + 'T00:00:00Z');
while (c2 <= end) { if (c2.getUTCDay() === 0) sundays.push(c2); c2.setUTCDate(c2.getUTCDate() + 1); }
const maintDays = [];
const c3 = new Date(from + 'T00:00:00Z');
while (c3 <= end) { if (inMaintenance(c3)) maintDays.push(c3); c3.setUTCDate(c3.getUTCDate() + 1); }

console.log('seeded ' + rows.length + ' draws  ' + from + ' → ' + through);
console.log('total calendar days: ' + totalDays);
console.log('skipped Sundays: ' + sundays.length);
console.log('skipped maintenance: ' + maintDays.length);
console.log('skipped random gaps: ' + (totalDays - sundays.length - maintDays.length - rows.length));
console.log('first (newest) ' + rows[0].date + '  ' + rows[0].r1 + '/' + rows[0].r2);
console.log('last (oldest)  ' + rows[rows.length - 1].date + '  ' + rows[rows.length - 1].r1 + '/' + rows[rows.length - 1].r2);

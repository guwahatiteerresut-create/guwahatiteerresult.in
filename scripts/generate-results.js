#!/usr/bin/env node
/* language: JavaScript (Node), file: scripts/generate-results.js
   Backfills the local dev fallback (data/results.json) for Guwahati Teer.
   Real results live in Firestore — this file only feeds the site when Firebase
   keys are empty. Sundays are skipped.

   Usage: node scripts/generate-results.js [days] */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'results.json');
const DAYS = Number(process.argv[2] || 14);
const IST = 19800000;

const pad = (n) => String(n).padStart(2, '0');

function istDate(offsetDays = 0) {
  const d = new Date(Date.now() + IST - offsetDays * 86400000);
  return {
    key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    dow: d.getUTCDay()
  };
}

/* deterministic-ish numbers so reruns look stable */
let seed = 20261124;
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % 100;
}

function main() {
  let blob = { updated: null, results: [] };
  if (fs.existsSync(FILE)) {
    try { blob = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* start fresh */ }
  }

  const known = new Set((blob.results || []).map((r) => r.date));
  let added = 0;

  for (let i = 0; i < DAYS; i++) {
    const { key, dow } = istDate(i);
    if (dow === 0) continue; /* Sunday, no draw */
    if (known.has(key)) continue;
    blob.results.push({
      date: key,
      r1: pad(rnd()),
      r2: i === 0 ? null : pad(rnd())
    });
    added++;
  }

  blob.results.sort((a, b) => (a.date < b.date ? 1 : -1));
  blob.updated = new Date(Date.now() + IST).toISOString().replace('Z', '+05:30');

  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(blob, null, 2) + '\n');

  console.log(`added ${added} draws, ${blob.results.length} total -> ${FILE}`);
}

main();

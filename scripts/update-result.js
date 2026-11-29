#!/usr/bin/env node
/* language: JavaScript (Node), file: scripts/update-result.js
   Offline fallback: write a Guwahati Teer result into data/results.json.
   The live path is admin/dashboard.html — this is for bulk edits from a terminal.

   Usage:
     node scripts/update-result.js --round 1 --number 42
     node scripts/update-result.js --round 2 --number 7 --date 2026-11-24 */

'use strict';

const fs = require('fs');
const path = require('path');

const FILE = path.resolve(__dirname, '..', 'data', 'results.json');
const IST = 19800000;
const pad = (n) => String(n).padStart(2, '0');

function usage(msg) {
  if (msg) console.error('error: ' + msg);
  console.error('usage: node scripts/update-result.js --round <1|2> --number <0-99> [--date YYYY-MM-DD]');
  process.exit(1);
}

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function istToday() {
  const d = new Date(Date.now() + IST);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const round = Number(arg('round'));
const rawNumber = arg('number');
const date = arg('date') || istToday();

if (![1, 2].includes(round)) usage('--round must be 1 or 2');
if (rawNumber === undefined) usage('--number is required');
if (!/^\d{1,2}$/.test(String(rawNumber)) || Number(rawNumber) > 99) usage('--number must be 0-99');
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) usage('--date must be YYYY-MM-DD');

const blob = fs.existsSync(FILE)
  ? JSON.parse(fs.readFileSync(FILE, 'utf8'))
  : { updated: null, results: [] };

let row = blob.results.find((r) => r.date === date);
if (!row) {
  row = { date, r1: null, r2: null, status: 'live' };
  blob.results.push(row);
}

const value = pad(Number(rawNumber));
if (round === 1) row.r1 = value; else row.r2 = value;

blob.results.sort((a, b) => (a.date < b.date ? 1 : -1));
blob.updated = new Date(Date.now() + IST).toISOString().replace('Z', '+05:30');

fs.writeFileSync(FILE, JSON.stringify(blob, null, 2) + '\n');
console.log(`OK  ${date}  round ${round}  ->  ${value}`);

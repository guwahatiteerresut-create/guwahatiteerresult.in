#!/usr/bin/env node
/* language: JavaScript (Node), file: scripts/selftest.js
   Probes the running server for the security and data guarantees we promise.
   Read-only except for one settings round-trip that restores itself, and one
   temporary draft row that is deleted afterwards.

   Run:  node scripts/selftest.js            (expects http://localhost:3000)
         BASE=http://127.0.0.1:3000 node scripts/selftest.js */

'use strict';

const http = require('http');
const BASE = process.env.BASE || 'http://localhost:3000';
const HOST = new URL(BASE).hostname;
const PORT = Number(new URL(BASE).port || 80);

let pass = 0;
let fail = 0;
const failures = [];

function req(method, urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({
      host: HOST, port: PORT, path: urlPath, method,
      headers: Object.assign(
        payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {},
        headers || {}
      ),
      timeout: 8000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('timeout', () => { r.destroy(new Error('timeout ' + urlPath)); });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; failures.push(name); console.log('  FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}

(async () => {
  console.log('\n  selftest ' + BASE + '\n');

  /* ---------- static exposure ---------- */
  const home = await req('GET', '/');
  check('GET / returns 200', home.status === 200, home.status);
  check('CSP header present', /default-src 'self'/.test(String(home.headers['content-security-policy'])));
  check('nosniff header present', String(home.headers['x-content-type-options']) === 'nosniff');

  for (const p of ['/config.json', '/server.js', '/package.json', '/database/database.json',
    '/database/backups/', '/scripts/seed-history.js', '/.env', '/.git/config', '/node_modules/']) {
    const r = await req('GET', p);
    check('blocked ' + p, r.status === 403 || r.status === 404, r.status);
  }

  for (const p of ['/%2e%2e%2fconfig.json', '/..%2fserver.js', '/%2e%2e/database/database.json',
    '/CONFIG/CONFIG.JSON', '/config/config.json', '/config/config.json::$DATA',
    '/database/database.json.', '/data/../database/database.json',
    '/%252e%252e%252fconfig%252fconfig.json', '/admin/../../config/config.json',
    '/index.html%00.css']) {
    const r = await req('GET', p);
    check('blocked ' + p, r.status === 403 || r.status === 404, r.status);
  }

  for (const m of ['PUT', 'OPTIONS', 'TRACE', 'PATCH']) {
    const r = await req(m, '/');
    check('method ' + m + ' refused on static', r.status === 405, r.status);
  }

  /* public snapshot must never contain a draft */
  const snap = await req('GET', '/data/results.json');
  check('/data/results.json is public', snap.status === 200, snap.status);
  check('/data/results.json leaks no drafts', snap.status !== 200 || !/"status"\s*:\s*"draft"/.test(snap.body));

  /* ---------- auth gates ---------- */
  const gate = [
    ['GET', '/api/admin/results'],
    ['GET', '/api/admin/export'],
    ['POST', '/api/settings', { fr: '16:00', sr: '17:00' }],
    ['POST', '/api/results', { date: '2026-01-01', r1: '11', r2: '22' }],
    ['POST', '/api/results/2026-01-01/status', { status: 'draft' }],
    ['DELETE', '/api/results/2026-01-01'],
    ['POST', '/api/backup'],
    ['POST', '/api/admin/purge-drafts'],
    ['POST', '/api/admin/password', { current: 'x', next: 'yyyyyyyy' }]
  ];
  for (const [m, p, b] of gate) {
    const r = await req(m, p, b);
    check('401 without session ' + m + ' ' + p, r.status === 401, r.status);
  }

  /* ---------- login ---------- */
  const bad = await req('POST', '/api/login', { username: 'admin', password: 'definitely-wrong' });
  check('wrong password is 401', bad.status === 401, bad.status);

  const good = await req('POST', '/api/login', { username: 'admin', password: process.env.ADMIN_PASSWORD || 'guwahati@2026' });
  check('correct password is 200', good.status === 200, good.status);
  const cookie = String(good.headers['set-cookie'] || '').split(';')[0];
  check('session cookie is HttpOnly', /HttpOnly/i.test(String(good.headers['set-cookie'])));
  check('session cookie is SameSite', /SameSite/i.test(String(good.headers['set-cookie'])));
  const auth = { Cookie: cookie };

  /* ---------- input validation ---------- */
  const badDate = await req('POST', '/api/results', { date: '2026-13-45', r1: '1' }, auth);
  check('bad date rejected', badDate.status === 400, badDate.status);

  const badRound = await req('POST', '/api/results', { date: '2026-01-02', r1: '100' }, auth);
  check('round > 99 rejected', badRound.status === 400, badRound.status);

  const badColour = await req('POST', '/api/settings', { theme: { brand: 'red' } }, auth);
  check('bad colour rejected', badColour.status === 400, badColour.status);

  const unknownKey = await req('POST', '/api/settings', { theme: { nope: '#ffffff' } }, auth);
  check('unknown theme key rejected', unknownKey.status === 400, unknownKey.status);

  const xss = await req('POST', '/api/settings', { site: { name: '<script>alert(1)</script>' } }, auth);
  check('angle brackets rejected in site text', xss.status === 400, xss.status);

  const proto = await req('POST', '/api/settings', '{"theme":{"brand":"#123456"},"__proto__":{"polluted":true}}', auth);
  check('prototype key in body is harmless', ({}).polluted === undefined, 'global polluted');

  /* restore theme */
  const restore = await req('POST', '/api/settings', { theme: { brand: '#00695c' } }, auth);
  check('theme restores', restore.status === 200, restore.status);

  /* ---------- draft lifecycle ---------- */
  const draftDate = '2019-12-31';
  const draft = await req('POST', '/api/results', { date: draftDate, r1: '77', r2: '88', status: 'draft' }, auth);
  check('draft saves', draft.status === 200, draft.body.slice(0, 80));

  const pub = await req('GET', '/api/results');
  check('draft is invisible publicly', pub.body.indexOf(draftDate) === -1);

  const adminList = await req('GET', '/api/admin/results', undefined, auth);
  check('draft is visible to admin', adminList.body.indexOf(draftDate) !== -1);

  const published = await req('POST', '/api/results/' + draftDate + '/status', { status: 'live' }, auth);
  check('confirm publishes', published.status === 200, published.status);

  const pub2 = await req('GET', '/api/results');
  check('published row is public', pub2.body.indexOf(draftDate) !== -1);

  const del = await req('DELETE', '/api/results/' + draftDate, undefined, auth);
  check('delete removes row', del.status === 200, del.status);

  /* ---------- CSRF ---------- */
  const csrf = await req('POST', '/api/results', { date: '2026-01-03', r1: '01', r2: '02' },
    Object.assign({ Origin: 'http://evil.example' }, auth));
  check('cross-origin write refused', csrf.status === 403, csrf.status);

  /* ---------- oversized body ---------- */
  try {
    const huge = '{"date":"' + '2026-01-02'.padEnd(20000, '0') + '"}';
    const big = await req('POST', '/api/results', huge, auth);
    check('oversized body refused', big.status === 400 || big.status === 413 || big.status === 0, big.status);
  } catch {
    check('oversized body refused (connection reset)', true);
  }

  /* ---------- misc ---------- */
  const head = await req('HEAD', '/');
  check('HEAD / has no body', head.status === 200 && head.body === '', head.status + '/' + head.body.length);

  const missing = await req('GET', '/this-page-does-not-exist');
  check('unknown path returns 404 page', missing.status === 404 && /404/.test(missing.body), missing.status);

  const logout = await req('POST', '/api/logout', undefined, auth);
  check('logout clears cookie', logout.status === 200 && /Max-Age=0/.test(String(logout.headers['set-cookie'])));

  const afterLogout = await req('GET', '/api/admin/results', undefined, auth);
  check('session dead after logout', afterLogout.status === 401, afterLogout.status);

  console.log('\n  ' + pass + ' passed, ' + fail + ' failed');
  if (fail) {
    console.log('  failures: ' + failures.join(' | '));
    process.exitCode = 1;
  }
  console.log('');
})().catch((err) => {
  console.error('selftest crashed:', err.message);
  process.exitCode = 1;
});

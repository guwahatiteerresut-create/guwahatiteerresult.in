/* language: JavaScript, file: assets/js/app.js
   Dispur Teer Result — public rendering.
   Source of numbers: GET api/results (Node server), data/results.json as static fallback.
   Nothing here invents a result; charts are frequency counts of stored draws. */

(function () {
  'use strict';

  var CFG = window.SITE || { teer: { rounds: ['14:50', '15:50'], targets: [] }, domain: 'guwahatiteerresult.in' };
  var T = CFG.teer;
  var IST = 19800000;                 /* +05:30 in ms */
  var DATA = { results: [], source: 'none' };

  var MD = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  /* ---------- server settings: theme + editable copy ---------- */

  var DEFAULT_SITE = {
    ticker2: 'First round 4:00 PM • Second round 5:00 PM • no draw on Sunday',
    ticker3: 'Common number, house-ending and previous result list updated daily'
  };

  /* admin palette key -> CSS custom property the skin reads */
  var THEME_PROPS = {
    brand: '--blue',
    deep: '--blue-deep',
    mid: '--blue-mid',
    soft: '--blue-soft',
    line: '--blue-line'
  };
  var HEX = /^#[0-9a-f]{6}$/i;
  var THEME_KEY = 'gt_theme';

  function readTheme() {
    try {
      var raw = localStorage.getItem(THEME_KEY);
      if (!raw) return null;
      var t = JSON.parse(raw);
      return t && typeof t === 'object' ? t : null;
    } catch (e) {
      return null;
    }
  }

  function writeTheme(t) {
    try { localStorage.setItem(THEME_KEY, JSON.stringify(t)); } catch (e) { /* private mode */ }
  }

  function setMetaTheme(color) {
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', color);
  }

  function applyTheme(theme) {
    if (!theme || typeof theme !== 'object') return;

    var root = document.documentElement;
    var stored = readTheme() || {};
    var good = {};
    var changed = false;

    Object.keys(THEME_PROPS).forEach(function (k) {
      var v = theme[k];
      if (typeof v === 'string' && HEX.test(v)) {
        root.style.setProperty(THEME_PROPS[k], v);
        good[k] = v;
        changed = true;
      } else if (typeof stored[k] === 'string' && HEX.test(stored[k])) {
        good[k] = stored[k];
      }
    });

    if (typeof theme.brand === 'string' && HEX.test(theme.brand)) setMetaTheme(theme.brand);
    if (changed) writeTheme(good);
  }

  /* painted before the first fetch resolves, so a saved palette never flashes */
  function applyStoredTheme() {
    var t = readTheme();
    if (!t) return;
    var root = document.documentElement;
    if (!root) return;
    Object.keys(THEME_PROPS).forEach(function (k) {
      if (typeof t[k] === 'string' && HEX.test(t[k])) root.style.setProperty(THEME_PROPS[k], t[k]);
    });
    if (typeof t.brand === 'string' && HEX.test(t.brand)) setMetaTheme(t.brand);
  }

  function isText(v) { return typeof v === 'string' && v.trim() !== ''; }

  function applySite(site) {
    if (!site || typeof site !== 'object') return;

    if (isText(site.brandName)) setAll('[data-site-brand]', site.brandName);
    if (isText(site.domain)) setAll('[data-site-domain]', site.domain);
    if (isText(site.name)) setAll('[data-site-name]', site.name);
    if (isText(site.notice)) setAll('[data-site-notice]', site.notice);
    if (isText(site.footer)) setAll('[data-site-footer]', site.footer);

    function wire(sel, value, resolve) {
      var nodes = document.querySelectorAll(sel);
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var v = isText(value) ? value.trim() : '';
        var href = v ? resolve(v) : null;
        if (!href) { el.hidden = true; continue; }
        el.textContent = v;
        el.setAttribute('href', href);
        el.hidden = false;
      }
    }

    wire('[data-site-email]', site.email, function (v) {
      return 'mailto:' + v;
    });
    wire('[data-site-phone]', site.phone, function (v) {
      var n = v.replace(/[^\d+]/g, '');
      return n ? 'tel:' + n : null;
    });
    wire('[data-site-whatsapp]', site.whatsapp, function (v) {
      var n = v.replace(/\D/g, '');
      return n ? 'https://wa.me/' + n : null;
    });
    wire('[data-site-telegram]', site.telegram, function (v) {
      var h = v.replace(/^@+/, '').replace(/\s+/g, '');
      return h ? 'https://t.me/' + h : null;
    });

    var lines = document.querySelectorAll('.news-ticker .ticker-text');
    if (lines.length >= 3) {
      var s = DATA.settings || {};
      var fr = fmt12(s.fr || (T.rounds && T.rounds[0]) || '16:00');
      var sr = fmt12(s.sr || (T.rounds && T.rounds[1]) || '17:00');

      if (isText(site.ticker1)) lines[0].textContent = site.ticker1;

      /* only touch a line the admin actually changed — pages keep their own wording */
      if (isText(site.ticker2) && site.ticker2.trim() !== DEFAULT_SITE.ticker2) {
        lines[1].textContent = site.ticker2.replace(/\{fr\}/g, fr).replace(/\{sr\}/g, sr);
      }
      if (isText(site.ticker3) && site.ticker3.trim() !== DEFAULT_SITE.ticker3) {
        lines[2].textContent = site.ticker3;
      }
    }
  }

  function applyPage(pages) {
    if (!pages || typeof pages !== 'object') return;
    var key = (document.body && document.body.dataset && document.body.dataset.page) || '';
    if (!key || !pages[key] || typeof pages[key] !== 'object') return;
    var p = pages[key];
    var now = new Date(Date.now() + 19800000);
    var todayStr = pad(now.getUTCDate()) + '.' + pad(now.getUTCMonth() + 1) + '.' + now.getUTCFullYear();
    if (isText(p.title)) document.title = p.title.replace(/\{date\}/g, todayStr);
    var h1 = document.querySelector('[data-page-h1]');
    if (h1 && isText(p.h1)) h1.textContent = p.h1.replace(/\{date\}/g, todayStr);
  }

  applyStoredTheme();

  function pad(n) { return String(n).padStart(2, '0'); }

  /* ---------- IST wall clock ---------- */

  function wall() { return new Date(Date.now() + IST); }

  function keyOf(d) {
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  function dotted(key) {
    var a = key.split('-');
    return pad(+a[2]) + '.' + pad(+a[1]) + '.' + a[0];
  }

  function niceDate(key) {
    var a = key.split('-');
    return (+a[2]) + ' ' + MD[+a[1] - 1] + ' ' + a[0];
  }

  function esc(v) {
    return String(v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function clean(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = String(v).replace(/\D/g, '');
    return n === '' ? null : pad(n);
  }

  /* ---------- data ---------- */

  function normalise(list) {
    return (list || [])
      .map(function (r) {
        /* new shape is r1/r2; the old seed kept the pair under teer.guwahati */
        var pair = r.guwahati || (T && T.id ? r[T.id] : null) || [];
        var a = r.r1 !== undefined ? r.r1 : pair[0];
        var b = r.r2 !== undefined ? r.r2 : pair[1];
        return { date: r.date, r1: clean(a), r2: clean(b) };
      })
      .filter(function (r) { return /^\d{4}-\d{2}-\d{2}$/.test(r.date || ''); })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  }

  function loadLocal() {
    return fetch('data/results.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        DATA = { results: normalise(j.results || j), source: 'local', settings: j.settings || null };
      })
      .catch(function () { DATA = { results: [], source: 'none', settings: null }; });
  }

  function load() {
    return fetch('api/results', { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        DATA = { results: normalise(j.results), source: 'api', settings: j.settings || null };
      })
      .catch(function () { return loadLocal(); });
  }

  /* ---------- round times (admin-controlled) ---------- */

  function fmt12(v) {
    var a = String(v || '').split(':');
    if (a.length < 2) return v;
    var h = +a[0], m = +a[1];
    return (((h + 11) % 12) + 1) + ':' + pad(m) + ' ' + (h >= 12 ? 'PM' : 'AM');
  }

  function paintTimes() {
    var s = DATA.settings || {};
    var fr = fmt12(s.fr || (T.rounds && T.rounds[0]) || '16:00');
    var sr = fmt12(s.sr || (T.rounds && T.rounds[1]) || '17:00');
    setAll('[data-fr-time]', fr);
    setAll('[data-sr-time]', sr);
  }

  function rowFor(key) {
    for (var i = 0; i < DATA.results.length; i++) if (DATA.results[i].date === key) return DATA.results[i];
    return null;
  }

  /* The board does not reset at midnight. It keeps the newest published draw
     (date and numbers) until one hour before the next first round — 3:00 PM for
     a 4:00 PM draw — then it rolls: today's date, XX until the number is entered.
     Sunday never rolls; there is no draw, so Saturday stays on screen. */
  function boardCutoff() {
    var s = DATA.settings || {};
    var m = String(s.fr || '16:00').match(/^(\d{1,2}):(\d{2})$/);
    var fr = m ? (+m[1]) * 60 + (+m[2]) : 16 * 60;
    return (fr - 60 + 1440) % 1440;
  }

  function boardKey(now) {
    var today = keyOf(now);
    var mins = now.getUTCHours() * 60 + now.getUTCMinutes();
    if (now.getUTCDay() !== 0 && mins >= boardCutoff()) return today;
    // before the roll the previous draw stays up — even if tomorrow's row was
    // entered early, the board date must not jump ahead of 3:00 PM
    for (var i = 0; i < DATA.results.length; i++) {
      if (DATA.results[i].date < today) return DATA.results[i].date;
    }
    for (var j = 0; j < DATA.results.length; j++) {
      if (DATA.results[j].date <= today) return DATA.results[j].date;
    }
    return today;
  }

  /* ---------- header bits ---------- */

  function fillDates() {
    var now = wall();
    var key = boardKey(now);
    var dow = new Date(key + 'T00:00:00Z').getUTCDay();

    setAll('[data-today]', dotted(key));
    setAll('[data-updated]', niceDate(key) + ' · ' + DOW[dow]);
    setAll('[data-year]', String(now.getUTCFullYear()));

    document.title = 'Dispur Teer Result Today ' + dotted(key) +
      ' | Teer Common Number | Previous Result List';
  }

  function setAll(sel, text) {
    var nodes = document.querySelectorAll(sel);
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = text;
  }

  /* ---------- today's table ---------- */

  function renderToday() {
    var now = wall();
    var key = boardKey(now);
    var row = rowFor(key);
    paint('[data-fr]', row ? row.r1 : null);
    paint('[data-sr]', row ? row.r2 : null);
    setAll('[data-today]', dotted(key));
  }

  function paint(sel, value) {
    var nodes = document.querySelectorAll(sel);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (value === null || value === undefined) {
        el.textContent = 'XX';
        el.classList.add('pending');
      } else {
        el.textContent = value;
        el.classList.remove('pending');
      }
    }
  }

  /* ---------- charts, computed from stored draws ---------- */

  function tally(list, pick) {
    var map = {};
    list.forEach(function (r) {
      var v = pick(r);
      if (v === null) return;
      map[v] = (map[v] || 0) + 1;
    });
    return Object.keys(map)
      .map(function (k) { return { n: k, c: map[k] }; })
      .sort(function (a, b) { return b.c - a.c || a.n.localeCompare(b.n); });
  }

  function renderCommon() {
    var host = document.getElementById('common-circles');
    if (!host) return;

    /* endings of every stored result, last 30 draws */
    var recent = DATA.results.slice(0, 30);
    var endings = recent.reduce(function (acc, r) {
      [r.r1, r.r2].forEach(function (v) { if (v) acc.push({ v: v.slice(1) }); });
      return acc;
    }, []);

    var top = tally(endings, function (x) { return x.v; }).slice(0, 5);

    if (!top.length) {
      host.innerHTML = '<span>--</span><span>--</span><span>--</span><span>--</span><span>--</span>';
      return;
    }

    host.innerHTML = top.map(function (t) { return '<span>' + esc(t.n) + '</span>'; }).join('');
  }

  function renderDirect() {
    var recent = DATA.results.slice(0, 30);
    var full = recent.reduce(function (acc, r) {
      [r.r1, r.r2].forEach(function (v) { if (v) acc.push({ v: v }); });
      return acc;
    }, []);

    var ranked = tally(full, function (x) { return x.v; }).map(function (t) { return t.n; });
    if (!ranked.length) return;

    var fr = ranked.slice(0, 3);
    var sr = ranked.slice(3, 6);
    while (sr.length < 3) sr.push(ranked[sr.length % ranked.length]);

    setText('dc-fr', fr.join(' '));
    setText('dc-sr', sr.join(' '));
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function renderSplit() {
    var last = DATA.results[0];
    if (!last) return;

    setText('he-house-fr', last.r1 ? last.r1[0] : '-');
    setText('he-ending-fr', last.r1 ? last.r1[1] : '-');
    setText('he-house-sr', last.r2 ? last.r2[0] : '-');
    setText('he-ending-sr', last.r2 ? last.r2[1] : '-');
  }

  /* ---------- archive ---------- */

  function renderArchive() {
    var body = document.getElementById('archive-body');
    if (!body) return;

    var months = {};
    DATA.results.forEach(function (r) {
      var a = r.date.split('-');
      months[a[0] + '-' + a[1]] = true;
    });

    var keys = Object.keys(months).sort().reverse();
    var mSel = document.getElementById('f-month');
    var ySel = document.getElementById('f-year');

    if (mSel && !mSel.options.length) {
      mSel.innerHTML = '<option value="">All months</option>' + keys.map(function (k) {
        var a = k.split('-');
        return '<option value="' + k + '">' + MD[+a[1] - 1] + ' ' + a[0] + '</option>';
      }).join('');
      var todayKey = keyOf(wall()).slice(0, 7);
      if (months[todayKey]) mSel.value = todayKey;
    }

    if (ySel && !ySel.options.length) {
      var years = keys.map(function (k) { return k.split('-')[0]; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
      ySel.innerHTML = '<option value="">All years</option>' + years.map(function (y) {
        return '<option value="' + y + '">' + y + '</option>';
      }).join('');
    }

    function draw() {
      var mk = mSel ? mSel.value : '';
      var yk = ySel ? ySel.value : '';
      var rows = DATA.results.filter(function (r) {
        if (mk && r.date.slice(0, 7) !== mk) return false;
        if (yk && r.date.slice(0, 4) !== yk) return false;
        return true;
      });

      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="3" class="archive-empty">No draws recorded for this filter.</td></tr>';
        return;
      }

      body.innerHTML = rows.map(function (r) {
        function cell(v) {
          return v ? '<td><span class="n">' + esc(v) + '</span></td>'
                   : '<td><span class="n dash">--</span></td>';
        }
        return '<tr><td class="date">' + dotted(r.date) + '</td>' + cell(r.r1) + cell(r.r2) + '</tr>';
      }).join('');
    }

    if (mSel) mSel.addEventListener('change', draw);
    if (ySel) ySel.addEventListener('change', draw);
    draw();
  }

  /* ---------- share ---------- */

  function wireShare() {
    var url = location.origin + location.pathname;
    var text = 'Dispur Teer Result today — ' + dotted(keyOf(wall()));

    document.querySelectorAll('[data-share]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var kind = a.getAttribute('data-share');
        if (kind === 'wa') {
          window.open('https://wa.me/?text=' + encodeURIComponent(text + ' ' + url), '_blank', 'noopener');
        } else if (kind === 'tg') {
          window.open('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text), '_blank', 'noopener');
        } else if (kind === 'copy') {
          if (navigator.clipboard) navigator.clipboard.writeText(url);
          var old = a.textContent;
          a.textContent = 'Copied';
          setTimeout(function () { a.textContent = old; }, 1200);
        }
      });
    });
  }

  /* ---------- archive search on the history page ---------- */

  function wireHistorySearch() {
    var q = document.getElementById('hist-q');
    var body = document.getElementById('hist-body');
    if (!q || !body) return;

    q.addEventListener('input', function () {
      var term = q.value.trim().toLowerCase();
      var rows = !term ? DATA.results : DATA.results.filter(function (r) {
        return (r.date + ' ' + dotted(r.date) + ' ' + niceDate(r.date)).toLowerCase().indexOf(term) !== -1;
      });
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="3" class="archive-empty">No draw matches that date.</td></tr>';
        return;
      }
      body.innerHTML = rows.map(function (r) {
        function cell(v) { return v ? '<td><span class="n">' + esc(v) + '</span></td>' : '<td><span class="n dash">--</span></td>'; }
        return '<tr><td class="date">' + dotted(r.date) + '</td>' + cell(r.r1) + cell(r.r2) + '</tr>';
      }).join('');
    });
  }

  function renderHistoryTable() {
    var body = document.getElementById('hist-body');
    if (!body) return;
    body.innerHTML = DATA.results.map(function (r) {
      function cell(v) { return v ? '<td><span class="n">' + esc(v) + '</span></td>' : '<td><span class="n dash">--</span></td>'; }
      return '<tr><td class="date">' + dotted(r.date) + '</td>' + cell(r.r1) + cell(r.r2) + '</tr>';
    }).join('') || '<tr><td colspan="3" class="archive-empty">No draws recorded yet.</td></tr>';

    var count = document.getElementById('hist-count');
    if (count) count.textContent = DATA.results.length;
    var latest = document.getElementById('hist-latest');
    if (latest) latest.textContent = DATA.results[0] ? dotted(DATA.results[0].date) : '—';
  }

  /* ---------- contact ---------- */

  function wireContact() {
    var form = document.getElementById('contact-form');
    if (!form) return;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = (form.elements.name.value || '').trim();
      var mail = (form.elements.email.value || '').trim();
      var msg = (form.elements.message.value || '').trim();
      if (!msg) { form.elements.message.focus(); return; }

      location.href = 'mailto:' + CFG.email +
        '?subject=' + encodeURIComponent('Site enquiry from ' + (name || 'a visitor')) +
        '&body=' + encodeURIComponent(msg + '\n\n- ' + name + (mail ? '\n' + mail : ''));
    });
  }

  /* ---------- auto refresh at draw close + midnight ---------- */

  function msUntil(h, m) {
    var now = wall();
    var t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m));
    if (t.getTime() <= now.getTime()) t.setUTCDate(t.getUTCDate() + 1);
    return t.getTime() - now.getTime();
  }

  function renderExternal() {
    var shFr = document.querySelector('[data-sh-fr]');
    if (!shFr) return;
    fetch('/api/external-results', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        var p = j.pending || {};
        // XX is the honest default: no number is printed until that round is actually out.
        function paint(sel, value, pending) {
          var el = document.querySelector(sel);
          if (!el) return;
          if (value && !pending) { el.textContent = value; el.classList.remove('pending'); }
          else { el.textContent = 'XX'; el.classList.add('pending'); }
        }
        paint('[data-sh-fr]', j.shillong && j.shillong.fr, p.shillong && p.shillong.fr);
        paint('[data-sh-sr]', j.shillong && j.shillong.sr, p.shillong && p.shillong.sr);
        var d = j.dateDisplay || j.date || '';
        var shDateEl = document.querySelector('[data-sh-date]'); if (shDateEl) shDateEl.textContent = d || '--';
        var extDateEl = document.querySelector('[data-ext-date]'); if (extDateEl) extDateEl.textContent = d || '--';
      })
      .catch(function () { /* leave XX in place rather than showing a stale number */ });
  }

  function scheduleAutoRefresh() {
    var s = DATA.settings || {};
    var m = String(s.fr || '16:00').match(/^(\d{1,2}):(\d{2})$/);
    var frH = m ? +m[1] : 16, frM = m ? +m[2] : 0;
    var cut = (frH * 60 + frM - 60 + 1440) % 1440;
    var delays = [
      msUntil(Math.floor(cut / 60), (cut % 60) + 1),
      msUntil(frH, frM + 1),
      msUntil(frH + 1, frM + 1)
    ];
    var next = Math.min.apply(null, delays);
    if (next > 0 && next < 25 * 60 * 60 * 1000) {
      setTimeout(function () { location.reload(); }, next);
    }
  }

  function tick() {
    fillDates();
    renderToday();
    renderExternal();
  }


  function boot() {
    fillDates();
    paintTimes();
    wireContact();
    wireShare();

    load().then(function () {
      var settings = (DATA && DATA.settings) || {};
      paintTimes();
      applyTheme(settings.theme);
      applySite(settings.site);
      applyPage(settings.pages);
      fillDates();
      renderToday();
      scheduleAutoRefresh();
      renderExternal();
      setInterval(tick, 5 * 60 * 1000); // re-read the clock every 5 min, no reload needed
      renderCommon();
      renderDirect();
      renderSplit();
      renderArchive();
      renderHistoryTable();
      wireHistorySearch();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

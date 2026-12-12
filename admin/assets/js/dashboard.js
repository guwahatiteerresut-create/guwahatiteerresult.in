/* language: JavaScript, file: admin/dashboard.js
   Control room for guwahatiteerresult.in.

     GET  api/admin/results          every row, drafts included
     POST api/results                { date, r1, r2, status: 'draft' | 'live' }
     POST api/results/<date>/status  { status }
     DELETE api/results/<date>
     GET  api/settings               times, theme, site text
     POST api/settings               { fr, sr } | { theme } | { site }
     POST api/backup                 snapshot the database
     POST api/admin/purge-drafts     drop every unpublished row
     POST api/admin/password         rotate credentials (kills all sessions)

   A row is invisible on the public site until its status is "live".
   Draft, edit it, delete it — nothing shows until Confirm & publish. */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var rows = [];
  var settings = { fr: '16:00', sr: '17:00' };
  var editing = null;
  var filter = 'all';

  function istToday() {
    var d = new Date(Date.now() + 19800000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  function pretty(key) {
    var a = String(key).split('-');
    if (a.length !== 3) return key;
    var d = new Date(Date.UTC(+a[0], +a[1] - 1, +a[2]));
    return DOW[d.getUTCDay()] + ', ' + pad(+a[2]) + ' ' + MON[+a[1] - 1] + ' ' + a[0];
  }

  function isSunday(key) {
    var a = String(key).split('-');
    if (a.length !== 3) return false;
    return new Date(Date.UTC(+a[0], +a[1] - 1, +a[2])).getUTCDay() === 0;
  }

  function log(msg, kind) {
    var el = $('log');
    el.textContent = msg || '';
    el.className = 'log' + (kind ? ' ' + kind : '');
  }

  function num(v) {
    return v === null || v === undefined || v === '' ? '--' : pad(v);
  }

  function api(url, options) {
    return fetch(url, Object.assign({ cache: 'no-store' }, options || {}))
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          if (!r.ok) throw new Error(body.error || ('Request failed (' + r.status + ')'));
          return body;
        });
      });
  }

  function post(url, payload) {
    return api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  }

  /* ---------- auth guard ---------- */

  api('/api/session')
    .then(function (s) {
      if (!s.auth) { location.replace('/admin/login'); return; }
      load();
      loadSettings();
      loadExternal();
    })
    .catch(function () { log('Server not reachable. Start it with "npm start".', 'err'); });

  $('signout').addEventListener('click', function () {
    fetch('/api/logout', { method: 'POST' })
      .catch(function () {})
      .then(function () { location.replace('/admin/login'); });
  });

  /* ---------- data ---------- */

  function load() {
    api('/api/admin/results')
      .then(function (j) {
        rows = (j.results || []).map(function (r) {
          return {
            date: r.date,
            r1: r.r1 || null,
            r2: r.r2 || null,
            status: r.status === 'live' ? 'live' : 'draft'
          };
        });
        if (j.settings) {
          settings = j.settings;
          $('time-fr').value = settings.fr;
          $('time-sr').value = settings.sr;
        }
        populateMonths();
        render();
        loadPosts();
        loadPageFields();
      })
      .catch(function (err) {
        if (/sign in/i.test(err.message)) { location.replace('/admin/login'); return; }
        log('Could not load results: ' + err.message, 'err');
      });
  }

  function render() {
    var term = $('search').value.trim().toLowerCase();

    var month = ($('list-month') && $('list-month').value) || 'all';

    var shown = rows.filter(function (r) {
      if (filter === 'draft' && r.status !== 'draft') return false;
      if (month !== 'all' && r.date.indexOf(month) !== 0) return false;
      if (!term) return true;
      return (r.date + ' ' + pretty(r.date)).toLowerCase().indexOf(term) !== -1;
    });

    $('list').innerHTML = shown.map(function (r) {
      var live = r.status === 'live';
      var now = Date.now();
      var relMs = function (key) {
        var t = key === 'r1' ? (r.rel1 || '16:00') : (r.rel2 || '17:00');
        var ms = Date.parse(r.date + 'T' + t + ':00+05:30');
        return isFinite(ms) ? ms : 0;
      };
      var sched = [];
      if (r.r1 && now < relMs('r1')) sched.push('F/R ' + (r.rel1 || '16:00'));
      if (r.r2 && now < relMs('r2')) sched.push('S/R ' + (r.rel2 || '17:00'));
      var schedBadge = sched.length ? '<span class="badge sched" title="Stored, hidden on the site until the draw time">⏱ ' + esc(sched.join(' · ')) + '</span>' : '';
      return '<li data-date="' + esc(r.date) + '" class="' + esc(r.status) + '">' +
        '<span class="d">' + esc(r.date) + '<em>' + pretty(r.date).split(',')[0] + '</em></span>' +
        '<span class="n">' + num(r.r1) + '<span class="sep">/</span>' + num(r.r2) + '</span>' +
        '<span class="badge ' + esc(r.status) + '">' + (live ? 'live' : 'draft') + '</span>' +
        schedBadge +
        '<button class="ico" data-act="toggle" title="' + (live ? 'Move back to draft' : 'Publish') + '" aria-label="' + (live ? 'Unpublish' : 'Publish') + ' ' + esc(r.date) + '">' + (live ? '↓' : '✓') + '</button>' +
        '<button class="ico edit" data-act="edit" title="Edit" aria-label="Edit ' + esc(r.date) + '">✎</button>' +
        '<button class="ico del" data-act="del" title="Delete" aria-label="Delete ' + esc(r.date) + '">✕</button>' +
      '</li>';
    }).join('');

    $('empty').classList.toggle('hidden', shown.length > 0);
    stats();
  }

  function stats() {
    var today = istToday();
    var t = rows.filter(function (r) { return r.date === today; })[0];
    var drafts = rows.filter(function (r) { return r.status === 'draft'; });

    $('stat-today').className = 'stat ' + (t && t.status === 'live' ? 'ok' : t ? 'wait' : 'wait');
    $('stat-today').querySelector('.v').textContent =
      t ? num(t.r1) + '/' + num(t.r2) + (t.status === 'live' ? '' : ' ·') : 'none';

    $('stat-draft').textContent = drafts.length;
    $('stat-drafts').className = 'stat ' + (drafts.length ? 'wait' : 'ok');
    $('stat-total').textContent = rows.filter(function (r) { return r.status === 'live'; }).length;
  }

  /* ---------- list actions ---------- */

  $('list').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;

    var li = btn.closest('li');
    var date = li.getAttribute('data-date');
    var row = rows.filter(function (r) { return r.date === date; })[0];
    if (!row) return;

    var act = btn.getAttribute('data-act');

    if (act === 'edit') { startEdit(row); return; }

    if (act === 'toggle') {
      var next = row.status === 'live' ? 'draft' : 'live';
      if (next === 'draft' && !confirm('Take ' + pretty(date) + ' off the public site?')) return;
      post('/api/results/' + encodeURIComponent(date) + '/status', { status: next })
        .then(function (res) {
          row.status = res.row.status;
          render();
          log(next === 'live' ? 'Published ' + date + '.' : 'Moved ' + date + ' back to draft.', 'ok');
        })
        .catch(function (err) { log(err.message, 'err'); });
      return;
    }

    if (act === 'del') {
      if (!confirm('Delete the entry for ' + pretty(date) + '? This cannot be undone.')) return;
      api('/api/results/' + encodeURIComponent(date), { method: 'DELETE' })
        .then(function () {
          rows = rows.filter(function (r) { return r.date !== date; });
          if (editing === date) cancelEdit();
          render();
          log('Deleted ' + date + '.', 'ok');
        })
        .catch(function (err) { log(err.message, 'err'); });
    }
  });

  function setFormState(status) {
    var el = $('form-state');
    el.className = 'badge ' + status;
    el.textContent = status;
  }

  function startEdit(row) {
    editing = row.date;
    var f = $('entry-form');
    f.elements.date.value = row.date;
    f.elements.r1.value = row.r1 || '';
    f.elements.r2.value = row.r2 || '';
    $('form-title').textContent = 'Edit ' + pretty(row.date);
    setFormState(row.status);
    $('save-btn').textContent = row.status === 'live' ? 'Update live' : 'Confirm & publish';
    $('draft-btn').textContent = row.status === 'live' ? 'Move to draft' : 'Save draft';
    $('hint').textContent = row.status === 'live'
      ? 'This draw is live. Edits go public the moment you update.'
      : 'Stored as a draft — the public site cannot see it yet.';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    f.elements.r1.focus();
  }

  function cancelEdit() {
    editing = null;
    var f = $('entry-form');
    f.elements.r1.value = '';
    f.elements.r2.value = '';
    f.elements.date.value = istToday();
    $('form-title').textContent = 'Enter result';
    setFormState('draft');
    $('save-btn').textContent = 'Confirm & publish';
    $('draft-btn').textContent = 'Save draft';
    $('hint').textContent = 'Nothing is visible on the site until you publish.';
    log('');
  }

  $('refresh').addEventListener('click', function () { load(); log('Reloaded.', 'ok'); });
  $('search').addEventListener('input', render);

  $('f-all').addEventListener('click', function () {
    filter = 'all';
    $('f-all').classList.add('on');
    $('f-draft').classList.remove('on');
    render();
  });

  $('f-draft').addEventListener('click', function () {
    filter = 'draft';
    $('f-draft').classList.add('on');
    $('f-all').classList.remove('on');
    render();
  });

  $('entry-form').elements.date.addEventListener('change', function () {
    if (isSunday(this.value)) log('Sunday has no draw — saving this date will still work, it just will not appear anywhere else.', 'warn');
  });

  /* ---------- save ---------- */

  function readNum(input, label) {
    var s = String(input.value || '').trim();
    if (!s) return null;
    if (!/^\d{1,2}$/.test(s) || Number(s) > 99) throw new Error(label + ' must be 0-99.');
    return pad(Number(s));
  }

  function save(status, btn) {
    var f = $('entry-form');
    var date = f.elements.date.value;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return log('Pick a date first.', 'err');

    var r1, r2;
    try {
      r1 = readNum(f.elements.r1, '1st round');
      r2 = readNum(f.elements.r2, '2nd round');
    } catch (err) {
      return log(err.message, 'err');
    }
    if (r1 === null && r2 === null) return log('Enter at least one round.', 'err');

    btn.disabled = true;
    log(status === 'live' ? 'Publishing…' : 'Saving draft…');

    post('/api/results', { date: date, r1: r1, r2: r2, status: status })
      .then(function (res) {
        var row = res.row;
        var existing = rows.filter(function (r) { return r.date === row.date; })[0];
        if (existing) {
          existing.r1 = row.r1;
          existing.r2 = row.r2;
          existing.status = row.status;
        } else {
          rows.push({ date: row.date, r1: row.r1, r2: row.r2, status: row.status });
          rows.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
        }
        render();
        log(status === 'live'
          ? 'Live — ' + row.date + ' → ' + num(row.r1) + ' / ' + num(row.r2)
          : 'Draft saved for ' + row.date + '. Publish when you are ready.', 'ok');

        if (editing) cancelEdit();
        f.elements.r1.value = '';
        f.elements.r2.value = '';
      })
      .catch(function (err) {
        log(err.message, 'err');
        if (/sign in/i.test(err.message)) setTimeout(function () { location.replace('/admin/login'); }, 900);
      })
      .finally(function () { btn.disabled = false; });
  }

  $('entry-form').addEventListener('submit', function (e) {
    e.preventDefault();
    save('live', $('save-btn'));
  });

  $('draft-btn').addEventListener('click', function () { save('draft', this); });

  /* ---------- round times ---------- */

  $('time-save').addEventListener('click', function () {
    var btn = this;
    var fr = $('time-fr').value;
    var sr = $('time-sr').value;
    if (!fr || !sr) { $('time-log').textContent = 'Both times are required.'; return; }

    btn.disabled = true;
    post('/api/settings', { fr: fr, sr: sr })
      .then(function (res) {
        settings = res.settings;
        $('time-log').textContent = 'Saved — first round ' + fmt(settings.fr) + ', second ' + fmt(settings.sr) + '.';
      })
      .catch(function (err) { $('time-log').textContent = err.message; })
      .finally(function () { btn.disabled = false; });
  });

  /* ---------- Shillong (display only) ---------- */

  function loadExternal() {
    api('/api/external-results')
      .then(function (j) {
        $('ext-sh-fr').value = (j.shillong && j.shillong.fr) || '';
        $('ext-sh-sr').value = (j.shillong && j.shillong.sr) || '';
        var st = $('ext-state');
        if (st) st.textContent = j.source === 'admin' ? 'pinned by admin' : 'live feed';
      })
      .catch(function () {});
  }

  function extPayload() {
    return {
      date: istToday(),
      shillong: { fr: $('ext-sh-fr').value.trim(), sr: $('ext-sh-sr').value.trim() }
    };
  }

  $('ext-save').addEventListener('click', function () {
    var btn = this;
    var p = extPayload();
    btn.disabled = true;
    post('/api/external-override', p)
      .then(function () { $('ext-log').textContent = 'Pinned for today. These numbers show on the home page until midnight.'; loadExternal(); })
      .catch(function (err) { $('ext-log').textContent = err.message; })
      .finally(function () { btn.disabled = false; });
  });

  $('ext-clear').addEventListener('click', function () {
    var btn = this;
    btn.disabled = true;
    post('/api/external-override', { date: istToday(), shillong: {} })
      .then(function () {
        $('ext-log').textContent = 'Pin cleared. The live feed decides again; missing rounds show XX.';
        ['ext-sh-fr', 'ext-sh-sr'].forEach(function (id) { $(id).value = ''; });
        loadExternal();
      })
      .catch(function (err) { $('ext-log').textContent = err.message; })
      .finally(function () { btn.disabled = false; });
  });

  function fmt(v) {
    var a = String(v).split(':');
    var h = +a[0], m = +a[1];
    return (((h + 11) % 12) + 1) + ':' + pad(m) + ' ' + (h >= 12 ? 'PM' : 'AM');
  }

  /* ---------- appearance + site content ---------- */

  var THEME_FIELDS = [
    { key: 'brand', input: 'c-brand', hex: 'h-brand' },
    { key: 'deep', input: 'c-deep', hex: 'h-deep' },
    { key: 'mid', input: 'c-mid', hex: 'h-mid' },
    { key: 'soft', input: 'c-soft', hex: 'h-soft' },
    { key: 'line', input: 'c-line', hex: 'h-line' }
  ];

  var FALLBACK_THEME = {
    brand: '#00695c', deep: '#004d40', mid: '#00897b', soft: '#e0f2f1', line: '#b2dfdb'
  };

  var PRESETS = {
    teal: { brand: '#00695c', deep: '#004d40', mid: '#00897b', soft: '#e0f2f1', line: '#b2dfdb' },
    blue: { brand: '#0d47a1', deep: '#09387f', mid: '#1565c0', soft: '#e3f2fd', line: '#d5e3ff' },
    indigo: { brand: '#303f9f', deep: '#1a237e', mid: '#3f51b5', soft: '#e8eaf6', line: '#c5cae9' },
    maroon: { brand: '#8e1b2e', deep: '#5c0f1d', mid: '#b23a48', soft: '#fdecef', line: '#f5c6ce' },
    slate: { brand: '#37474f', deep: '#263238', mid: '#546e7a', soft: '#eceff1', line: '#cfd8dc' },
    forest: { brand: '#2e7d32', deep: '#1b5e20', mid: '#43a047', soft: '#e8f5e9', line: '#c8e6c9' }
  };

  var SITE_FIELDS = [
    'name', 'brandName', 'domain', 'ticker1', 'ticker2', 'ticker3',
    'notice', 'footer', 'phone', 'email', 'whatsapp', 'telegram'
  ];

  var HEX = /^#[0-9a-f]{6}$/;

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normTheme(t) {
    var out = {};
    THEME_FIELDS.forEach(function (f) {
      var v = String(t && t[f.key] ? t[f.key] : '').toLowerCase();
      out[f.key] = HEX.test(v) ? v : FALLBACK_THEME[f.key];
    });
    return out;
  }

  function readTheme() {
    var t = {};
    THEME_FIELDS.forEach(function (f) {
      var v = String($(f.input).value || '').toLowerCase();
      t[f.key] = HEX.test(v) ? v : FALLBACK_THEME[f.key];
    });
    return t;
  }

  function paintTheme(t) {
    t = normTheme(t);
    THEME_FIELDS.forEach(function (f) {
      $(f.input).value = t[f.key];
      $(f.hex).textContent = t[f.key];
    });
    $('pv-head').style.background = t.brand;
    $('pv-head').style.color = t.soft;
    $('pv-mark').style.background = t.soft;
    $('pv-mark').style.color = t.brand;
    $('pv-nav').style.color = t.soft;
    $('pv-body').style.background = t.soft;
    $('pv-thead').style.background = t.mid;
    var row = document.querySelector('.pv-row');
    if (row) row.style.borderColor = t.line;
    $('pv-link').style.color = t.mid;
    $('pv-link').style.borderBottomColor = t.mid;
  }

  function paintSite(site) {
    SITE_FIELDS.forEach(function (k) {
      var el = $('site-' + k);
      if (el) el.value = site && site[k] !== undefined && site[k] !== null ? String(site[k]) : '';
    });
  }

  function loadSettings() {
    api('/api/settings')
      .then(function (j) {
        var s = j.settings || {};
        if (s.fr) { settings.fr = s.fr; $('time-fr').value = s.fr; }
        if (s.sr) { settings.sr = s.sr; $('time-sr').value = s.sr; }
        settings.theme = normTheme(s.theme);
        settings.site = s.site || {};
        settings.pages = s.pages || settings.pages || {};
        paintTheme(settings.theme);
        paintSite(settings.site);
      })
      .catch(function (err) {
        var el = $('theme-log');
        el.className = 'log err';
        el.textContent = 'Could not load settings: ' + err.message;
      });
  }

  THEME_FIELDS.forEach(function (f) {
    $(f.input).addEventListener('input', function () {
      paintTheme(readTheme());
      $('theme-log').className = 'log';
      $('theme-log').textContent = '';
    });
  });

  $('presets').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-preset]');
    if (!btn) return;
    var p = PRESETS[btn.getAttribute('data-preset')];
    if (!p) return;
    paintTheme(p);
    $('theme-log').className = 'log';
    $('theme-log').textContent = btn.textContent.trim() + ' palette loaded — save to apply.';
  });

  $('theme-save').addEventListener('click', function () {
    var btn = this;
    var out = $('theme-log');
    var t = readTheme();
    btn.disabled = true;
    out.className = 'log';
    out.textContent = 'Saving colours…';

    post('/api/settings', { theme: t })
      .then(function (res) {
        settings.theme = normTheme(res.settings && res.settings.theme);
        paintTheme(settings.theme);
        out.className = 'log ok';
        out.textContent = 'Colours saved — ' + settings.theme.brand + ' / ' + settings.theme.mid + '.';
      })
      .catch(function (err) {
        out.className = 'log err';
        out.textContent = err.message;
      })
      .finally(function () { btn.disabled = false; });
  });

  $('site-save').addEventListener('click', function () {
    var btn = this;
    var out = $('site-log');
    var body = {};
    SITE_FIELDS.forEach(function (k) { body[k] = $('site-' + k).value; });

    btn.disabled = true;
    out.className = 'log';
    out.textContent = 'Saving content…';

    post('/api/settings', { site: body })
      .then(function (res) {
        settings.site = (res.settings && res.settings.site) || body;
        paintSite(settings.site);
        out.className = 'log ok';
        out.textContent = 'Site content saved.';
      })
      .catch(function (err) {
        out.className = 'log err';
        out.textContent = err.message;
      })
      .finally(function () { btn.disabled = false; });
  });

  /* ---------- security ---------- */

  $('pw-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var out = $('pw-log');
    var btn = $('pw-save');
    var cur = $('pw-current').value;
    var next = $('pw-next').value;
    var confirmPw = $('pw-confirm').value;

    out.className = 'log';

    if (!cur) {
      out.className = 'log err';
      out.textContent = 'Enter your current password.';
      return;
    }
    if (next.length < 8) {
      out.className = 'log err';
      out.textContent = 'New password must be at least 8 characters.';
      return;
    }
    if (next !== confirmPw) {
      out.className = 'log err';
      out.textContent = 'The two new passwords do not match.';
      return;
    }

    btn.disabled = true;
    out.textContent = 'Changing…';

    post('/api/admin/password', { current: cur, next: next })
      .then(function () {
        out.className = 'log ok';
        out.textContent = 'Password changed — signing you out.';
        $('pw-form').reset();
        setTimeout(function () { location.replace('/admin/login'); }, 1200);
      })
      .catch(function (err) {
        btn.disabled = false;
        out.className = 'log err';
        out.textContent = /wrong/i.test(String(err.message)) ? 'Current password is wrong.' : err.message;
      });
  });

  /* ---------- tools ---------- */

  $('backup-btn').addEventListener('click', function () {
    var btn = this;
    var out = $('tools-log');
    btn.disabled = true;
    out.className = 'log';
    out.textContent = 'Writing backup…';

    post('/api/backup', {})
      .then(function (res) {
        out.className = 'log ok';
        out.textContent = 'Backup written — ' + res.file + ' (' + res.rows + ' row' + (res.rows === 1 ? '' : 's') + ').';
      })
      .catch(function (err) {
        out.className = 'log err';
        out.textContent = err.message;
      })
      .finally(function () { btn.disabled = false; });
  });

  $('purge-btn').addEventListener('click', function () {
    var btn = this;
    var out = $('tools-log');
    var drafts = rows.filter(function (r) { return r.status === 'draft'; }).length;

    if (!confirm('Delete ' + drafts + ' draft' + (drafts === 1 ? '' : 's') + '? This cannot be undone.')) return;

    btn.disabled = true;
    out.className = 'log';
    out.textContent = 'Deleting drafts…';

    post('/api/admin/purge-drafts', {})
      .then(function (res) {
        out.className = 'log ok';
        out.textContent = 'Removed ' + res.removed + ' draft' + (res.removed === 1 ? '' : 's') + '.';
        load();
      })
      .catch(function (err) {
        out.className = 'log err';
        out.textContent = err.message;
      })
      .finally(function () { btn.disabled = false; });
  });

  /* ---------- monthly draw list ---------- */

  function uniqueMonths() {
    var set = {};
    rows.forEach(function (r) { set[r.date.slice(0, 7)] = true; });
    return Object.keys(set).sort().reverse();
  }

  function populateMonths() {
    var sel = $('list-month');
    if (!sel) return;
    var months = uniqueMonths();
    var current = sel.value;
    sel.innerHTML = '<option value="all">All months</option>' + months.map(function (m) {
      return '<option value="' + m + '">' + m + ' (' + rows.filter(function (r) { return r.date.indexOf(m) === 0; }).length + ')</option>';
    }).join('');
    if (current && (current === 'all' || months.indexOf(current) !== -1)) sel.value = current;
    else if (months.length) sel.value = months[0];
  }

  if ($('list-month')) {
    $('list-month').addEventListener('change', render);
  }

  /* ---------- page titles ---------- */

  function loadPageFields() {
    var key = $('page-key').value;
    var p = (settings.pages && settings.pages[key]) || {};
    $('page-title').value = p.title || '';
    $('page-h1').value = p.h1 || '';
  }

  if ($('page-key')) {
    $('page-key').addEventListener('change', loadPageFields);
  }

  if ($('page-save')) {
    $('page-save').addEventListener('click', function () {
      var btn = this;
      var key = $('page-key').value;
      var payload = { pages: {} };
      payload.pages[key] = {
        title: $('page-title').value.trim(),
        h1: $('page-h1').value.trim()
      };
      btn.disabled = true;
      post('/api/settings', payload)
        .then(function (res) {
          settings = res.settings;
          $('page-log').className = 'log ok';
          $('page-log').textContent = 'Saved — ' + key + ' title & heading updated.';
        })
        .catch(function (err) {
          $('page-log').className = 'log err';
          $('page-log').textContent = err.message;
        })
        .finally(function () { btn.disabled = false; });
    });
  }

  /* ---------- blog manager ---------- */

  var blogRows = [];
  var editingBlog = null;

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderBlogList() {
    var ul = $('blog-list');
    if (!ul) return;
    if (!blogRows.length) {
      ul.innerHTML = '';
      $('blog-empty').classList.remove('hidden');
      return;
    }
    $('blog-empty').classList.add('hidden');
    ul.innerHTML = blogRows.map(function (p) {
      var live = p.status === 'live';
      return '<li data-slug="' + escHtml(p.slug) + '" class="' + p.status + '">' +
        '<span class="d">' + escHtml(p.title) + '<em>/' + escHtml(p.slug) + '</em></span>' +
        '<span class="badge ' + p.status + '">' + (live ? 'live' : 'draft') + '</span>' +
        '<button class="ico" data-act="blog-toggle" title="' + (live ? 'Move to draft' : 'Publish') + '">' + (live ? '↓' : '✓') + '</button>' +
        '<button class="ico edit" data-act="blog-edit" title="Edit">✎</button>' +
        '<button class="ico del" data-act="blog-del" title="Delete">✕</button>' +
      '</li>';
    }).join('');
  }

  function loadPosts() {
    api('/api/admin/posts')
      .then(function (j) {
        blogRows = (j.posts || []).slice().sort(function (a, b) {
          return String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || ''));
        });
        renderBlogList();
      })
      .catch(function (err) {
        if (/sign in/i.test(err.message)) { location.replace('/admin/login'); return; }
      });
  }

  function resetBlogForm() {
    editingBlog = null;
    var f = $('blog-form');
    f.reset();
    $('blog-original').value = '';
    $('blog-form-wrap').style.display = 'none';
    $('blog-log').textContent = '';
    $('blog-log').className = 'log';
  }

  if ($('blog-new')) {
    $('blog-new').addEventListener('click', function () {
      resetBlogForm();
      $('blog-form-wrap').style.display = '';
      $('blog-title').focus();
    });
  }

  if ($('blog-list')) {
    $('blog-list').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act]');
      if (!btn) return;
      var li = btn.closest('li');
      var slug = li.getAttribute('data-slug');
      var post = blogRows.filter(function (p) { return p.slug === slug; })[0];
      if (!post) return;
      var act = btn.getAttribute('data-act');

      if (act === 'blog-edit') {
        editingBlog = post.slug;
        $('blog-original').value = post.slug;
        $('blog-title').value = post.title;
        $('blog-slug').value = post.slug;
        $('blog-excerpt').value = post.excerpt || '';
        $('blog-body').value = post.body || '';
        $('blog-form-wrap').style.display = '';
        $('blog-form-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }

      if (act === 'blog-toggle') {
        var next = post.status === 'live' ? 'draft' : 'live';
        post('/api/posts', { original: post.slug, slug: post.slug, title: post.title, excerpt: post.excerpt, body: post.body, status: next })
          .then(function (res) {
            var idx = blogRows.indexOf(post);
            if (idx !== -1) blogRows[idx] = res.post;
            renderBlogList();
            $('blog-log').className = 'log ok';
            $('blog-log').textContent = next === 'live' ? 'Published ' + post.slug + '.' : 'Moved ' + post.slug + ' to draft.';
          })
          .catch(function (err) { $('blog-log').className = 'log err'; $('blog-log').textContent = err.message; });
        return;
      }

      if (act === 'blog-del') {
        if (!confirm('Delete the post "' + post.title + '"? This cannot be undone.')) return;
        api('/api/posts/' + encodeURIComponent(post.slug), { method: 'DELETE' })
          .then(function () {
            blogRows = blogRows.filter(function (p) { return p.slug !== post.slug; });
            renderBlogList();
            $('blog-log').className = 'log ok';
            $('blog-log').textContent = 'Deleted ' + post.slug + '.';
          })
          .catch(function (err) { $('blog-log').className = 'log err'; $('blog-log').textContent = err.message; });
      }
    });
  }

  function saveBlog(status, btn) {
    var title = $('blog-title').value.trim();
    if (!title) { $('blog-log').className = 'log err'; $('blog-log').textContent = 'Title is required.'; return; }
    var body = $('blog-body').value.trim();
    if (!body) { $('blog-log').className = 'log err'; $('blog-log').textContent = 'Body is required.'; return; }
    var original = $('blog-original').value.trim() || null;
    var slug = $('blog-slug').value.trim() || null;

    btn.disabled = true;
    $('blog-log').className = 'log';
    $('blog-log').textContent = status === 'live' ? 'Publishing…' : 'Saving draft…';

    post('/api/posts', { original: original, slug: slug, title: title, excerpt: $('blog-excerpt').value.trim(), body: body, status: status })
      .then(function (res) {
        var p = res.post;
        if (original) {
          var idx = blogRows.map(function (x) { return x.slug; }).indexOf(original);
          if (idx !== -1) blogRows[idx] = p; else blogRows.unshift(p);
        } else {
          blogRows.unshift(p);
        }
        blogRows.sort(function (a, b) { return String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')); });
        renderBlogList();
        resetBlogForm();
        $('blog-log').className = 'log ok';
        $('blog-log').textContent = status === 'live' ? 'Live — ' + p.title : 'Draft saved for ' + p.title + '.';
      })
      .catch(function (err) {
        $('blog-log').className = 'log err';
        $('blog-log').textContent = err.message;
      })
      .finally(function () { btn.disabled = false; });
  }

  if ($('blog-form')) {
    $('blog-form').addEventListener('submit', function (e) {
      e.preventDefault();
      saveBlog('live', $('blog-publish'));
    });
  }
  if ($('blog-draft')) {
    $('blog-draft').addEventListener('click', function () { saveBlog('draft', this); });
  }

  /* ---------- start ---------- */

  $('entry-form').elements.date.value = istToday();
})();

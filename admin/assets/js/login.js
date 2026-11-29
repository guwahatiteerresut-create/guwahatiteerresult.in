/* language: JavaScript, file: admin/login.js
   Posts {username, password} to /api/login and stores the session cookie. */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var form = $('login-form');
  var btn = $('signin-btn');
  var log = $('log');

  function say(msg, kind) {
    log.textContent = msg || '';
    log.className = 'log' + (kind ? ' ' + kind : '');
  }

  // already signed in?
  fetch('/api/session', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (s) { if (s.auth) location.replace('/admin/dashboard'); })
    .catch(function () {});

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var username = (form.elements.username.value || '').trim();
    var password = form.elements.password.value || '';

    if (!username || !password) { say('Enter username and password.', 'err'); return; }

    btn.disabled = true;
    say('Signing in…');

    fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username, password: password })
    })
      .then(function (r) {
        return r.json().then(function (body) {
          if (!r.ok) throw new Error(body.error || 'Sign in failed');
          return body;
        });
      })
      .then(function () { location.replace('/admin/dashboard'); })
      .catch(function (err) {
        say(err.message, 'err');
        btn.disabled = false;
      });
  });
})();

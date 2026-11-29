# Guwahati Teer Result

PHP 8.1+ site for `guwahatiteerresult.in`. No Node, no npm, no external database —
draws live in `database/database.json`, the app reads and writes that file.

## Requirements

- PHP 8.1 or newer
- Extensions: `mbstring`, `json`, `session`, `fileinfo`
- A writable `database/` and `config/` directory
- Apache with `mod_rewrite` (shared hosting) or the PHP built-in server for local dev

## Installation

1. Upload the project to your host (or clone the repo) and point the document root at the project folder.
2. Make sure `database/` and `config/` are writable by the web server (`chmod 755` on the directories).
3. Visit the site once. On first boot `ensure_config()` creates `config/config.php` with a
   `password_hash()` of the default password — no manual setup needed.
4. Sign in at `/admin` with the default credentials and change the password immediately.

The `.htaccess` in the web root blocks `app/`, `config/` and `database/` from HTTP access and
routes `/api/*` to `api.php`.

## Run locally

```bash
php -S 127.0.0.1:8080 router.php
```

- site → **http://127.0.0.1:8080**
- admin → **http://127.0.0.1:8080/admin** (also `/login`, `/admin/login`)
- `router.php` mimics the Apache rewrite rules on the dev server, including the 403s on private folders.

## Admin sign-in

Username `admin`, password `guwahati@2026` on first boot — **change immediately** from
**Admin → Security**.

Credentials live in **`config/config.php`** (a PHP file that `return`s an array, so even a
misconfigured server leaks nothing). On first boot the default password is converted to a
`password_hash()` and the plaintext is never stored again. Changing the password re-hashes,
rewrites `config/config.php` and signs every session out.

Five wrong passwords from one address → **10 minute lockout**. Successful login clears the counter.

## What the admin controls

Everything the public sees, without touching code:

| Card | Controls |
|---|---|
| **Enter result** | today's two rounds; Save draft / Confirm & publish |
| **Round times** | first and second round time, 24h — headings, tables and copy follow |
| **Appearance** | header, header-deep, accent, tint, border colours + six presets, live preview |
| **Site content** | site name, brand name, domain, three ticker lines, notice, footer line, phone, email, WhatsApp, Telegram |
| **Security** | change password (`password_hash`) |
| **Tools** | backup now, download database, delete all drafts |
| **All draws** | every row — edit, publish/unpublish, delete, filter, search |
| **Blog posts** | create, edit, publish/unpublish, delete posts |

Draft → publish: nothing is public until **Confirm & publish**. A live row can be edited again
(the change goes public at once), moved back to draft (`↓`), or deleted (`✕`). Drafts never reach
`/api/results` and never reach `data/results.json`.

Ticker lines support `{fr}` and `{sr}` placeholders for the live round times.

## Round times and auto-refresh

Default 4:00 PM / 5:00 PM IST, editable in admin. The public page reloads itself at **16:01**,
**17:01** and **00:00** IST, so a published result appears without anyone refreshing. At midnight
the card resets to `-- / --` for the new date.

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/results` | — | live draws + settings (times, theme, site text) |
| GET | `/api/settings` | — | settings only |
| GET | `/api/session` | — | is the cookie valid |
| GET | `/api/posts` | — | published blog posts |
| GET | `/api/posts/:slug` | — | one published post |
| GET | `/api/admin/results` | yes | every draw + counts |
| GET | `/api/admin/export` | yes | download the full database |
| GET | `/api/admin/posts` | yes | all posts |
| POST | `/api/login` | — | `{username, password}` → session cookie (8h) |
| POST | `/api/logout` | — | clear the cookie |
| POST | `/api/results` | yes | `{date, r1, r2, status}` |
| POST | `/api/results/:date/status` | yes | `{status}` — publish or unpublish |
| POST | `/api/settings` | yes | partial merge of `{fr, sr, theme, site, pages}` |
| POST | `/api/backup` | yes | snapshot into `database/backups/` |
| POST | `/api/admin/purge-drafts` | yes | backup, then delete every draft |
| POST | `/api/admin/password` | yes | `{current, next}` → rotate credentials |
| POST | `/api/posts` | yes | create or update a post |
| DELETE | `/api/posts/:slug` | yes | remove a post |
| DELETE | `/api/results/:date` | yes | remove one draw |

Rounds are validated server-side (`0–99`, padded), dates must be real calendar dates, colours must
be `#rrggbb`, strings are length-capped and reject `<`/`>`. Every mutation is written to a temp file
and renamed, and memory rolls back if the disk write fails.

## Folder structure

```
guwahatiteerresult.in/
├── api.php                  single entry point for /api/*
├── router.php               dev-server router (php -S)
├── .htaccess               Apache rewrite + protection rules
├── README.md
│
├── app/                    backend (denied over HTTP)
│   ├── http.php            request/response helpers
│   ├── config.php          credentials + first-boot bootstrap
│   ├── store.php           JSON store, validation, atomic writes
│   ├── auth.php            sessions + login lockout
│   └── routes.php          every endpoint
│
├── config/                 hidden, never served — HTTP 403
│   ├── .htaccess
│   └── config.php          admin username + password_hash (auto-created)
│
├── database/               hidden, never served — HTTP 403
│   ├── .htaccess
│   ├── database.json       canonical store (every row, drafts included)
│   ├── attempts.json       persisted login attempts / lockout
│   └── backups/            timestamped snapshots
│
├── data/
│   └── results.json        live-only public snapshot (static-host fallback)
│
├── index.html              today's card, charts, previous result table, FAQ
├── history.html            full archive + date search
├── record.html             complete record
├── target-numbers.html
├── about.html
├── contact.html
├── blog.html
├── blog-post.html
├── 404.html
├── robots.txt
├── sitemap.xml
│
├── admin/
│   ├── index.html           redirects to /admin/dashboard
│   ├── pages/
│   │   ├── login.html
│   │   └── dashboard.html
│   └── assets/
│       ├── css/admin.css
│       └── js/
│           ├── login.js
│           └── dashboard.js
│
└── assets/
    ├── css/style.css        public site
    ├── js/config.js         fallback timings, targets, FAQ
    ├── js/app.js            rendering, IST clock, theme, charts, archive
    └── img/logo.svg
```

## Security

- `app/`, `config/`, `database/` return **403** over HTTP (`.htaccess` + per-folder `.htaccess`).
- `config/config.php` is a PHP script that `return`s an array, so even a misconfigured server leaks nothing.
- Static serving is an extension allowlist via Apache; `realpath` containment prevents traversal.
- CSP (`script-src 'self'`, no inline script), `nosniff`, `SAMEORIGIN`, referrer policy, permissions policy.
- Session cookie `HttpOnly; SameSite=Lax`, regenerated on login, 8h TTL.
- Every write needs a session **and** a same-origin request (Origin + `Sec-Fetch-Site`).
- Login: constant-time compares, `password_hash`/`password_verify`, 5 failures → 10 minute lockout,
  IPv6 bucketed by `/64`, persisted to `database/attempts.json` so worker recycling cannot reset it.
- Body size capped (16 KB, 4 KB on login, 80 KB on posts), 413 instead of a reset socket.
- A corrupt `database.json` is quarantined and the newest backup / `data/results.json` snapshot is restored —
  it is never overwritten with an empty file.
- Errors return generic text; details go to the server log only.
- Write throttle: 120 writes per 60s per IP.

## Backup and restore

- **Backup now** (Admin → Tools) writes a timestamped snapshot to `database/backups/`.
- **Download database** exports the full store (drafts included) as `guwahatiteer-database-YYYY-MM-DD.json`.
- **Delete all drafts** backs up first, then removes every draft.
- Restore: replace `database/database.json` with a backup (or a downloaded export), then reload.
- Backups are plain JSON — copy `database/backups/` before bulk edits.
- `data/results.json` is the live-only public snapshot and is what static hosts serve.

## Deploy

### GitHub

Repo: `guwahatiteerresut-create/guwahatiteerresult.in` (branch `main`, public).
`config/` and `database/` are gitignored — secrets and live data never leave your machine.
`data/results.json` (the live-only snapshot) **is** committed, so a fresh clone boots with the
full history: `store_read()` promotes it into `database/database.json` on first start.

### PHP host (cPanel / Hostinger / any shared host)

1. Upload the project (or `git clone`).
2. Point the document root at the project folder.
3. Make `database/` and `config/` writable (`chmod 755`).
4. Visit once to auto-create `config/config.php`.
5. Sign in and change the default password.

### Cloudflare Pages (static fallback, free)

Deploy the repo to Cloudflare Pages with no build command and `/` as the output directory.
The public site works through `data/results.json`. Drafts, settings, colours, blog posts and the
admin panel need the PHP backend, so use a PHP host for those.

### Before going live

- Change the admin password from **Admin → Security** (default is `guwahati@2026`).
- Cloudflare SSL/TLS → **Full (strict)**.
- Add a Cache Rule to bypass cache on `/api/*` and `/admin/*`.

## Notes

- Sessions are in memory on the server side via PHP's session store: restarting PHP-FPM signs everyone out.
- All clock maths is IST-anchored; the countdown reads the same in any timezone.
- Admin pages send `noindex, nofollow`.
- Backups are plain JSON in `database/backups/` — copy that folder before bulk edits.
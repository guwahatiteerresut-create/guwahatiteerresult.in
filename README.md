# Guwahati Teer Result

Node.js site for `guwahatiteerresult.in`. No Firebase, no npm packages, no external database —
draws live in `database/database.json`, the server reads and writes that file.

## Run

```bash
npm start
```

- site → **http://localhost:3000**
- admin → **http://localhost:3000/admin** (also `/login`, `/admin/login`)
- `npm run dev` restarts on file changes
- `npm test` runs the security probe suite against the running server

Port/host live in `config/config.json`. `PORT` and `HOST` env vars override them.

## Admin sign-in

Username `admin`, password `guwahati@2026` on first boot.

Credentials live in **`config/config.json`**, which is outside the served tree and blocked over HTTP.
On first boot the plaintext password is converted to a scrypt hash and the plaintext field is removed
from the file. After that, change the password from **Admin → Security** — it re-hashes, rewrites
`config/config.json` and signs every session out.

Five wrong passwords from one address → **10 minute lockout**. Successful login clears the counter.

## What the admin controls

Everything the public sees, without touching code:

| Card | Controls |
|---|---|
| **Enter result** | today's two rounds; Save draft / Confirm & publish |
| **Round times** | first and second round time, 24h — headings, tables and copy follow |
| **Appearance** | header, header-deep, accent, tint, border colours + six presets, live preview |
| **Site content** | site name, brand name, domain, three ticker lines, notice, footer line, phone, email, WhatsApp, Telegram |
| **Security** | change password (scrypt) |
| **Tools** | backup now, download database, delete all drafts |
| **All draws** | every row — edit, publish/unpublish, delete, filter, search |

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
| GET | `/api/admin/results` | yes | every draw + counts |
| GET | `/api/admin/export` | yes | download the full database |
| POST | `/api/login` | — | `{username, password}` → session cookie (12h) |
| POST | `/api/logout` | — | clear the cookie |
| POST | `/api/results` | yes | `{date, r1, r2, status}` |
| POST | `/api/results/:date/status` | yes | `{status}` — publish or unpublish |
| POST | `/api/settings` | yes | partial merge of `{fr, sr, theme, site}` |
| POST | `/api/backup` | yes | snapshot into `database/backups/` |
| POST | `/api/admin/purge-drafts` | yes | backup, then delete every draft |
| POST | `/api/admin/password` | yes | `{current, next}` → rotate credentials |
| DELETE | `/api/results/:date` | yes | remove one draw |

Rounds are validated server-side (`0–99`, padded), dates must be real calendar dates, colours must
be `#rrggbb`, strings are length-capped and reject `<`/`>`. Every mutation is written to a temp file
and renamed, and memory rolls back if the disk write fails.

## Folder structure

```
guwahatiteerresult.in/
├── server.js                  static files + JSON API + sessions + draft/publish
├── package.json
├── README.md
│
├── config/                    hidden, 0600, never served — HTTP 403
│   └── config.json            host, port, admin username, scrypt password hash
│
├── database/                  hidden, never served — HTTP 403
│   ├── database.json          canonical store (every row, drafts included)
│   └── backups/               timestamped snapshots, newest 20 kept
│
├── data/
│   └── results.json           live-only public snapshot (static-host fallback)
│
├── index.html                 today's card, charts, previous result table, FAQ
├── history.html               full archive + date search
├── record.html                complete record
├── target-numbers.html
├── about.html
├── contact.html
├── 404.html
├── robots.txt
├── sitemap.xml
│
├── admin/
│   ├── index.html             redirects to /admin/dashboard
│   ├── pages/
│   │   ├── login.html
│   │   └── dashboard.html
│   └── assets/
│       ├── css/admin.css
│       └── js/
│           ├── login.js
│           └── dashboard.js
│
├── assets/
│   ├── css/style.css          public site
│   ├── js/config.js           fallback timings, targets, FAQ
│   ├── js/app.js              rendering, IST clock, theme, charts, archive
│   └── img/logo.svg
│
└── scripts/
    ├── seed-history.js        2020 → today, Sundays and maintenance gaps
    ├── seed-2026.js           single-year variant
    ├── update-result.js       terminal write
    └── selftest.js            security + data probe suite
```

## Security

- `config/`, `database/`, `scripts/`, `node_modules/`, dotfiles and root source files return **403**.
- Static serving is an extension allowlist (`.html .css .js .json .svg .png .jpg .jpeg .webp .ico .txt .xml .woff2`),
  with `realpath` containment so a symlink cannot escape the project.
- NTFS alternate data streams (`config.json::$DATA`), trailing dots/spaces, drive letters, NUL bytes,
  backslashes, encoded and double-encoded traversal are all rejected.
- CSP (`script-src 'self'`, no inline script), `nosniff`, `SAMEORIGIN`, referrer policy, permissions policy.
- Session cookie `HttpOnly; SameSite=Lax`, 32 random bytes, 12h TTL, capped session store, expiry sweep.
- Every write needs a session **and** a same-origin request (Origin + `Sec-Fetch-Site`).
- Login: constant-time compares, scrypt hash, 10 attempts/min per IP, 5 failures → 10 minute lockout,
  IPv6 bucketed by `/64`.
- Body size capped (16 KB, 4 KB on login), 413 instead of a reset socket.
- A corrupt `database.json` is quarantined and the newest backup is restored — it is never overwritten
  with an empty file.
- Errors return generic text; absolute paths and codes go to the server log only.

`npm test` checks all of the above plus the draft lifecycle end to end (61 probes).

## Seed / terminal edits

```bash
npm run seed                                   # regenerate 2020 → yesterday
npm run seed:year                              # 2026 only
npm run seed:history                           # same as seed, keep outside rows
node scripts/update-result.js --round 1 --number 42
node scripts/update-result.js --round 2 --number 7 --date 2026-11-24
```

The generator is deterministic (own xorshift seed, no external source), skips Sundays, scatters
maintenance windows and occasional single gaps, and lets results repeat — so the series cannot be
extrapolated into a prediction.

## Deploy on GitHub + Cloudflare

### Step 1 — Push to GitHub

```bash
cd F:\guwahatiteerresult.in
git init
git add .
git commit -m "guwahatiteerresult.in v4"
git branch -M main
git remote add origin https://github.com/<your-username>/guwahatiteerresult.in.git
git push -u origin main
```

`config/` and `database/` are gitignored — secrets and live data never leave your machine.
`data/results.json` (the live-only snapshot, 2033 rows) **is** committed, so a fresh clone boots
with the full history: `ensureDatabase()` migrates it into `database/database.json` on first start.

### Step 2 — Option A: Cloudflare Pages (static front-end, free)

1. dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git**.
2. Pick the GitHub repo.
3. Build settings:
   - Framework preset: **None**
   - Build command: *(leave empty)*
   - Build output directory: `/`
4. Save and deploy. Every push to `main` auto-deploys.

The public site works through `data/results.json`. Drafts, settings, colours, blog posts and the
admin panel need the Node backend, so use Option B for those.

### Step 2 — Option B: Cloudflare Tunnel (full stack, free, recommended)

Run the Node server anywhere (your PC, a VPS, a Raspberry Pi) and expose it through Cloudflare
with a free tunnel — you get HTTPS, DDoS protection and the orange-cloud without opening ports.

```bash
# on the machine that runs the server
npm install -g cloudflared
cloudflared tunnel login
cloudflared tunnel create guwahatiteer
cloudflared tunnel route dns guwahatiteer guwahatiteerresult.in
cloudflared tunnel run guwahatiteer
```

Create `~/.cloudflared/config.yml`:

```yaml
tunnel: <tunnel-id>
credentials-file: /root/.cloudflared/<tunnel-id>.json
ingress:
  - hostname: guwahatiteerresult.in
    service: http://localhost:3000
  - service: http_status:404
```

Run `cloudflared service install` to keep it alive across reboots. In Cloudflare DNS the
`guwahatiteerresult.in` record becomes a **CNAME to `<tunnel-id>.cfargotunnel.com`**,
proxied (orange cloud).

### Step 2 — Option C: VPS / Docker

```bash
docker build -t guwahatiteerresult .
docker run -d --name teer -p 3000:3000 \
  -e HOST=0.0.0.0 -e PORT=3000 \
  -v teer-data:/app/database -v teer-config:/app/config \
  guwahatiteerresult
```

Then point the domain's A record at the server IP (proxied in Cloudflare for HTTPS/WAF).

### Before going live

- Change the admin password from **Admin → Security** (default is `guwahati@2026`).
- Set `HOST=0.0.0.0` so the server listens on all interfaces (Docker/PaaS do this via env).
- Cloudflare SSL/TLS → **Full (strict)**.
- Add a Cache Rule to bypass cache on `/api/*` and `/admin/*`.

### "MCP connect"

MCP is for AI tooling, not for hosting. The deploy connection is GitHub → Cloudflare (Git
integration or Tunnel). If you want an AI agent to read or update the site, point it at the
running URL or at the GitHub repo — no MCP server is needed for deployment.

## Notes

- Sessions are in memory: restarting the server signs everyone out.
- All clock maths is IST-anchored; the countdown reads the same in any timezone.
- Admin pages send `noindex, nofollow`.
- Backups are plain JSON in `database/backups/` — copy that folder before bulk edits.

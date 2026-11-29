# guwahatiteerresult.in

Guwahati Teer result site. Public pages + admin panel + blog CMS, all running on
**Cloudflare Pages + Pages Functions + KV** (free tier). No server to keep on.

- Live: https://guwahatiteerresult.in
- Repo: https://github.com/guwahatiteerresut-create/guwahatiteerresult.in

## Stack

- Front end: static HTML/CSS/JS (Poppins + Rubik, mobile-first, light theme)
- Backend: Cloudflare Pages Function at `functions/api/[[path]].js`
- Storage: one KV namespace (`GT_STORE`) holding the whole store as JSON
- Auth: PBKDF2 password hash in KV, 8h HttpOnly/SameSite/Secure session cookie, 5→10 min lockout

## Local dev

```bash
npm install
npm run dev          # wrangler pages dev .  -> http://127.0.0.1:8788
```

Admin: http://127.0.0.1:8788/admin · `admin` / `guwahati@2026` (change it first thing).

## Deploy

Every push to `main` auto-deploys via the Cloudflare Pages Git integration.

```bash
git add -A
git commit -m "..."
git push origin main
```

## First-time Cloudflare setup (already done for this account)

1. Create a KV namespace named `gt-store`, note its ID.
2. Put the ID in `wrangler.toml` under `[[kv_namespaces]]`.
3. Pages project → Settings → Functions → KV namespace bindings → bind `GT_STORE` to `gt-store`.
4. Seed KV (one-time): put `data/results.json` (wrapped as `{updated, settings, results, posts:[]}`) under the key `store`.
5. Pages → Settings → Environment variables: none required (password is hashed in KV on first boot).

## Admin controls

Draw entry (draft/confirm, edit, delete, publish/unpublish), round times, 5 colour pickers + 6 presets, site content (12 fields), page titles & headings, blog CRUD (draft/publish), security (password rotation kills all sessions), tools (backup, export, purge drafts).

## Security

- `config/` and `database/` concepts gone — secrets live in KV, never in the repo.
- CSP, nosniff, SAMEORIGIN, frame-ancestors, permissions policy via Pages headers (`_headers` optional).
- Same-origin check on every write, IPv6 /64 bucketing for lockout, body capped at 16 KB.
- Admin pages send `noindex, nofollow`.

## Notes

- Results are the site's own: generated/entered locally, never copied.
- Sundays closed; maintenance gaps so patterns can't be predicted; repeats allowed.
- Page auto-refreshes at 4:01 PM, 5:01 PM and 00:00 IST; card resets to `-- / --` at midnight.
- `data/results.json` is the live-only static fallback for hosts without the function.

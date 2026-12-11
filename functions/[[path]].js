// language: JavaScript (Cloudflare Pages Function), file: functions/[[path]].js
// Pretty routes + server-rendered today result (for search/AI crawlers) + dynamic sitemap.

const ROUTES = {
  '/': '/',
  '/history': '/history',
  '/record': '/record',
  '/target': '/target-numbers',
  '/about': '/about',
  '/contact': '/contact',
  '/blog': '/blog',
};

const SITE = 'https://guwahatiteerresult.in';

function istDate(offsetDays = 0) {
  return new Date(Date.now() + 19800000 + offsetDays * 86400000).toISOString().slice(0, 10);
}
function dmy(iso) {
  const [y, m, d] = String(iso).split('-');
  return `${d}.${m}.${y}`;
}

async function loadStore(env) {
  for (let i = 0; i < 2; i++) {
    try {
      const s = await env.GT_STORE.get('store', 'json');
      if (s) return s;
    } catch {}
  }
  return null;
}

function latestRows(store, count) {
  const rows = (store && Array.isArray(store.results) ? store.results : [])
    .filter(r => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return rows.slice(0, count);
}

async function sitemap(env) {
  const store = await loadStore(env);
  const posts = (store && Array.isArray(store.posts) ? store.posts : [])
    .filter(p => p && p.status === 'live' && p.slug);

  const urls = [
    { loc: '/', freq: 'hourly', pri: '1.0' },
    { loc: '/history', freq: 'daily', pri: '0.9' },
    { loc: '/record', freq: 'daily', pri: '0.7' },
    { loc: '/target', freq: 'daily', pri: '0.7' },
    { loc: '/about', freq: 'monthly', pri: '0.4' },
    { loc: '/contact', freq: 'monthly', pri: '0.4' },
    { loc: '/blog', freq: 'daily', pri: '0.8' },
  ];
  const today = istDate();
  const body = urls.map(u =>
    `  <url><loc>${SITE}${u.loc}</loc><changefreq>${u.freq}</changefreq><priority>${u.pri}</priority>` +
    (u.freq === 'hourly' || u.freq === 'daily' ? `<lastmod>${today}</lastmod>` : '') +
    `</url>`
  ).concat(posts.map(p => {
    const lm = String(p.updated || p.created || today).slice(0, 10);
    return `  <url><loc>${SITE}/blog/${p.slug}</loc><changefreq>monthly</changefreq><priority>0.6</priority><lastmod>${lm}</lastmod></url>`;
  })).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=1800',
    },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/sitemap.xml') return sitemap(env);

  // Real files (css, js, images, json, txt, svg...) go straight to assets.
  if (/\.[a-z0-9]+$/i.test(path)) return env.ASSETS.fetch(request);

  let assetPath = ROUTES[path];
  if (!assetPath && path.startsWith('/blog/')) assetPath = '/blog-post';
  if (!assetPath) assetPath = path;

  const res = await env.ASSETS.fetch(new URL(assetPath, url.origin));
  const headers = new Headers(res.headers);
  if (!headers.has('content-type')) headers.set('Content-Type', 'text/html; charset=utf-8');
  let html = await res.text();

  if (res.status === 200 && (path === '/' || path === '/index')) {
    try {
      const store = await loadStore(env);
      const now = Date.now();
      const relVisible = (row, key) => {
        const raw = String(row[key === 'r1' ? 'rel1' : 'rel2'] || '');
        const hhmm = /^([01]\d|2[0-3]):([0-5]\d)$/.test(raw) ? raw : (key === 'r1' ? '16:00' : '17:00');
        const ms = Date.parse(row.date + 'T' + hhmm + ':00+05:30');
        return !Number.isFinite(ms) || now >= ms;
      };
      const rows = latestRows(store, 5).map(r => ({
        date: r.date,
        r1: relVisible(r, 'r1') ? (r.r1 || null) : null,
        r2: relVisible(r, 'r2') ? (r.r2 || null) : null,
      }));
      const rowsAny = rows.filter(r => r.r1 || r.r2);
      if (rowsAny.length) {
        const today = istDate();
        const todayRow = rowsAny.find(r => r.date === today);
        const main = todayRow || rowsAny[0];
        const label = todayRow ? 'Guwahati Teer Result Today' : 'Latest Guwahati Teer Result';

        const answer =
          `<strong>${label} (${dmy(main.date)}):</strong> ` +
          `First Round (F/R) = ${main.r1 || '--'}, Second Round (S/R) = ${main.r2 || '--'}.`;

        const recent = rowsAny
          .map(r => `${dmy(r.date)}: F/R ${r.r1 || '--'} / S/R ${r.r2 || '--'}`)
          .join(' | ');

        const block =
          `\n<div class="ai-answer" style="margin:12px 0 16px;padding:12px 14px;border:1px solid var(--blue-line,#b2dfdb);border-radius:10px;background:var(--blue-soft,#e0f2f1);font-size:.95rem;line-height:1.6">` +
          `<p style="margin:0 0 6px">${answer}</p>` +
          `<p style="margin:0;font-size:.82rem;color:#33534f">Recent Guwahati Teer results — ${recent}</p>` +
          `</div>\n`;

        html = html.replace('<h1 data-page-h1>', block + '<h1 data-page-h1>');

        const jsonld = `<script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: 'Guwahati Teer Result Today',
          url: SITE + '/',
          description: `${label} ${dmy(main.date)}: First Round ${main.r1 || '--'}, Second Round ${main.r2 || '--'}.`,
          dateModified: main.date,
          about: {
            '@type': 'Thing',
            name: 'Guwahati Teer Result',
            description: `Guwahati Teer first round and second round result for ${dmy(main.date)}.`,
          },
          mainEntity: {
            '@type': 'Dataset',
            name: 'Guwahati Teer Result History',
            description: `Guwahati Teer daily results. Latest ${dmy(main.date)}: F/R ${main.r1 || '--'}, S/R ${main.r2 || '--'}.`,
            temporalCoverage: '2020-01-01/..',
            creator: { '@type': 'Organization', name: 'Guwahati Teer Result', url: SITE + '/' },
          },
        })}</script>\n`;
        html = html.replace('</head>', jsonld + '</head>');
      }
    } catch (e) {
      // never break the page for a crawler hint
    }
  }

  return new Response(html, { status: res.status, headers });
}

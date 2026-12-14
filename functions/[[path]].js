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

// ---------- blog rendering (server side, so crawlers see the words) ----------

const escHtml = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// inline markdown on already-escaped text: **bold** *italic* `code` [label](/url)
function mdInline(escaped) {
  return escaped.replace(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g, tok => {
    if (tok.startsWith('**') && tok.endsWith('**')) return '<strong>' + tok.slice(2, -2) + '</strong>';
    if (tok.charAt(0) === '*' && tok.charAt(tok.length - 1) === '*') return '<em>' + tok.slice(1, -1) + '</em>';
    if (tok.charAt(0) === '`') return '<code>' + tok.slice(1, -1) + '</code>';
    const m = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (!m) return tok;
    const href = m[2];
    if (/^\//.test(href) || /^https?:\/\//i.test(href)) {
      const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return '<a href="' + href + '"' + ext + '>' + m[1] + '</a>';
    }
    return m[1];
  });
}

function mdToHtml(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const cellOf = row => row.slice(1, -1).split('|').map(c => c.trim());
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const lvl = h[1].length === 1 ? 2 : h[1].length === 2 ? 3 : 4;
      out.push(`<h${lvl}>` + mdInline(escHtml(h[2].trim())) + `</h${lvl}>`);
      i++; continue;
    }
    if (line.charAt(0) === '>') {
      const q = [];
      while (i < lines.length && lines[i].trim().charAt(0) === '>') {
        q.push(lines[i].trim().replace(/^>\s?/, '')); i++;
      }
      out.push('<blockquote>' + mdInline(escHtml(q.join(' '))) + '</blockquote>');
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push('<li>' + mdInline(escHtml(lines[i].trim().replace(/^[-*]\s+/, ''))) + '</li>'); i++;
      }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }
    if (line.charAt(0) === '|') {
      const rows = [];
      while (i < lines.length && lines[i].trim().charAt(0) === '|') { rows.push(lines[i].trim()); i++; }
      const hasHead = rows.length > 1 && /^\|[\s:\-|]+\|$/.test(rows[1]);
      const start = hasHead ? 2 : 0;
      let t = '<div class="table-wrap"><table class="post-table">';
      if (hasHead) t += '<thead><tr>' + cellOf(rows[0]).map(c => '<th>' + mdInline(escHtml(c)) + '</th>').join('') + '</tr></thead>';
      t += '<tbody>';
      for (let r = start; r < rows.length; r++) {
        t += '<tr>' + cellOf(rows[r]).map(c => '<td>' + mdInline(escHtml(c)) + '</td>').join('') + '</tr>';
      }
      out.push(t + '</tbody></table></div>');
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() !== ''
      && !/^(#{1,3})\s+/.test(lines[i].trim())
      && !/^[-*]\s+/.test(lines[i].trim())
      && lines[i].trim().charAt(0) !== '>' && lines[i].trim().charAt(0) !== '|') {
      para.push(lines[i].trim()); i++;
    }
    if (para.length) out.push('<p>' + mdInline(escHtml(para.join(' '))) + '</p>');
  }
  return out.join('\n');
}

function dotted(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

function setHead(html, title, description, url) {
  const t = escHtml(title);
  const d = escHtml(description);
  html = html.replace(/<title>[^<]*<\/title>/, '<title>' + t + '</title>');
  html = html.replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + d + '">');
  html = html.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + escHtml(url) + '">');
  html = html.replace(/<meta property="og:title" content="[^"]*">/, '<meta property="og:title" content="' + t + '">');
  html = html.replace(/<meta property="og:description" content="[^"]*">/, '<meta property="og:description" content="' + d + '">');
  html = html.replace(/<meta property="og:url" content="[^"]*">/, '<meta property="og:url" content="' + escHtml(url) + '">');
  html = html.replace(/<meta name="twitter:title" content="[^"]*">/, '<meta name="twitter:title" content="' + t + '">');
  html = html.replace(/<meta name="twitter:description" content="[^"]*">/, '<meta name="twitter:description" content="' + d + '">');
  return html;
}

function blogCard(p) {
  return '<article class="blog-card">'
    + '<h2><a href="/blog/' + encodeURIComponent(p.slug) + '">' + escHtml(p.title) + '</a></h2>'
    + '<p class="post-meta small muted">' + dotted(p.updated || p.created) + '</p>'
    + (p.excerpt ? '<p>' + escHtml(p.excerpt) + '</p>' : '')
    + '<a class="read-more" href="/blog/' + encodeURIComponent(p.slug) + '">Read more →</a>'
    + '</article>';
}

function blogListHtml(store, html) {
  const posts = (store && Array.isArray(store.posts) ? store.posts : [])
    .filter(p => p && p.status === 'live' && p.slug)
    .sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')));
  const body = posts.length ? posts.map(blogCard).join('\n') : '<p class="muted small">No posts yet.</p>';
  html = html.replace(/<div id="blog-list" class="blog-list">[\s\S]*?<\/div>/, '<div id="blog-list" class="blog-list">\n' + body + '\n  </div>');
  const listLd = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: 'Dispur Teer Blog', url: SITE + '/blog',
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: posts.slice(0, 30).map((p, i) => ({
        '@type': 'ListItem', position: i + 1, name: p.title, url: SITE + '/blog/' + p.slug,
      })),
    },
  })}<\/script>\n`;
  return html.replace('</head>', listLd + '</head>');
}

function blogPostHtml(store, html, slug) {
  const posts = (store && Array.isArray(store.posts) ? store.posts : [])
    .filter(p => p && p.status === 'live' && p.slug);
  const post = posts.find(p => p.slug === slug);
  if (!post) {
    html = setHead(html, 'Post not found | Dispur Teer Result', 'This post does not exist.', SITE + '/blog/' + slug);
    return html.replace('<meta name="robots" content="noindex, nofollow">', '') // keep whatever exists
      .replace('</head>', '<meta name="robots" content="noindex">\n</head>');
  }
  const url = SITE + '/blog/' + slug;
  const plain = String(post.excerpt || post.body || '').replace(/[#*`>|\[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
  const description = (post.excerpt || plain).slice(0, 158);
  html = setHead(html, post.title + ' | Dispur Teer Result', description, url);

  const related = posts
    .filter(p => p.slug !== slug)
    .sort((a, b) => String(b.updated || b.created || '').localeCompare(String(a.updated || a.created || '')))
    .slice(0, 3);
  const relatedHtml = related.length
    ? '\n<div class="related-posts"><h3>More on Dispur Teer</h3><ul>'
      + related.map(p => '<li><a href="/blog/' + encodeURIComponent(p.slug) + '">' + escHtml(p.title) + '</a></li>').join('')
      + '</ul></div>'
    : '';

  html = html.replace('<h1 data-page-h1 id="post-title">Loading…</h1>', '<h1 data-page-h1 id="post-title">' + escHtml(post.title) + '</h1>');
  html = html.replace('<p class="post-meta small muted" id="post-meta"></p>', '<p class="post-meta small muted" id="post-meta">' + dotted(post.updated || post.created) + '</p>');
  html = html.replace('<div id="post-body" class="post-body"></div>', '<div id="post-body" class="post-body">\n' + mdToHtml(post.body) + relatedHtml + '\n</div>');

  const ld = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Article',
    headline: post.title, description,
    datePublished: String(post.created || post.updated || '').slice(0, 10) || undefined,
    dateModified: String(post.updated || post.created || '').slice(0, 10) || undefined,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    image: SITE + '/assets/img/og-cover.png',
    author: { '@type': 'Organization', name: 'Dispur Teer Result desk', url: SITE + '/' },
    publisher: { '@type': 'Organization', name: 'Dispur Teer Result', url: SITE + '/', logo: { '@type': 'ImageObject', url: SITE + '/assets/img/logo-512.png' } },
    about: { '@type': 'Thing', name: 'Dispur Teer Result' },
    isPartOf: { '@type': 'Blog', name: 'Dispur Teer Blog', url: SITE + '/blog' },
  })}<\/script>\n`;
  const crumbs = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: SITE + '/blog' },
      { '@type': 'ListItem', position: 3, name: post.title, item: url },
    ],
  })}<\/script>\n`;
  return html.replace('</head>', ld + crumbs + '</head>');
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

  if (res.status === 200 && (path === '/blog' || path.startsWith('/blog/'))) {
    try {
      const store = await loadStore(env);
      if (path === '/blog') {
        html = blogListHtml(store, html);
      } else {
        html = blogPostHtml(store, html, decodeURIComponent(path.slice('/blog/'.length)));
      }
    } catch (e) {
      // a crawler hint must never break the page
    }
  }

  if (res.status === 200 && (path === '/' || path === '/index')) {
    try {
      const store = await loadStore(env);
      const now = Date.now();
      const settings = (store && store.settings) || {};
      const frRaw = String(settings.fr || '16:00');
      const frM = frRaw.match(/^(\d{1,2}):(\d{2})$/);
      const frMin = frM ? (+frM[1]) * 60 + (+frM[2]) : 16 * 60;
      const cutMin = (frMin - 60 + 1440) % 1440;
      const ist = new Date(now + 19800000).toISOString().slice(0, 19);
      const today = ist.slice(0, 10);
      const nowMin = Number(ist.slice(11, 13)) * 60 + Number(ist.slice(14, 16));
      const dow = new Date(today + 'T00:00:00Z').getUTCDay();
      const rolled = dow !== 0 && nowMin >= cutMin;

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
        // same rule as the board: the newest published draw stays up until one hour
        // before the next first round, then today's date takes over with XX
        const todayRow = rowsAny.find(r => r.date === today);
        const before = rowsAny.find(r => r.date < today);
        const lastRow = before || rowsAny.find(r => r.date <= today) || rowsAny[0];
        const main = rolled ? (todayRow || { date: today, r1: null, r2: null }) : lastRow;
        const isToday = main.date === today;

        const answer =
          `<strong>${isToday ? 'Dispur Teer Result Today' : 'Latest Dispur Teer Result'} (${dmy(main.date)}):</strong> ` +
          `First Round (F/R) = ${main.r1 || 'XX'}, Second Round (S/R) = ${main.r2 || 'XX'}.`;

        const recent = rowsAny
          .map(r => `${dmy(r.date)}: F/R ${r.r1 || 'XX'} / S/R ${r.r2 || 'XX'}`)
          .join(' | ');

        const block =
          `\n<div class="ai-answer" style="margin:12px 0 16px;padding:12px 14px;border:1px solid var(--blue-line,#b2dfdb);border-radius:10px;background:var(--blue-soft,#e0f2f1);font-size:.95rem;line-height:1.6">` +
          `<p style="margin:0 0 6px">${answer}</p>` +
          `<p style="margin:0;font-size:.82rem;color:#33534f">Recent Dispur Teer results — ${recent}</p>` +
          `</div>\n`;

        html = html.replace('<h1 data-page-h1>', block + '<h1 data-page-h1>');

        const jsonld = `<script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: 'Dispur Teer Result Today',
          url: SITE + '/',
          description: `Dispur Teer result (${dmy(main.date)}): First Round ${main.r1 || 'XX'}, Second Round ${main.r2 || 'XX'}.`,
          dateModified: main.date,
          about: {
            '@type': 'Thing',
            name: 'Dispur Teer Result',
            description: `Dispur Teer first round and second round result for ${dmy(main.date)}.`,
          },
          mainEntity: {
            '@type': 'Dataset',
            name: 'Dispur Teer Result History',
            description: `Dispur Teer daily results. ${dmy(main.date)}: F/R ${main.r1 || 'XX'}, S/R ${main.r2 || 'XX'}.`,
            temporalCoverage: '2020-01-01/..',
            creator: { '@type': 'Organization', name: 'Dispur Teer Result', url: SITE + '/' },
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

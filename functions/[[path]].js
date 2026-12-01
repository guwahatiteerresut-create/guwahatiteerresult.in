// language: JavaScript (Cloudflare Pages Function), file: functions/[[path]].js

const ROUTES = {
  '/': '/index.html',
  '/history': '/history.html',
  '/record': '/record.html',
  '/target': '/target-numbers.html',
  '/about': '/about.html',
  '/contact': '/contact.html',
  '/blog': '/blog.html',
};

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';

  if (/\.[a-z0-9]+$/i.test(path)) {
    return env.ASSETS.fetch(request);
  }

  let assetPath = ROUTES[path];
  if (!assetPath && path.startsWith('/blog/')) assetPath = '/blog-post.html';
  if (!assetPath) assetPath = path + '.html';

  const assetUrl = new URL(assetPath, url.origin);
  const res = await env.ASSETS.fetch(assetUrl, { redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('Location');
    if (loc) {
      const r2 = await env.ASSETS.fetch(new URL(loc, url.origin), { redirect: 'manual' });
      const body = await r2.arrayBuffer();
      return new Response(body, { status: r2.status, headers: r2.headers });
    }
  }
  let html = await res.text();
  const headers = new Headers(res.headers);
  if (assetPath.endsWith('.html') && !headers.has('content-type')) headers.set('Content-Type', 'text/html; charset=utf-8');

  // Inject latest results into home page for AI crawlers and SEO
  if (path === '/' || path === '/index.html' || path === '/index') {
    try {
      const store = await env.GT_STORE.get('store', 'json');
      if (store && store.results && store.results.length > 0) {
        const latest = store.results[0]; // sorted desc
        const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
        const todayResult = store.results.find(r => r.date === today && r.status === 'live');
        const resultText = todayResult
          ? `Today's Guwahati Teer Result (${todayResult.date}): First Round (F/R) = ${todayResult.r1 || '--'}, Second Round (S/R) = ${todayResult.r2 || '--'}.`
          : `Latest Guwahati Teer Result: ${latest.date} — First Round (F/R) = ${latest.r1 || '--'}, Second Round (S/R) = ${latest.r2 || '--'}.`;
        // inject JSON-LD with latest result (readable by crawlers)
        const jsonld = `<script type="application/ld+json">${JSON.stringify({
          "@context": "https://schema.org",
          "@type": "WebPage",
          "name": "Guwahati Teer Result Today",
          "description": resultText,
          "url": "https://guwahatiteerresult.in/",
          "dateModified": today,
          "about": { "@type": "Thing", "name": "Guwahati Teer Result", "description": resultText }
        })}</script>\n`;
        html = html.replace('</head>', jsonld + '</head>');
        // inject visible text result for AI crawlers (not hidden, no cloaking)
        const visibleText = `\n<p class="crawler-result" style="font-size:.85rem;color:var(--muted);margin:8px 0;">${resultText}</p>\n`;
        html = html.replace('<h1 data-page-h1>', visibleText + '<h1 data-page-h1>');
      }
    } catch (e) {}
  }

  return new Response(html, { status: res.status, headers });
}

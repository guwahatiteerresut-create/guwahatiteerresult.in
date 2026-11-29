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
  const body = await res.arrayBuffer();
  const headers = new Headers(res.headers);
  if (assetPath.endsWith('.html') && !headers.has('content-type')) headers.set('Content-Type', 'text/html; charset=utf-8');
  return new Response(body, { status: res.status, headers });
}

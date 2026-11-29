// language: JavaScript (Cloudflare Pages Function), file: functions/admin/[[path]].js

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  // pass through real static files (css, js, images, fonts)
  if (/\.[a-z0-9]+$/i.test(path)) {
    return env.ASSETS.fetch(request);
  }

  let assetPath = path;
  if (path === '/admin' || path === '/admin/') assetPath = '/admin/index.html';
  else if (path === '/admin/login' || path === '/admin/login/') assetPath = '/admin/pages/login.html';
  else if (path === '/admin/dashboard' || path === '/admin/dashboard/') assetPath = '/admin/pages/dashboard.html';
  else if (path === '/admin/index') assetPath = '/admin/index.html';
  else assetPath = path + '.html';

  const assetUrl = new URL(assetPath, url.origin);
  // redirect: manual so Cloudflare's pretty-URL 308 doesn't loop
  const res = await env.ASSETS.fetch(assetUrl, { redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    // follow once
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

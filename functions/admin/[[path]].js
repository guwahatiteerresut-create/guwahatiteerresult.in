// language: JavaScript (Cloudflare Pages Function), file: functions/admin/[[path]].js
// Serves the admin HTML pages at clean URLs without triggering Cloudflare's
// pretty-URL redirect loop. Static assets (css/js) pass through untouched.

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  // pass through real static files
  if (/\.[a-z0-9]+$/i.test(path)) {
    return env.ASSETS.fetch(request);
  }

  // map clean URLs to their html files
  let assetPath = path;
  if (path === '/admin' || path === '/admin/') assetPath = '/admin/index.html';
  else if (path === '/admin/login' || path === '/admin/login/') assetPath = '/admin/pages/login.html';
  else if (path === '/admin/dashboard' || path === '/admin/dashboard/') assetPath = '/admin/pages/dashboard.html';
  else if (path === '/admin/index') assetPath = '/admin/index.html';
  else assetPath = path + '.html';

  const assetUrl = new URL(assetPath, url.origin);
  const res = await env.ASSETS.fetch(assetUrl);
  return res;
}

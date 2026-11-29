// language: JavaScript (Cloudflare Pages Function), file: functions/[[path]].js
// Clean URLs without .html, avoiding Cloudflare's pretty-URL redirect loop.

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

  // pass through real files (css, js, images, json, svg)
  if (/\.[a-z0-9]+$/i.test(path)) {
    return env.ASSETS.fetch(request);
  }

  // /blog/<slug> -> blog-post.html
  let assetPath = ROUTES[path];
  if (!assetPath && path.startsWith('/blog/')) assetPath = '/blog-post.html';
  if (!assetPath) assetPath = path + '.html';

  const assetUrl = new URL(assetPath, url.origin);
  const res = await env.ASSETS.fetch(assetUrl);
  return res;
}

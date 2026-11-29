export async function onRequest(context) {
  const { env } = context;
  const hasBinding = !!env.GT_STORE;
  let kvTest = 'n/a';
  if (env.GT_STORE) {
    try {
      const v = await env.GT_STORE.get('store');
      kvTest = v ? 'found, len=' + v.length : 'null/empty';
    } catch (e) { kvTest = 'error: ' + e.message; }
  }
  return new Response(JSON.stringify({ hasBinding, kvTest }), { headers: { 'Content-Type': 'application/json' } });
}

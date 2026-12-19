export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, service: 'aster-signal' }, { headers: cors });
    }

    if (url.pathname === '/api/signals') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM signals ORDER BY created_at DESC LIMIT 50'
      ).all();
      return Response.json({ signals: results || [] }, { headers: cors });
    }

    if (url.pathname === '/api/admin/users') {
      const { results } = await env.DB.prepare(
        'SELECT id, email, role, expires_at, created_at FROM users WHERE is_hidden = 0 ORDER BY created_at DESC'
      ).all();
      return Response.json({ users: results || [] }, { headers: cors });
    }

    return Response.json({ error: 'Not found' }, { status: 404, headers: cors });
  },

  async scheduled(event, env, ctx) {
    const now = new Date().toISOString();
    await env.PRICE_CACHE.put('last_cron_run', now);
  },
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  });

async function hashPassword(password) {
  const data = new TextEncoder().encode(password);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function createToken(payload, secret) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${body}`));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return `${header}.${body}.${sigB64}`;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    const url = new URL(request.url);
    const secret = env.JWT_SECRET || 'aster-dev-secret-change-in-cloudflare';

    // 1. Health Check
    if (url.pathname === '/api/health') {
      return json({ ok: true, service: 'aster-signal', time: new Date().toISOString() });
    }

    // 2. Create Owner (អនុញ្ញាតតែពេលមិនទាន់មាន Owner ប៉ុណ្ណោះ)
    if (url.pathname === '/api/auth/create-owner' && request.method === 'POST') {
      const { email, password } = await request.json();
      if (!email || !password) return json({ error: 'Email and password required' }, 400);

      const existingOwner = await env.DB.prepare(
        "SELECT id FROM users WHERE role = 'owner' LIMIT 1"
      ).first();
      if (existingOwner) return json({ error: 'Owner already exists' }, 409);

      const id = crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      await env.DB.prepare(
        "INSERT INTO users (id, email, password_hash, role, expires_at, is_hidden, created_at) VALUES (?, ?, ?, 'owner', NULL, 0, ?)"
      )
        .bind(id, email.toLowerCase().trim(), passwordHash, new Date().toISOString())
        .run();

      const token = await createToken({ sub: id, email, role: 'owner' }, secret);
      return json({ ok: true, token, user: { id, email, role: 'owner' } }, 201);
    }

    // 3. Sign Up (User ថ្មី - Free trial 7 ថ្ងៃស្វ័យប្រវត្តិ)
    if (url.pathname === '/api/auth/register' && request.method === 'POST') {
      const { email, password } = await request.json();
      if (!email || !password) return json({ error: 'Email and password required' }, 400);

      const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?')
        .bind(email.toLowerCase().trim())
        .first();
      if (existing) return json({ error: 'Email already registered' }, 409);

      const id = crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      const trialEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      await env.DB.prepare(
        "INSERT INTO users (id, email, password_hash, role, expires_at, is_hidden, created_at) VALUES (?, ?, ?, 'user', ?, 0, ?)"
      )
        .bind(id, email.toLowerCase().trim(), passwordHash, trialEnd, new Date().toISOString())
        .run();

      const token = await createToken({ sub: id, email, role: 'user' }, secret);
      return json({ ok: true, token, user: { id, email, role: 'user', expires_at: trialEnd } }, 201);
    }

    // 4. Login (Owner, Admin, User ប្រើរួមគ្នា)
    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      const { email, password } = await request.json();
      if (!email || !password) return json({ error: 'Email and password required' }, 400);

      const user = await env.DB.prepare(
        'SELECT id, email, password_hash, role, expires_at FROM users WHERE email = ?'
      )
        .bind(email.toLowerCase().trim())
        .first();

      const passwordHash = await hashPassword(password);
      if (!user || user.password_hash !== passwordHash) {
        return json({ error: 'Invalid email or password' }, 401);
      }

      const token = await createToken({ sub: user.id, email: user.email, role: user.role }, secret);
      return json({
        ok: true,
        token,
        user: { id: user.id, email: user.email, role: user.role, expires_at: user.expires_at },
      });
    }

    // 5. Forgot Password (placeholder សម្រាប់ភ្ជាប់ Email/Telegram)
    if (url.pathname === '/api/auth/forgot-password' && request.method === 'POST') {
      const { email } = await request.json();
      if (!email) return json({ error: 'Email required' }, 400);
      return json({ ok: true, message: 'If account exists, reset link has been queued.' });
    }

    // 6. Signals List
    if (url.pathname === '/api/signals' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM signals ORDER BY created_at DESC LIMIT 50'
      ).all();
      return json({ signals: results || [] });
    }

    // 7. Admin User List (លាក់ staging test account ដែល is_hidden = 1)
    if (url.pathname === '/api/admin/users' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT id, email, role, expires_at, created_at FROM users WHERE is_hidden = 0 ORDER BY created_at DESC'
      ).all();
      return json({ users: results || [] });
    }

    return json({ error: 'Not found' }, 404);
  },

  // 8. Cron Job រត់រាល់ 15 នាទី
  async scheduled(event, env, ctx) {
    if (env.PRICE_CACHE) {
      await env.PRICE_CACHE.put('last_cron_run', new Date().toISOString());
    }
  },
};

/**
 * 跨设备剪贴板 · Cloudflare Worker + D1
 * 鉴权：YLACSS 邮箱+密码登录 → HMAC 签名 token（服务端无状态校验）
 * 加密：内容在客户端 AES-GCM 加密，服务端只存 iv + 密文，读不到明文
 */

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, x-device-id',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
};

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u.enc(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
const fail = (msg, status = 400) => json({ success: false, error: msg }, status);

/** 签发 token：payload = email|issuedAt|random */
async function issueToken(email, secret) {
  const payload = b64u.enc(new TextEncoder().encode(JSON.stringify({
    e: email, iat: Date.now(), n: crypto.getRandomValues(new Uint8Array(8)).join('-'),
  })));
  return `${payload}.${await hmac(secret, payload)}`;
}

async function verifyToken(req, secret) {
  const raw = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  if (await hmac(secret, payload) !== sig) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64u.dec(payload)));
    if (!data.e) return null;
    return data;
  } catch { return null; }
}

async function login(env, body) {
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || !password) return fail('缺少邮箱或密码', 400);

  const res = await fetch(`${env.AUTH_BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return fail('账号或密码不正确', 401);
  const data = await res.json().catch(() => ({}));
  if (!data.success) return fail('账号或密码不正确', 401);

  const token = await issueToken(email, env.TOKEN_SECRET);
  // 顺手把昵称带回去，客户端可以显示
  let nickname = data.nickname || '';
  if (!nickname) {
    try {
      const p = await fetch(`${env.AUTH_BASE}/api/get-profile?email=${encodeURIComponent(email)}`);
      if (p.ok) nickname = (await p.json()).nickname || '';
    } catch {}
  }
  return json({ success: true, email, nickname, token });
}

async function requireAuth(req, env) {
  const claims = await verifyToken(req, env.TOKEN_SECRET);
  if (!claims) return { error: fail('未登录或登录已过期', 401) };
  const deviceId = req.headers.get('x-device-id') || '';
  if (!deviceId) return { error: fail('缺少设备标识', 400) };
  const row = await env.DB.prepare('SELECT revoked FROM devices WHERE id = ? AND email = ?')
    .bind(deviceId, claims.e).first();
  if (row && row.revoked) return { error: fail('该设备已被移除', 403) };
  return { claims, deviceId };
}

async function registerDevice(env, req, claims, deviceId, body) {
  const now = Date.now();
  const ip = req.headers.get('cf-connecting-ip') || '';
  const ua = req.headers.get('user-agent') || '';
  const name = String(body.name || '').slice(0, 64) || '未命名设备';
  await env.DB.prepare(`INSERT INTO devices (id, email, name, ip, ua, created_at, last_seen, revoked)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, ip = excluded.ip, ua = excluded.ua,
      last_seen = excluded.last_seen, revoked = 0`)
    .bind(deviceId, claims.e, name, ip, ua, now, now).run();
  return json({ success: true, deviceId, ip });
}

async function listDevices(env, claims, deviceId) {
  const { results } = await env.DB.prepare(
    'SELECT id, name, ip, last_seen, revoked FROM devices WHERE email = ? ORDER BY last_seen DESC LIMIT 50'
  ).bind(claims.e).all();
  const list = (results || []).map((d) => ({
    id: d.id, name: d.name || '未命名设备', ip: d.ip || '', lastSeen: d.last_seen,
    revoked: !!d.revoked, current: d.id === deviceId,
  }));
  return json({ success: true, devices: list });
}

async function pushClip(env, claims, deviceId, body) {
  const iv = String(body.iv || '');
  const data = String(body.data || '');
  if (!iv || !data) return fail('缺少密文', 400);
  if (data.length > 512 * 1024) return fail('内容过大', 413);
  const now = Date.now();
  await env.DB.prepare('INSERT INTO clips (email, device_id, iv, data, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(claims.e, deviceId, iv, data, now).run();
  await env.DB.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(now, deviceId).run();
  // 只留最近 30 条
  await env.DB.prepare(`DELETE FROM clips WHERE email = ? AND id NOT IN
    (SELECT id FROM clips WHERE email = ? ORDER BY created_at DESC LIMIT 30)`)
    .bind(claims.e, claims.e).run();
  return json({ success: true, createdAt: now });
}

async function pullClip(env, claims, deviceId, since) {
  const row = await env.DB.prepare(
    `SELECT id, device_id, iv, data, created_at FROM clips
     WHERE email = ? AND device_id <> ? AND created_at > ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(claims.e, deviceId, Number(since) || 0).first();
  if (!row) return json({ success: true, clip: null });
  return json({ success: true, clip: { iv: row.iv, data: row.data, createdAt: row.created_at, from: row.device_id } });
}

async function kickDevice(env, claims, deviceId, body) {
  const target = String(body.deviceId || '');
  if (!target) return fail('缺少目标设备', 400);
  if (target === deviceId) return fail('不能移除当前设备', 400);
  // 踢出 = 让这台设备的下一次请求被拒（客户端据此清空登录态），不是封 IP。
  // 该设备重新登录时 register 会把 revoked 置回 0，随即恢复正常。
  await env.DB.prepare('UPDATE devices SET revoked = 1 WHERE id = ? AND email = ?').bind(target, claims.e).run();
  return json({ success: true, kicked: true });
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: JSON_HEADERS });
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/health') {
      return json({ service: 'ylclip', ok: true, time: Date.now() });
    }

    if (path === '/api/login' && req.method === 'POST') {
      return login(env, await req.json().catch(() => ({})));
    }

    if (path.startsWith('/api/')) {
      const auth = await requireAuth(req, env);
      if (auth.error) return auth.error;
      const { claims, deviceId } = auth;
      const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

      if (path === '/api/device/register') return registerDevice(env, req, claims, deviceId, body);
      if (path === '/api/devices') return listDevices(env, claims, deviceId);
      if (path === '/api/device/kick') return kickDevice(env, claims, deviceId, body);
      if (path === '/api/clip' && req.method === 'POST') return pushClip(env, claims, deviceId, body);
      if (path === '/api/clip' && req.method === 'GET') return pullClip(env, claims, deviceId, url.searchParams.get('since'));
    }

    return fail('not found', 404);
  },
};

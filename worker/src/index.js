/**
 * T-Lab Film license server (Cloudflare Worker + KV).
 *
 * Endpoints (all JSON, POST unless noted):
 *   /v1/activate     {key, deviceId}            -> {ok, type, target, token, exp}
 *   /v1/verify       {key, deviceId}            -> {ok, type, target, token, exp}   (refresh)
 *   /v1/deactivate   {key, deviceId}            -> {ok}                              (free a device slot)
 *   /v1/admin/issue  {type, target?, maxDevices?, count?, note?}   Bearer ADMIN_TOKEN
 *   /v1/admin/lookup {key}                      Bearer ADMIN_TOKEN
 *   /v1/admin/revoke {key, revoked?: true}      Bearer ADMIN_TOKEN
 *   /v1/admin/reset-devices {key}               Bearer ADMIN_TOKEN   (clear bound devices)
 *
 * Bindings / secrets:
 *   LICENSES          KV namespace
 *   ADMIN_TOKEN       secret, long random string
 *   TOKEN_PRIVATE_JWK secret, ECDSA P-256 private key (JWK JSON) from gen-keys.mjs
 *   ALLOWED_ORIGINS   var, comma separated list of allowed browser origins
 */

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KEY_RE = /^TLAB-(PRO|ROLL|FEAT)-([A-Z0-9]{4})-([A-Z0-9]{4})-([A-Z0-9]{4})$/;
const TARGET_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DEVICE_RE = /^[A-Za-z0-9_-]{8,80}$/;
const TOKEN_TTL_SEC = 30 * 24 * 3600;
const FAIL_LIMIT_PER_HOUR = 10;
const DEFAULT_MAX_DEVICES = { pro: 3, roll: 2, feat: 2 };
const MAX_ISSUE_COUNT = 100;

const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256(String(a)), sha256(String(b))]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

function randomKey(type) {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let chars = '';
  // 32-symbol alphabet and 256 values: modulo has no bias.
  for (let i = 0; i < 12; i++) chars += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  return `TLAB-${type.toUpperCase()}-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'Vary': 'Origin' };
  if (origin && allowed.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors }
  });
}

async function signToken(env, payload) {
  const jwk = JSON.parse(env.TOKEN_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

async function issueToken(env, lic, key, deviceId) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + TOKEN_TTL_SEC;
  const keyId = b64url((await sha256(key)).slice(0, 6));
  const token = await signToken(env, { v: 1, t: lic.type, g: lic.target || null, k: keyId, d: deviceId, iat, exp });
  return { token, exp };
}

async function failuresThisHour(env, ip) {
  const v = await env.LICENSES.get(`rl:${ip}:${Math.floor(Date.now() / 3600000)}`);
  return Number(v || 0);
}

async function recordFailure(env, ip) {
  const k = `rl:${ip}:${Math.floor(Date.now() / 3600000)}`;
  const n = Number((await env.LICENSES.get(k)) || 0) + 1;
  await env.LICENSES.put(k, String(n), { expirationTtl: 7200 });
}

async function readBody(request) {
  try {
    const data = await request.json();
    return data && typeof data === 'object' ? data : {};
  } catch (_) {
    return {};
  }
}

function normalizeKey(raw) {
  return String(raw || '').trim().toUpperCase();
}

async function loadLicense(env, key) {
  if (!KEY_RE.test(key)) return null;
  const raw = await env.LICENSES.get(`lic:${key}`);
  return raw ? JSON.parse(raw) : null;
}

async function saveLicense(env, key, lic) {
  await env.LICENSES.put(`lic:${key}`, JSON.stringify(lic));
}

async function handleClient(path, request, env, cors) {
  const body = await readBody(request);
  const key = normalizeKey(body.key);
  const deviceId = String(body.deviceId || '');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  if (!DEVICE_RE.test(deviceId)) return json({ ok: false, error: 'bad_request' }, 400, cors);
  if (await failuresThisHour(env, ip) >= FAIL_LIMIT_PER_HOUR) {
    return json({ ok: false, error: 'rate_limited' }, 429, cors);
  }

  const lic = await loadLicense(env, key);
  if (!lic) {
    await recordFailure(env, ip);
    return json({ ok: false, error: 'invalid_key' }, 404, cors);
  }
  if (lic.revoked) return json({ ok: false, error: 'revoked' }, 403, cors);

  const idx = lic.devices.findIndex(d => d.id === deviceId);
  const now = Date.now();

  if (path === '/v1/deactivate') {
    if (idx >= 0) {
      lic.devices.splice(idx, 1);
      await saveLicense(env, key, lic);
    }
    return json({ ok: true }, 200, cors);
  }

  if (path === '/v1/verify') {
    if (idx < 0) return json({ ok: false, error: 'device_not_registered' }, 403, cors);
  } else if (idx < 0) {
    if (lic.devices.length >= lic.maxDevices) {
      return json({ ok: false, error: 'device_limit', maxDevices: lic.maxDevices }, 403, cors);
    }
    lic.devices.push({ id: deviceId, firstSeen: now, lastSeen: now });
  }
  const dev = lic.devices.find(d => d.id === deviceId);
  dev.lastSeen = now;
  await saveLicense(env, key, lic);

  const { token, exp } = await issueToken(env, lic, key, deviceId);
  return json({ ok: true, type: lic.type, target: lic.target || null, token, exp }, 200, cors);
}

async function handleAdmin(path, request, env, cors) {
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!env.ADMIN_TOKEN || !given || !(await safeEqual(given, env.ADMIN_TOKEN))) {
    return json({ ok: false, error: 'unauthorized' }, 401, cors);
  }
  const body = await readBody(request);

  if (path === '/v1/admin/issue') {
    const type = String(body.type || '').toLowerCase();
    if (!['pro', 'roll', 'feat'].includes(type)) return json({ ok: false, error: 'bad_type' }, 400, cors);
    const target = type === 'pro' ? null : String(body.target || '').toLowerCase();
    if (type !== 'pro' && !TARGET_RE.test(target)) return json({ ok: false, error: 'bad_target' }, 400, cors);
    const count = Math.min(MAX_ISSUE_COUNT, Math.max(1, Number(body.count) || 1));
    const maxDevices = Math.min(10, Math.max(1, Number(body.maxDevices) || DEFAULT_MAX_DEVICES[type]));
    const note = String(body.note || '').slice(0, 200);
    const keys = [];
    for (let i = 0; i < count; i++) {
      let key;
      do { key = randomKey(type); } while (await env.LICENSES.get(`lic:${key}`));
      await saveLicense(env, key, { type, target, maxDevices, note, createdAt: Date.now(), revoked: false, devices: [] });
      keys.push(key);
    }
    return json({ ok: true, keys }, 200, cors);
  }

  const key = normalizeKey(body.key);
  const lic = await loadLicense(env, key);
  if (!lic) return json({ ok: false, error: 'invalid_key' }, 404, cors);

  if (path === '/v1/admin/revoke') {
    lic.revoked = body.revoked === false ? false : true;
    await saveLicense(env, key, lic);
    return json({ ok: true, revoked: lic.revoked }, 200, cors);
  }
  if (path === '/v1/admin/reset-devices') {
    lic.devices = [];
    await saveLicense(env, key, lic);
    return json({ ok: true }, 200, cors);
  }
  if (path === '/v1/admin/lookup') {
    return json({ ok: true, key, license: lic }, 200, cors);
  }
  return json({ ok: false, error: 'not_found' }, 404, cors);
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405, cors);
    try {
      if (['/v1/activate', '/v1/verify', '/v1/deactivate'].includes(url.pathname)) {
        return await handleClient(url.pathname, request, env, cors);
      }
      if (url.pathname.startsWith('/v1/admin/')) {
        return await handleAdmin(url.pathname, request, env, cors);
      }
      return json({ ok: false, error: 'not_found' }, 404, cors);
    } catch (err) {
      return json({ ok: false, error: 'server_error' }, 500, cors);
    }
  }
};

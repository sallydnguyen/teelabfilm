import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import worker from '../src/index.js';

class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v) { this.m.set(k, String(v)); }
}

async function makeEnv() {
  const { publicKey, privateKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    env: {
      LICENSES: new FakeKV(),
      ADMIN_TOKEN: 'admin-secret-token',
      TOKEN_PRIVATE_JWK: JSON.stringify(await webcrypto.subtle.exportKey('jwk', privateKey)),
      ALLOWED_ORIGINS: 'https://sallydnguyen.github.io'
    },
    publicKey
  };
}

const ORIGIN = 'https://sallydnguyen.github.io';
function call(env, path, body, { admin = false, ip = '1.1.1.1', origin = ORIGIN } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (origin) headers.Origin = origin;
  if (admin) headers.Authorization = 'Bearer admin-secret-token';
  return worker.fetch(new Request(`https://x.test${path}`, { method: 'POST', headers, body: JSON.stringify(body) }), env);
}

async function verifyToken(publicKey, token) {
  const [body, sig] = token.split('.');
  const raw = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const ok = await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, raw, new TextEncoder().encode(body));
  return { ok, payload: JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) };
}

const DEV_A = 'device-aaaaaaaa';
const DEV_B = 'device-bbbbbbbb';
const DEV_C = 'device-cccccccc';
const DEV_D = 'device-dddddddd';

test('admin endpoints require the admin token', async () => {
  const { env } = await makeEnv();
  const r = await call(env, '/v1/admin/issue', { type: 'pro' });
  assert.equal(r.status, 401);
  const r2 = await worker.fetch(new Request('https://x.test/v1/admin/issue', {
    method: 'POST', headers: { Authorization: 'Bearer wrong' }, body: '{"type":"pro"}'
  }), env);
  assert.equal(r2.status, 401);
});

test('issue -> activate returns a token signed with the private key', async () => {
  const { env, publicKey } = await makeEnv();
  const issued = await (await call(env, '/v1/admin/issue', { type: 'pro', note: 'order 1' }, { admin: true })).json();
  assert.equal(issued.keys.length, 1);
  assert.match(issued.keys[0], /^TLAB-PRO-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const res = await call(env, '/v1/activate', { key: issued.keys[0].toLowerCase(), deviceId: DEV_A });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.type, 'pro');
  const { ok, payload } = await verifyToken(publicKey, data.token);
  assert.equal(ok, true);
  assert.equal(payload.t, 'pro');
  assert.equal(payload.d, DEV_A);
  assert.ok(payload.exp > payload.iat);
});

test('tampered token fails signature verification', async () => {
  const { env, publicKey } = await makeEnv();
  const [key] = (await (await call(env, '/v1/admin/issue', { type: 'pro' }, { admin: true })).json()).keys;
  const { token } = await (await call(env, '/v1/activate', { key, deviceId: DEV_A })).json();
  const [body, sig] = token.split('.');
  const forged = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
  forged.t = 'pro'; forged.exp += 99999999;
  const forgedBody = btoa(JSON.stringify(forged)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { ok } = await verifyToken(publicKey, `${forgedBody}.${sig}`);
  assert.equal(ok, false);
});

test('roll and feature keys carry their target', async () => {
  const { env } = await makeEnv();
  const [roll] = (await (await call(env, '/v1/admin/issue', { type: 'roll', target: 'kodak-portra-400' }, { admin: true })).json()).keys;
  const [feat] = (await (await call(env, '/v1/admin/issue', { type: 'feat', target: 'body-instax' }, { admin: true })).json()).keys;
  const r = await (await call(env, '/v1/activate', { key: roll, deviceId: DEV_A })).json();
  const f = await (await call(env, '/v1/activate', { key: feat, deviceId: DEV_A })).json();
  assert.deepEqual([r.type, r.target], ['roll', 'kodak-portra-400']);
  assert.deepEqual([f.type, f.target], ['feat', 'body-instax']);
});

test('bad target / type are rejected', async () => {
  const { env } = await makeEnv();
  assert.equal((await call(env, '/v1/admin/issue', { type: 'roll', target: '../x' }, { admin: true })).status, 400);
  assert.equal((await call(env, '/v1/admin/issue', { type: 'roll' }, { admin: true })).status, 400);
  assert.equal((await call(env, '/v1/admin/issue', { type: 'gold' }, { admin: true })).status, 400);
});

test('device limit is enforced, same device can re-activate, deactivate frees a slot', async () => {
  const { env } = await makeEnv();
  const [key] = (await (await call(env, '/v1/admin/issue', { type: 'pro', maxDevices: 2 }, { admin: true })).json()).keys;
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_A })).status, 200);
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_B })).status, 200);
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_A })).status, 200);
  const over = await call(env, '/v1/activate', { key, deviceId: DEV_C });
  assert.equal(over.status, 403);
  assert.equal((await over.json()).error, 'device_limit');
  assert.equal((await call(env, '/v1/deactivate', { key, deviceId: DEV_A })).status, 200);
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_C })).status, 200);
});

test('verify refreshes token only for registered devices', async () => {
  const { env } = await makeEnv();
  const [key] = (await (await call(env, '/v1/admin/issue', { type: 'pro' }, { admin: true })).json()).keys;
  assert.equal((await (await call(env, '/v1/verify', { key, deviceId: DEV_A })).json()).error, 'device_not_registered');
  await call(env, '/v1/activate', { key, deviceId: DEV_A });
  const v = await call(env, '/v1/verify', { key, deviceId: DEV_A });
  assert.equal(v.status, 200);
  assert.ok((await v.json()).token);
});

test('revoked keys cannot activate or refresh; un-revoke restores', async () => {
  const { env } = await makeEnv();
  const [key] = (await (await call(env, '/v1/admin/issue', { type: 'pro' }, { admin: true })).json()).keys;
  await call(env, '/v1/activate', { key, deviceId: DEV_A });
  assert.equal((await call(env, '/v1/admin/revoke', { key }, { admin: true })).status, 200);
  const v = await call(env, '/v1/verify', { key, deviceId: DEV_A });
  assert.equal(v.status, 403);
  assert.equal((await v.json()).error, 'revoked');
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_B })).status, 403);
  await call(env, '/v1/admin/revoke', { key, revoked: false }, { admin: true });
  assert.equal((await call(env, '/v1/verify', { key, deviceId: DEV_A })).status, 200);
});

test('unknown keys are rejected and brute force gets rate limited', async () => {
  const { env } = await makeEnv();
  for (let i = 0; i < 10; i++) {
    const r = await call(env, '/v1/activate', { key: `TLAB-PRO-AAAA-BBBB-${String(1000 + i)}`, deviceId: DEV_A }, { ip: '9.9.9.9' });
    assert.equal(r.status, 404);
  }
  const blocked = await call(env, '/v1/activate', { key: 'TLAB-PRO-AAAA-BBBB-CCCC', deviceId: DEV_A }, { ip: '9.9.9.9' });
  assert.equal(blocked.status, 429);
  // another IP is unaffected
  const other = await call(env, '/v1/activate', { key: 'TLAB-PRO-AAAA-BBBB-CCCC', deviceId: DEV_A }, { ip: '8.8.8.8' });
  assert.equal(other.status, 404);
});

test('legacy offline-format keys are not accepted by the server', async () => {
  const { env } = await makeEnv();
  const r = await call(env, '/v1/activate', { key: 'TLAB-PRO-ABCD-WXYZ', deviceId: DEV_A });
  assert.equal(r.status, 404);
});

test('CORS: only allowed origins are echoed; preflight works', async () => {
  const { env } = await makeEnv();
  const ok = await call(env, '/v1/activate', { key: 'TLAB-PRO-AAAA-BBBB-CCCC', deviceId: DEV_A });
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const bad = await call(env, '/v1/activate', { key: 'TLAB-PRO-AAAA-BBBB-CCCC', deviceId: DEV_A }, { origin: 'https://evil.example' });
  assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);
  const pre = await worker.fetch(new Request('https://x.test/v1/activate', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), env);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/);
});

test('non-POST and unknown paths', async () => {
  const { env } = await makeEnv();
  assert.equal((await worker.fetch(new Request('https://x.test/v1/activate'), env)).status, 405);
  assert.equal((await call(env, '/nope', {})).status, 404);
});

test('invalid deviceId is rejected', async () => {
  const { env } = await makeEnv();
  assert.equal((await call(env, '/v1/activate', { key: 'TLAB-PRO-AAAA-BBBB-CCCC', deviceId: 'x' })).status, 400);
});

test('admin can reset devices so a customer can move to a new phone', async () => {
  const { env } = await makeEnv();
  const [key] = (await (await call(env, '/v1/admin/issue', { type: 'pro', maxDevices: 1 }, { admin: true })).json()).keys;
  await call(env, '/v1/activate', { key, deviceId: DEV_A });
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_D })).status, 403);
  assert.equal((await call(env, '/v1/admin/reset-devices', { key }, { admin: true })).status, 200);
  assert.equal((await call(env, '/v1/activate', { key, deviceId: DEV_D })).status, 200);
  assert.equal((await call(env, '/v1/verify', { key, deviceId: DEV_A })).status, 403);
});

#!/usr/bin/env node
// Generates the ECDSA P-256 key pair used to sign license tokens.
//   node worker/gen-keys.mjs
// - PRIVATE key: store as a Cloudflare secret (never commit it):
//       npx wrangler secret put TOKEN_PRIVATE_JWK    (paste the one-line private JWK)
// - PUBLIC key: paste into LICENSE_PUBLIC_JWK in index.html.
import { webcrypto } from 'node:crypto';

const { publicKey, privateKey } = await webcrypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
);
const pub = await webcrypto.subtle.exportKey('jwk', publicKey);
const priv = await webcrypto.subtle.exportKey('jwk', privateKey);
delete pub.key_ops; delete pub.ext;

console.log('=== PUBLIC JWK (paste into index.html -> LICENSE_PUBLIC_JWK) ===');
console.log(JSON.stringify(pub));
console.log('\n=== PRIVATE JWK (Cloudflare secret TOKEN_PRIVATE_JWK — keep secret, do NOT commit) ===');
console.log(JSON.stringify(priv));

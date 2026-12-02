#!/usr/bin/env node
import crypto from 'node:crypto';

function computeProChecksum(seed) {
  const clean = String(seed || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let h = 2166136261;
  const str = `${clean}:TLAB2026`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += alphabet[(h >>> (i * 5)) & 31];
  }
  return out;
}

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const count = Math.max(1, Number(process.argv[2] || 20));
const keys = new Set();

while (keys.size < count) {
  const bytes = crypto.randomBytes(4);
  let seed = '';
  for (let i = 0; i < 4; i++) seed += alphabet[bytes[i] % alphabet.length];
  keys.add(`TLAB-PRO-${seed}-${computeProChecksum(seed)}`);
}

console.log([...keys].join('\n'));

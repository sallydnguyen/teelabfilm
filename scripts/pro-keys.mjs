#!/usr/bin/env node
import crypto from 'node:crypto';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function hashToCode(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += alphabet[(h >>> (i * 5)) & 31];
  }
  return out;
}

function randomSeed() {
  const bytes = crypto.randomBytes(4);
  let seed = '';
  for (let i = 0; i < 4; i++) seed += alphabet[bytes[i] % alphabet.length];
  return seed;
}

const mode = process.argv[2];
if (mode === 'roll') {
  const filmId = process.argv[3];
  if (!filmId) {
    console.error('Usage: node scripts/pro-keys.mjs roll <filmId> [count]');
    process.exit(1);
  }
  const count = Math.max(1, Number(process.argv[4] || 5));
  const cleanFilm = String(filmId).toUpperCase().trim();
  const keys = new Set();
  while (keys.size < count) {
    const seed = randomSeed();
    keys.add(`TLAB-ROLL-${seed}-${hashToCode(`${cleanFilm}:${seed}:TLABROLL2026`)}`);
  }
  console.log([...keys].join('\n'));
} else if (mode === 'feature') {
  const featureId = process.argv[3];
  if (!featureId) {
    console.error('Usage: node scripts/pro-keys.mjs feature <featureId> [count]');
    console.error('Features: slr-zoom | body-medium-6x6 | body-half-frame | body-instax');
    process.exit(1);
  }
  const count = Math.max(1, Number(process.argv[4] || 5));
  const cleanFeat = String(featureId).toUpperCase().trim();
  const keys = new Set();
  while (keys.size < count) {
    const seed = randomSeed();
    keys.add(`TLAB-FEAT-${seed}-${hashToCode(`${cleanFeat}:${seed}:TLABFEAT2026`)}`);
  }
  console.log([...keys].join('\n'));
} else {
  const count = Math.max(1, Number(mode || 20));
  const keys = new Set();
  while (keys.size < count) {
    const seed = randomSeed();
    keys.add(`TLAB-PRO-${seed}-${hashToCode(`${seed}:TLAB2026`)}`);
  }
  console.log([...keys].join('\n'));
}

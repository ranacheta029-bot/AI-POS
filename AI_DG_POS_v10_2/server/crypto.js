'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VERSION = 1;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => Buffer.from(String(s), 'base64url');
const sha256 = data => crypto.createHash('sha256').update(data).digest();
const sha256hex = data => crypto.createHash('sha256').update(data).digest('hex');

function hkdf(ikm, salt, info, length = 32) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, Buffer.from(salt), Buffer.from(info), length));
}

// Subkeys are derived from one master key so a leaked purpose key cannot decrypt other data.
function deriveSubkey(master, purpose) {
  return hkdf(master, 'ai-dg-pos/v1', `purpose:${purpose}`, 32);
}

// Blob layout: [version(1) | iv(12) | tag(16) | ciphertext]
function aeadSeal(key, plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
}

function aeadOpen(key, blob, aad) {
  const buf = Buffer.from(blob);
  if (buf.length < 29) throw new Error('ciphertext too short');
  if (buf[0] !== VERSION) throw new Error('unsupported ciphertext version');
  const iv = buf.subarray(1, 13);
  const tag = buf.subarray(13, 29);
  const ct = buf.subarray(29);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function sealJSON(key, value, aad) {
  return aeadSeal(key, Buffer.from(JSON.stringify(value), 'utf8'), aad);
}

function openJSON(key, blob, aad) {
  return JSON.parse(aeadOpen(key, blob, aad).toString('utf8'));
}

// Server-side verifier for the account secret (the secret itself is never stored).
function hashVerifier(secret) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(secret, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${dk.toString('base64')}`;
}

function checkVerifier(secret, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const salt = Buffer.from(parts[2], 'base64');
  const expected = Buffer.from(parts[3], 'base64');
  const dk = crypto.scryptSync(secret, salt, expected.length, { ...SCRYPT, N });
  return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
}

function loadMasterKey(cfg) {
  if (cfg.masterKeyB64) {
    const key = Buffer.from(cfg.masterKeyB64, 'base64');
    if (key.length !== 32) throw new Error('AMH_MASTER_KEY must be 32 random bytes encoded as base64');
    return key;
  }
  const file = path.join(cfg.dataDir, 'master.key');
  if (fs.existsSync(file)) {
    const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (key.length !== 32) throw new Error('master.key is corrupted');
    return key;
  }
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(file, key.toString('base64'), { mode: 0o600, flag: 'wx' });
  return key;
}

module.exports = {
  b64u, fromB64u, sha256, sha256hex, hkdf, deriveSubkey,
  aeadSeal, aeadOpen, sealJSON, openJSON,
  hashVerifier, checkVerifier, loadMasterKey,
};

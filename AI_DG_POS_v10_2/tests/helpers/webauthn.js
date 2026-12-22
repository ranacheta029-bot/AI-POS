'use strict';
const crypto = require('crypto');

// ---- Minimal CBOR encoder (ints, byte strings, text strings, arrays, maps).
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}
function cbor(v) {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  if (v && typeof v === 'object') {
    const entries = Object.entries(v);
    return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, val]) => [cbor(/^-?\d+$/.test(k) ? Number(k) : k), cbor(val)])]);
  }
  throw new Error('unsupported CBOR value');
}
// Map with integer keys (COSE keys use integer labels).
function cborMap(pairs) {
  return Buffer.concat([head(5, pairs.length), ...pairs.flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

const b64u = buf => Buffer.from(buf).toString('base64url');

class SoftAuthenticator {
  constructor() {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    this.x = Buffer.from(jwk.x, 'base64url');
    this.y = Buffer.from(jwk.y, 'base64url');
    this.credentialId = crypto.randomBytes(32);
    this.counter = 0;
  }

  coseKey() {
    return cborMap([[1, 2], [3, -7], [-1, 1], [-2, this.x], [-3, this.y]]);
  }

  clientData(type, challenge, origin) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
  }

  // Registration: returns the JSON the browser would send to /register/verify.
  register({ challenge, origin, rpId, flags = 0x45 }) {
    const rpIdHash = crypto.createHash('sha256').update(rpId).digest();
    const credLen = Buffer.alloc(2);
    credLen.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([rpIdHash, Buffer.from([flags]), Buffer.alloc(4), Buffer.alloc(16), credLen, this.credentialId, this.coseKey()]);
    const attestationObject = cborMap([['fmt', 'none'], ['attStmt', {}], ['authData', authData]].map(([k, v]) => [k, v]));
    const clientDataJSON = this.clientData('webauthn.create', challenge, origin);
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] },
    };
  }

  // Assertion: increments the counter unless `counter` is given (used to simulate a cloned key).
  assert({ challenge, origin, rpId, counter, flags = 0x05 }) {
    this.counter = counter === undefined ? this.counter + 1 : counter;
    const rpIdHash = crypto.createHash('sha256').update(rpId).digest();
    const ctr = Buffer.alloc(4);
    ctr.writeUInt32BE(this.counter);
    const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([flags]), ctr]);
    const clientDataJSON = this.clientData('webauthn.get', challenge, origin);
    const signature = crypto.sign('sha256', Buffer.concat([authenticatorData, crypto.createHash('sha256').update(clientDataJSON).digest()]), this.privateKey);
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: 'public-key',
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature) },
    };
  }
}

module.exports = { SoftAuthenticator, cbor, cborMap };

'use strict';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function createRateLimiter({ windowMs, max, name }) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
  }, Math.max(1000, windowMs));
  sweep.unref();
  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = `${name}:${req.ip}`;
    let h = hits.get(key);
    if (!h || now > h.reset) {
      h = { count: 0, reset: now + windowMs };
      hits.set(key, h);
    }
    h.count++;
    if (h.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please wait and try again.' });
    }
    return next();
  };
}

// Blocks cross-site state changes: a browser sends an Origin header on unsafe requests.
function originGuard(cfg) {
  const allowed = new Set(cfg.allowedOrigins);
  return function (req, res, next) {
    if (!UNSAFE.has(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && !allowed.has(origin)) {
      return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
    return next();
  };
}

function jsonOnly(req, res, next) {
  if (!UNSAFE.has(req.method)) return next();
  const length = req.headers['content-length'];
  const hasBody = (length !== undefined && length !== '0') || req.headers['transfer-encoding'] !== undefined;
  if (hasBody && !req.is('application/json')) {
    return res.status(415).json({ error: 'Send JSON (Content-Type: application/json).' });
  }
  return next();
}

function errorHandler(err, req, res, _next) {
  if (err && (err.type === 'entity.too.large')) {
    return res.status(413).json({ error: 'Request is too large.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON.' });
  }
  if (err && err.status && err.status < 500 && err.expose) {
    return res.status(err.status).json({ error: err.message });
  }
  // Log the detail on the server only; the client gets a generic message.
  console.error('[server error]', req.method, req.path, err && err.message);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

module.exports = { createRateLimiter, originGuard, jsonOnly, errorHandler };

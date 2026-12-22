'use strict';
const path = require('path');

function env(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function loadConfig(overrides = {}) {
  const port = Number(overrides.port ?? env('AMH_PORT', 8787));
  const host = overrides.host ?? env('AMH_HOST', '127.0.0.1');
  const publicOrigin = overrides.publicOrigin ?? env('AMH_PUBLIC_ORIGIN', `http://localhost:${port}`);
  const origin = new URL(publicOrigin);
  const allowedOrigins = new Set([origin.origin, `http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  for (const o of String(env('AMH_ALLOWED_ORIGINS', '')).split(',').map(s => s.trim()).filter(Boolean)) {
    allowedOrigins.add(new URL(o).origin);
  }
  return {
    port,
    host,
    dataDir: path.resolve(overrides.dataDir ?? env('AMH_DATA_DIR', path.join(__dirname, '..', 'data'))),
    publicDir: path.resolve(overrides.publicDir ?? path.join(__dirname, '..', 'public')),
    publicOrigin: origin.origin,
    tlsKeyFile: overrides.tlsKeyFile ?? env('AMH_TLS_KEY_FILE', ''),
    tlsCertFile: overrides.tlsCertFile ?? env('AMH_TLS_CERT_FILE', ''),
    allowedOrigins: [...allowedOrigins],
    rpID: overrides.rpID ?? env('AMH_RP_ID', origin.hostname),
    rpName: 'AI DG POS',
    secureCookies: origin.protocol === 'https:',
    masterKeyB64: overrides.masterKeyB64 ?? env('AMH_MASTER_KEY', ''),
    sessionIdleMinutes: Number(overrides.sessionIdleMinutes ?? env('AMH_SESSION_IDLE_MIN', 30)),
    sessionMaxMinutes: Number(overrides.sessionMaxMinutes ?? env('AMH_SESSION_MAX_MIN', 720)),
    lockoutThreshold: 5,
    lockoutMinutes: 15,
    timeZone: 'Asia/Karachi',
    utcOffsetHours: 5,
    reportHour: Number(overrides.reportHour ?? env('AMH_REPORT_HOUR', 5)),
    reportMinute: Number(overrides.reportMinute ?? env('AMH_REPORT_MINUTE', 0)),
    offline: overrides.offline ?? env('AMH_OFFLINE', '') === '1',
    google: {
      clientId: env('GOOGLE_CLIENT_ID', ''),
      clientSecret: env('GOOGLE_CLIENT_SECRET', ''),
      authUrl: env('GOOGLE_OAUTH_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
      tokenUrl: env('GOOGLE_OAUTH_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
      apiBase: env('GMAIL_API_BASE', 'https://gmail.googleapis.com'),
      scope: 'https://www.googleapis.com/auth/gmail.send',
      retryDelayMs: Number(overrides.retryDelayMs ?? 2000),
      ...(overrides.google || {}),
    },
    anthropicKey: overrides.anthropicKey ?? env('ANTHROPIC_API_KEY', ''),
    anthropicModel: env('AMH_LLM_MODEL', 'claude-haiku-5-5'),
    openFoodFactsBase: overrides.openFoodFactsBase ?? env('AMH_OFF_BASE', 'https://world.openfoodfacts.org'),
    guardian: {
      alertThreshold: 0.62,
      highThreshold: 0.74,
      tailFloor: 0.56,   // a continuous feature far outside this shop's normal range alerts when the score is at least this
      tailZ: 8,          // robust z-score that counts as far outside the normal range
      minTrain: 150,
      retrainEvery: 200,
      ...(overrides.guardian || {}),
    },
  };
}

module.exports = { loadConfig };

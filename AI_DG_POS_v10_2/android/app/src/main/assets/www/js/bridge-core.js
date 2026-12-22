/*! AI DG POS bridge (core). Loaded after the POS code; it wraps existing functions and does not change the POS design.
 * - Syncs business events to the shop server (outbox, idempotent ids, retry with backoff).
 * - Server sign-in uses an auth key derived from the owner/staff password (never the password itself).
 * - Biometric sign-in: a WebAuthn platform credential with the PRF extension wraps the vault key on this device.
 *   The PRF output and the vault key never leave the device.
 */
(function () {
  'use strict';
  var FILE = location.protocol === 'file:' || location.hostname === 'appassets.androidplatform.net';
  var MAX_QUEUE = 5000;
  var AMH = (window.AMH = window.AMH || {});
  var S = { csrf: null, user: null, lastError: '', lastSync: 0, backoff: 0, flushing: false, timer: null, es: null };
  AMH.state = S;
  AMH.cache = AMH.cache || {};
  AMH.version = '10.2.0';
  AMH.isFile = FILE;
  AMH.deviceId = install();

  function num(v) { var x = Number(v); return isFinite(x) ? x : 0; }
  // POS roles are 'owner' and 'staff'; the server's roles are 'owner' and 'employee'.
  function serverRole(r) { return r === 'owner' ? 'owner' : 'employee'; }
  function round2(v) { return Math.round(num(v) * 100) / 100; }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function bytesToB64u(buf) { return b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function b64uToBytes(s) { var t = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (t.length % 4) t += '='; return ub(t); }
  function randomId(n) { var a = crypto.getRandomValues(new Uint8Array(n)); var out = ''; for (var i = 0; i < n; i++) out += (a[i] % 36).toString(36); return out; }
  function install() {
    var id = localStorage.amh_install;
    if (!id || !/^[a-z0-9]{6,12}$/.test(id)) { id = randomId(10); localStorage.amh_install = id; }
    return id;
  }
  function friendly(e) {
    if (!e) return '';
    if (e.status) return e.message;
    if (FILE) return 'Open the app from the desktop app or http://localhost to use this feature.';
    return 'Shop server is not reachable right now. Sales stay on this device and sync automatically.';
  }

  // ---------- HTTP to the shop server (same origin, cookie session, CSRF header on writes)
  function api(path, method, body) {
    if (FILE) return Promise.reject(Object.assign(new Error('offline file'), { status: 0 }));
    var headers = { Accept: 'application/json', 'X-Device-Id': install() };
    var opts = { method: method || 'GET', headers: headers, credentials: 'same-origin', cache: 'no-store' };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (opts.method !== 'GET' && S.csrf) headers['X-CSRF-Token'] = S.csrf;
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) { var err = new Error(data.error || 'Request failed (' + res.status + ').'); err.status = res.status; throw err; }
        return data;
      });
    });
  }
  AMH.api = api;
  AMH.friendly = friendly;

  function setSession(r) {
    S.csrf = r.csrfToken;
    S.user = { username: r.username, role: r.role, method: r.method };
    S.lastError = '';
  }
  function dropSession() {
    S.csrf = null;
    S.user = null;
    if (S.es) { S.es.close(); S.es = null; }
  }
  function refreshStatus() { if (AMH.refreshStatus) AMH.refreshStatus(); }

  // ---------- Outbox
  function queued() { return lsGet('amh_outbox', []); }
  function enqueue(list) {
    var q = queued().concat(list);
    if (q.length > MAX_QUEUE) q = q.slice(q.length - MAX_QUEUE);
    return lsSet('amh_outbox', q);
  }
  function scheduleFlush(ms) {
    clearTimeout(S.timer);
    S.timer = setTimeout(flush, ms === undefined ? 1200 : ms);
  }
  function flush() {
    if (FILE || !S.csrf || S.flushing) return Promise.resolve();
    var q = queued();
    if (!q.length) { refreshStatus(); return Promise.resolve(); }
    S.flushing = true;
    var batch = q.slice(0, 200);
    return api('/api/events', 'POST', { events: batch }).then(function () {
      var done = {};
      batch.forEach(function (e) { done[e.id] = true; });
      lsSet('amh_outbox', queued().filter(function (e) { return !done[e.id]; }));
      S.lastSync = Date.now();
      S.backoff = 0;
      S.lastError = '';
      S.flushing = false;
      if (queued().length) scheduleFlush(50);
    }, function (e) {
      S.flushing = false;
      if (e.status === 401 || e.status === 403) {
        dropSession();
        S.lastError = 'Sign in again to sync sales with the server.';
        return;
      }
      S.backoff = Math.min(60000, (S.backoff || 1000) * 2);
      S.lastError = friendly(e);
      scheduleFlush(S.backoff);
    }).then(refreshStatus);
  }
  AMH.flush = flush;
  AMH.queuedCount = function () { return queued().length; };

  // ---------- Event builders (ids are unique per install and per record, so replays are idempotent)
  function amountOf(r) {
    var keys = ['amt', 'amount', 'price', 'cost', 'total'];
    for (var i = 0; i < keys.length; i++) if (isFinite(Number(r[keys[i]])) && r[keys[i]] !== '' && r[keys[i]] !== null) return num(r[keys[i]]);
    return 0;
  }
  function saleEvent(s, inst) {
    var lines = Array.isArray(s.lines) ? s.lines : [];
    var cost = 0, units = 0, items = [];
    lines.forEach(function (l) {
      var q = num(l.q);
      cost += q * num(l.c);
      units += q;
      if (items.length < 40) items.push({ n: String(l.i || 'Item').slice(0, 80), q: q, p: num(l.p) });
    });
    var total = num(s.total);
    var paid = s.paid === undefined || s.paid === null ? total : num(s.paid);
    return {
      id: 'sale-' + inst + '-' + s.id + '-' + num(s.t), type: 'sale', ts: num(s.t) || Date.now(),
      payload: { sale_id: s.id, kind: s.kind === 'mobile' ? 'mobile' : 'pos', total: round2(total), disc: round2(num(s.disc)), paid: round2(paid), pm: String(s.pm || 'Cash').slice(0, 30), cost: round2(cost), units: units, lines: lines.length, items: items },
    };
  }
  function voidEvent(s, inst) {
    var cost = 0;
    (Array.isArray(s.lines) ? s.lines : []).forEach(function (l) { cost += num(l.q) * num(l.c); });
    return {
      id: 'void-' + inst + '-' + s.id + '-' + num(s.voidT), type: 'void', ts: num(s.voidT) || Date.now(),
      payload: { sale_id: s.id, total: round2(num(s.total)), cost: round2(cost), sale_t: num(s.t), by: String(s.voidBy || '').slice(0, 40) },
    };
  }
  function purchaseEvent(r, inst) {
    return {
      id: 'buy-' + inst + '-' + r.id + '-' + (num(r.t) || num(r.id)), type: 'purchase', ts: num(r.t) || Date.now(),
      payload: { amount: round2(amountOf(r)), model: String(r.model || '').slice(0, 80), cond: String(r.cond || '').slice(0, 20) },
    };
  }
  function expenseEvent(r, inst, src) {
    return {
      id: 'exp-' + inst + '-' + src + '-' + r.id + '-' + (num(r.t) || num(r.id)), type: 'expense', ts: num(r.t) || Date.now(),
      payload: { amount: round2(amountOf(r)), cat: String(r.cat || '').slice(0, 40), note: String(r.title || '').slice(0, 60) },
    };
  }

  // Watermarks per collection (time and id). New records are those newer than the watermark.
  function fresh(list, wm, backfill, getT, getId) {
    var out = [], nt = wm.t || 0, ni = wm.id || 0;
    (list || []).forEach(function (r) {
      var t = getT(r), id = getId(r);
      if (t > nt) nt = t;
      if (id > ni) ni = id;
      if (backfill || t > (wm.t || 0) || id > (wm.id || 0)) out.push(r);
    });
    return { items: out, wm: { t: nt, id: ni } };
  }

  function collect() {
    if (typeof DB === 'undefined' || !DB || typeof me === 'undefined' || !me || !Array.isArray(DB.sales)) return 0;
    var inst = install();
    var m = lsGet('amh_marks', null) || { backfilled: false, sale: {}, voided: {}, usedbuy: {}, expenses: {}, dexp: {}, audit: { t: 0 }, prices: {} };
    var backfill = !m.backfilled;
    var now = Date.now();
    var out = [];

    var sales = fresh(DB.sales, m.sale || {}, backfill, function (s) { return num(s.t); }, function (s) { return num(s.id); });
    sales.items.forEach(function (s) { if (!(s.kind === 'rush' || s.rush)) out.push(saleEvent(s, inst)); });
    m.sale = sales.wm;

    var voids = fresh(DB.voided || [], m.voided || {}, backfill, function (s) { return num(s.voidT); }, function (s) { return num(s.id); });
    voids.items.forEach(function (s) { out.push(voidEvent(s, inst)); });
    m.voided = voids.wm;

    var buys = fresh(DB.usedbuy || [], m.usedbuy || {}, backfill, function (r) { return num(r.t); }, function (r) { return num(r.id); });
    buys.items.forEach(function (r) { out.push(purchaseEvent(r, inst)); });
    m.usedbuy = buys.wm;

    ['expenses', 'dexp'].forEach(function (k) {
      var ex = fresh(Array.isArray(DB[k]) ? DB[k] : [], m[k] || {}, backfill, function (r) { return num(r.t); }, function (r) { return num(r.id); });
      ex.items.forEach(function (r) { out.push(expenseEvent(r, inst, k)); });
      m[k] = ex.wm;
    });

    var auditWm = (m.audit && m.audit.t) || 0, auditMax = auditWm;
    (DB.audit || []).forEach(function (a) {
      var t = num(a.t);
      if (t > auditMax) auditMax = t;
      if (t > auditWm && /^Export /.test(String(a.a || ''))) {
        out.push({ id: 'exp-log-' + inst + '-' + t + '-' + randomId(4), type: 'export', ts: t, payload: { what: String(a.a).slice(0, 80) } });
      }
    });
    m.audit = { t: auditMax };

    var prices = m.prices || {}, ids = {};
    (DB.stock || []).forEach(function (it) {
      ids[it.id] = true;
      var p = round2(it.p);
      if (prices[it.id] !== undefined && prices[it.id] !== p) {
        out.push({ id: 'pc-' + inst + '-' + it.id + '-' + randomId(6), type: 'price_change', ts: now, payload: { item: String(it.id), old: prices[it.id], new: p, name: String(it.n || '').slice(0, 80) } });
      }
      prices[it.id] = p;
    });
    Object.keys(prices).forEach(function (id) {
      if (!ids[id]) {
        out.push({ id: 'del-' + inst + '-' + id + '-' + randomId(6), type: 'delete', ts: now, payload: { entity: 'stock', item: String(id) } });
        delete prices[id];
      }
    });
    m.prices = prices;

    if (out.length && !enqueue(out)) return 0; // storage full: keep the watermarks so nothing is lost
    m.backfilled = true;
    lsSet('amh_marks', m);
    if (out.length) scheduleFlush(1200);
    refreshStatus();
    return out.length;
  }
  AMH.collect = collect;
  function collectSafe() { try { collect(); } catch (e) { console.warn('[AMH sync]', e); } }
  window.amhOnSave = collectSafe;

  // ---------- Sign-in to the shop server
  function serverSignIn(username, role, authKey) {
    var key = b64(authKey);
    return api('/api/auth/login', 'POST', { username: username, authKey: key }).catch(function (e) {
      if (e.status !== 401) throw e;
      // Not enrolled on this server yet: enroll (first owner, owner-created staff, or owner-approved staff) and retry.
      return api('/api/auth/enroll', 'POST', { username: username, role: serverRole(role), authKey: key })
        .then(function () { return api('/api/auth/login', 'POST', { username: username, authKey: key }); });
    }).then(function (r) { setSession(r); return r; });
  }

  function onStart() {
    if (FILE || typeof me === 'undefined' || !me) return;
    var key = window.amhAuth && amhAuth[me.n];
    if (!key) return;
    if (S.user && S.user.username === me.n && S.csrf) {
      connectAlerts();
      scheduleFlush(300);
      collectSafe();
      refreshStatus();
      return;
    }
    serverSignIn(me.n, me.r, key).then(function () {
      connectAlerts();
      collectSafe();
      scheduleFlush(300);
      refreshStatus();
    }).catch(function (e) {
      S.lastError = friendly(e);
      refreshStatus();
    });
  }

  // ---------- Owner alerts (server-sent events from AI Guardian)
  function connectAlerts() {
    if (FILE || !S.user || S.user.role !== 'owner' || !window.EventSource || S.es) return;
    var es = new EventSource('/api/guardian/stream');
    es.addEventListener('incident', function (ev) {
      try { onIncident(JSON.parse(ev.data)); } catch (e) { /* ignore malformed frame */ }
    });
    es.onerror = function () { if (!S.csrf) { es.close(); S.es = null; } };
    S.es = es;
  }
  function onIncident(inc) {
    var list = AMH.cache.incidents || [];
    list.unshift(inc);
    AMH.cache.incidents = list.slice(0, 100);
    if (window.msg) msg('AI Guardian (' + inc.severity + '): ' + inc.summary);
    if (window.Desktop && Desktop.notify) Desktop.notify('AI Guardian · ' + inc.severity, inc.summary);
    else if (window.Notification && Notification.permission === 'granted') new Notification('AI Guardian', { body: inc.summary });
    if (typeof tab !== 'undefined' && tab === 'guardian' && window.render) render();
  }

  // ---------- Wrap POS functions (function declarations are global, so these replace the originals for the app)
  var origStart = window.start;
  window.start = function () {
    var r = origStart.apply(this, arguments);
    try { onStart(); } catch (e) { console.warn('[AMH start]', e); }
    return r;
  };

  var origLock = window.lock;
  window.lock = function () {
    // Request headers are built synchronously, so the outbox flush and the logout carry the current CSRF token.
    if (S.csrf && !FILE) {
      flush();
      api('/api/auth/logout', 'POST', {}).catch(function () {});
    }
    dropSession();
    window.amhAuth = {};
    return origLock.apply(this, arguments);
  };

  var origMkUser = window.mkUser;
  window.mkUser = async function (n, r, pin) {
    var u = await origMkUser.apply(this, arguments);
    // An owner who creates or re-keys an account registers its verifier on the server right away.
    if (S.csrf && S.user && S.user.role === 'owner' && window.amhAuth && amhAuth[n]) {
      api('/api/auth/enroll', 'POST', { username: n, role: serverRole(r), authKey: b64(amhAuth[n]) }).catch(function (e) {
        S.lastError = 'Account is not on the server yet: ' + friendly(e);
        refreshStatus();
      });
    }
    return u;
  };

  // ---------- Biometric (WebAuthn + PRF). The DEK is wrapped with keys derived from the PRF output.
  function credToJSON(c) {
    var r = c.response;
    var o = { id: c.id, rawId: bytesToB64u(c.rawId), type: c.type, clientExtensionResults: {}, response: {} };
    if (c.authenticatorAttachment) o.authenticatorAttachment = c.authenticatorAttachment;
    o.response.clientDataJSON = bytesToB64u(r.clientDataJSON);
    if (r.attestationObject) {
      o.response.attestationObject = bytesToB64u(r.attestationObject);
      o.response.transports = typeof r.getTransports === 'function' ? r.getTransports() : [];
    } else {
      o.response.authenticatorData = bytesToB64u(r.authenticatorData);
      o.response.signature = bytesToB64u(r.signature);
      if (r.userHandle) o.response.userHandle = bytesToB64u(r.userHandle);
    }
    return o;
  }
  function prfFirst(results) {
    var p = results && results.prf;
    return p && p.results && p.results.first ? p.results.first : null;
  }
  async function bioKeys(first, salt) {
    var base = await cr.importKey('raw', first, 'HKDF', false, ['deriveKey']);
    var derive = function (info) {
      return cr.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: E.encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    };
    return { dek: await derive('amh-bio-dek'), auth: await derive('amh-bio-auth') };
  }
  function bioSupported() {
    return !!(window.PublicKeyCredential && navigator.credentials && window.crypto && crypto.subtle);
  }
  AMH.bioSupported = bioSupported;

  AMH.bioRegister = async function () {
    if (FILE) throw new Error(friendly());
    if (!bioSupported()) throw new Error('This browser does not support fingerprint or face sign-in.');
    if (!S.csrf || !S.user || typeof me === 'undefined' || !me || S.user.username !== me.n) throw new Error('Connect to the shop server first: sign out and sign in again.');
    var key = window.amhAuth && amhAuth[me.n];
    if (!key) throw new Error('Sign in again, then set up biometric sign-in.');
    var salt = crypto.getRandomValues(new Uint8Array(32));
    var opts = await api('/api/webauthn/register/options', 'POST', {});
    var cred = await navigator.credentials.create({
      publicKey: {
        challenge: b64uToBytes(opts.challenge),
        rp: opts.rp,
        user: { id: b64uToBytes(opts.user.id), name: opts.user.name, displayName: opts.user.displayName },
        pubKeyCredParams: opts.pubKeyCredParams,
        timeout: opts.timeout || 60000,
        attestation: 'none',
        excludeCredentials: (opts.excludeCredentials || []).map(function (c) { return { type: 'public-key', id: b64uToBytes(c.id) }; }),
        authenticatorSelection: opts.authenticatorSelection,
        extensions: { prf: { eval: { first: salt } } },
      },
    });
    var first = prfFirst(cred.getClientExtensionResults());
    if (!first) {
      var a = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ type: 'public-key', id: cred.rawId }],
          userVerification: 'required',
          timeout: 60000,
          extensions: { prf: { eval: { first: salt } } },
        },
      });
      first = prfFirst(a.getClientExtensionResults());
    }
    if (!first) throw new Error('This device cannot unlock the vault with a fingerprint or face. Use your password here, or try Windows Hello, Touch ID or Android.');
    var keys = await bioKeys(first, salt);
    await api('/api/webauthn/register/verify', 'POST', credToJSON(cred));
    var user = V.users.find(function (x) { return x.n === me.n; });
    user.bio = { cid: cred.id, salt: b64(salt), w: await seal(keys.dek, raw), aw: await seal(keys.auth, key), created: Date.now() };
    await save();
    return { credentialId: cred.id };
  };

  AMH.bioRemove = async function () {
    var user = V.users.find(function (x) { return x.n === me.n; });
    if (!user || !user.bio) return;
    var cid = user.bio.cid;
    delete user.bio;
    await save();
    if (S.csrf) api('/api/webauthn/credentials/' + encodeURIComponent(cid), 'DELETE').catch(function () {});
  };

  AMH.bioHas = function (username) {
    var u = (typeof V !== 'undefined' && V && V.users) ? V.users.find(function (x) { return x.n === username; }) : null;
    return !!(u && u.bio);
  };

  AMH.bioLogin = async function (username) {
    if (FILE) throw new Error(friendly());
    if (!bioSupported()) throw new Error('This browser does not support fingerprint or face sign-in.');
    var u = V.users.find(function (x) { return x.n === username; });
    if (!u || !u.bio) throw new Error('Biometric sign-in is not set up for ' + username + ' on this device. Sign in with the password once, then turn it on in Biometric Sign-in.');
    var opts = await api('/api/webauthn/login/options', 'POST', { username: username });
    var salt = ub(u.bio.salt);
    var assertion = await navigator.credentials.get({
      publicKey: {
        challenge: b64uToBytes(opts.challenge),
        rpId: opts.rpId,
        allowCredentials: [{ type: 'public-key', id: b64uToBytes(u.bio.cid) }],
        userVerification: 'required',
        timeout: 60000,
        extensions: { prf: { eval: { first: salt } } },
      },
    });
    var first = prfFirst(assertion.getClientExtensionResults());
    if (!first) throw new Error('The fingerprint or face did not return the vault key. Sign in with the password.');
    var keys = await bioKeys(first, salt);
    var dekRaw, authKey;
    try {
      dekRaw = await unseal(keys.dek, u.bio.w);
      authKey = await unseal(keys.auth, u.bio.aw);
    } catch (e) {
      throw new Error('Biometric sign-in does not match this device. Sign in with the password.');
    }
    var r = await api('/api/webauthn/login/verify', 'POST', { username: username, response: credToJSON(assertion) });
    setSession(r);
    return { n: username, raw: dekRaw, authKey: authKey };
  };

  AMH.dropSession = dropSession;
  AMH.session = function () { return S.user ? Object.assign({ csrf: !!S.csrf }, S.user) : null; };
  AMH.lastError = function () { return S.lastError; };

  // Keep the outbox moving when the network comes back.
  window.addEventListener('online', function () { scheduleFlush(200); });
  window.addEventListener('pagehide', function () { flush(); });
  setInterval(function () { if (S.csrf && queued().length) flush(); }, 15000);
})();

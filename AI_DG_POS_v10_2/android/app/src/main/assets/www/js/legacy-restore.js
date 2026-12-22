/*! Legacy restore: POS v9 backup.txt -> this app. Browser global LegacyRestore; also loads under Node for tests.
 *  Nothing is written until the backup has been opened with the password of one of its Owner accounts,
 *  using the same steps sign-in uses (PBKDF2 -> AES-GCM for the account key, then AES-GCM for the shop data).
 *  The format is v9's vault envelope: { v:1, shop, users:[{n,r,s,i,w}], db:{iv,ct}, rec? }.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LegacyRestore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var subtle = globalThis.crypto && globalThis.crypto.subtle;
  var TE = new TextEncoder();
  var TD = new TextDecoder();
  var ITER_FALLBACK = 300000; // v9 accounts created before the iteration bump
  var REQUIRED = ['sales', 'instpay', 'att', 'audit', 'cashclose', 'cpay', 'invoices', 'stock', 'purchases', 'mobiles',
    'usedbuy', 'repairs', 'inst', 'customers', 'returns', 'expenses', 'salary'];
  var ID_LISTS = ['sales', 'stock', 'customers', 'usedbuy', 'expenses', 'purchases', 'repairs', 'mobiles', 'instpay', 'returns', 'inst', 'voided', 'trash'];
  var DEFAULT_CATS = ['Electric bill', 'Shop rent', 'Loan / installment', 'Home expense', 'Salary', 'Shop expense', 'Other'];
  var PREV_KEY = 'hubosPreRestore';
  var STATE_KEY = 'hubosRestoreState';

  function fail(code, message, extra) {
    var r = { ok: false, code: code, message: message };
    if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; });
    return r;
  }
  function ub(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function b64(u) {
    u = new Uint8Array(u);
    var s = '';
    for (var i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
    return btoa(s);
  }
  function validB64(s, min, exact) {
    if (typeof s !== 'string' || !s.length) return false;
    try { var x = ub(s); return x.length >= (min || 1) && (!exact || x.length === exact); } catch (e) { return false; }
  }
  function validSeal(x) { return !!x && typeof x === 'object' && validB64(x.iv, 12, 12) && validB64(x.ct, 16); }
  function sum(list, f) { return (list || []).reduce(function (a, r) { return a + (Number(f(r)) || 0); }, 0); }
  function present(v) { return v !== null && v !== undefined && String(v).length > 0; }

  // Same rules as the v9 app's validDBShape.
  function validDBShape(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
    if (!REQUIRED.every(function (k) { return Array.isArray(d[k]); })) return false;
    if (!Array.isArray(d.cats) || !d.rack || typeof d.rack !== 'object' || Array.isArray(d.rack)) return false;
    if (!['budget', 'rates', 'pay'].every(function (k) { return d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]); })) return false;
    return Number.isFinite(Number(d.seq)) && Number(d.seq) >= 1;
  }

  function parseText(text) {
    var t = String(text === null || text === undefined ? '' : text).trim();
    if (!t) return fail('empty', 'The file is empty.');
    try {
      return { ok: true, vault: JSON.parse(t), text: t };
    } catch (e) {
      return fail('not-json', 'This file is not a POS backup. Choose the backup.txt saved by "Share backup" in the old app.');
    }
  }

  // Same rules as the v9 app's validVaultEnvelope, with a reason for every refusal.
  function validateEnvelope(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('not-a-vault', 'This file is not a POS backup.');
    if (b.v !== 1) return fail('unsupported-version', 'This backup uses format version ' + JSON.stringify(b.v) + '. This app reads version 1.', { version: b.v });
    if (typeof b.shop !== 'string' || !b.shop.trim()) return fail('missing-shop', 'The backup does not contain a shop name.');
    if (!Array.isArray(b.users) || !b.users.length) return fail('no-users', 'The backup does not contain any accounts.');
    if (!validSeal(b.db)) return fail('damaged-database', 'The shop data in the backup is damaged (its encryption envelope is invalid).');
    var owners = [];
    for (var i = 0; i < b.users.length; i++) {
      var u = b.users[i];
      if (!u || typeof u.n !== 'string' || !u.n.trim() || ['owner', 'staff'].indexOf(u.r) < 0 || !validB64(u.s, 16, 16) || !validSeal(u.w)) {
        return fail('damaged-account', 'Account record ' + (i + 1) + ' in the backup is damaged.', { index: i });
      }
      if (u.r === 'owner') owners.push(u.n);
    }
    if (!owners.length) return fail('no-owner', 'The backup does not contain an Owner account.');
    if (b.rec !== undefined && b.rec !== null && (!validB64(b.rec.s, 16, 16) || !validSeal(b.rec.w))) {
      return fail('damaged-recovery-record', 'The recovery record in the backup is damaged.');
    }
    return { ok: true, owners: owners };
  }

  // Opens the account's wrapped data key with its password (the same derivation as sign-in).
  async function unwrapDek(vault, password, index) {
    var u = vault.users[index];
    var base = await subtle.importKey('raw', TE.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
    var bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', salt: ub(u.s), iterations: u.i || ITER_FALLBACK, hash: 'SHA-256' }, base, 256));
    var kek = await subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    try {
      return { ok: true, raw: new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: ub(u.w.iv) }, kek, ub(u.w.ct))) };
    } catch (e) {
      return fail('wrong-password', 'That password does not open this backup. Use the password of an Owner account from the old app.');
    }
  }

  async function openDatabase(vault, raw) {
    var dek = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    var bytes;
    try {
      bytes = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: ub(vault.db.iv) }, dek, ub(vault.db.ct)));
    } catch (e) {
      return fail('damaged-database', 'The shop data failed its integrity check. The backup file is damaged or was changed.');
    }
    try {
      return { ok: true, db: JSON.parse(TD.decode(bytes)), dek: dek };
    } catch (e) {
      return fail('damaged-database', 'The shop data is not readable after decryption.');
    }
  }

  // Re-seals the shop data with the same data key. Used only when the data needed a migration.
  async function reseal(vault, dek, db) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: iv }, dek, TE.encode(JSON.stringify(db))));
    return JSON.stringify(Object.assign({}, vault, { db: { iv: b64(iv), ct: b64(ct) } }));
  }

  // Fills collections and settings that an older v9 build did not have. Existing values are never changed.
  function normalizeDb(db) {
    var changes = [];
    REQUIRED.forEach(function (k) {
      if (!Array.isArray(db[k])) { db[k] = []; changes.push('added empty list "' + k + '" (not in this backup)'); }
    });
    if (!Array.isArray(db.cats)) { db.cats = DEFAULT_CATS.slice(); changes.push('added the default expense categories (not in this backup)'); }
    if (!db.rack || typeof db.rack !== 'object' || Array.isArray(db.rack)) { db.rack = {}; changes.push('added an empty shelf map (not in this backup)'); }
    ['budget', 'rates', 'pay'].forEach(function (k) {
      if (!db[k] || typeof db[k] !== 'object' || Array.isArray(db[k])) { db[k] = {}; changes.push('added empty "' + k + '" settings (not in this backup)'); }
    });
    if (!Number.isFinite(Number(db.seq)) || Number(db.seq) < 1) {
      var max = 0;
      ID_LISTS.forEach(function (k) { (db[k] || []).forEach(function (r) { var n = Number(r && r.id); if (isFinite(n) && n > max) max = n; }); });
      db.seq = max + 1;
      changes.push('rebuilt the record counter from the existing ids (it was missing)');
    }
    return { db: db, changes: changes };
  }

  function suppliersOf(db) {
    var names = {};
    (db.usedbuy || []).forEach(function (r) { var n = String(r.sname || '').trim().toLowerCase(); if (n) names[n] = true; });
    (db.purchases || []).forEach(function (r) { var n = String(r.sup || '').trim().toLowerCase(); if (n) names[n] = true; });
    return Object.keys(names).length;
  }

  function summarise(db, vault) {
    return {
      shop: vault.shop,
      employees: vault.users.length,
      owners: vault.users.filter(function (u) { return u.r === 'owner'; }).length,
      products: (db.stock || []).length,
      productUnits: sum(db.stock, function (r) { return r.q; }),
      productCostValue: sum(db.stock, function (r) { return (Number(r.q) || 0) * (Number(r.c) || 0); }),
      productSaleValue: sum(db.stock, function (r) { return (Number(r.q) || 0) * (Number(r.p) || 0); }),
      customers: (db.customers || []).length,
      suppliers: suppliersOf(db),
      usedPhonePurchases: (db.usedbuy || []).length,
      purchases: (db.purchases || []).length,
      sales: (db.sales || []).length,
      salesTotal: sum(db.sales, function (r) { return r.total; }),
      expenses: (db.expenses || []).length,
      expensesTotal: sum(db.expenses, function (r) { return r.amt; }),
      paperMm: db.paper || 80,
      seq: db.seq
    };
  }

  // Repeated record ids are reported, never silently removed.
  function duplicates(db) {
    var out = {};
    ID_LISTS.forEach(function (k) {
      var seen = {}, dups = [];
      (db[k] || []).forEach(function (r) {
        if (!r || r.id === undefined || r.id === null) return;
        var key = String(r.id);
        if (seen[key]) { if (dups.indexOf(key) < 0) dups.push(key); } else seen[key] = true;
      });
      if (dups.length) out[k] = dups;
    });
    return out;
  }

  // Reads a backup and checks everything without writing anything. Returns the summary and the text to store.
  async function plan(currentText, backupText, password) {
    if (!subtle) return fail('no-crypto', 'This browser cannot open the backup (WebCrypto is unavailable).');
    if (present(currentText) && String(currentText).trim()) {
      return fail('device-has-data', 'This device already has shop data. Restore from a backup is offered only on a new install, so existing data is never replaced.');
    }
    var parsed = parseText(backupText);
    if (!parsed.ok) return parsed;
    var env = validateEnvelope(parsed.vault);
    if (!env.ok) return env;
    var index = parsed.vault.users.findIndex(function (u) { return u.r === 'owner'; });
    var unwrapped = await unwrapDek(parsed.vault, password, index);
    if (!unwrapped.ok) return unwrapped;
    var opened = await openDatabase(parsed.vault, unwrapped.raw);
    if (!opened.ok) return opened;
    var norm = normalizeDb(opened.db);
    if (!validDBShape(norm.db)) return fail('invalid-database', 'The shop data is missing parts that cannot be rebuilt safely.');
    var text = norm.changes.length ? await reseal(parsed.vault, opened.dek, norm.db) : parsed.text;
    return {
      ok: true,
      owner: parsed.vault.users[index].n,
      summary: summarise(norm.db, parsed.vault),
      duplicates: duplicates(norm.db),
      changes: norm.changes,
      text: text
    };
  }

  async function flushOf(storage) {
    if (typeof storage.flush === 'function') await storage.flush();
  }

  // Writes the restored vault in three durable steps, and puts the previous vault back if any step fails.
  async function commit(storage, newText, previousText) {
    var prev = present(previousText) ? String(previousText) : '';
    try {
      storage.set(PREV_KEY, prev);
      storage.set(STATE_KEY, 'writing');
      await flushOf(storage);
      storage.set('vault', String(newText));
      await flushOf(storage);
      if (storage.get('vault') !== String(newText)) throw new Error('read-back did not match');
      storage.set(STATE_KEY, 'done');
      await flushOf(storage);
      return { ok: true };
    } catch (err) {
      try {
        storage.set('vault', prev);
        storage.set(STATE_KEY, 'rolled-back');
        await flushOf(storage);
      } catch (e2) { /* recoverInterrupted() repeats this on the next start */ }
      return fail('restore-failed', 'The restore did not finish. Your previous data was kept. Try again.', { detail: String(err && err.message ? err.message : err) });
    }
  }

  // Called before the app starts. A restore that was interrupted (state still "writing") is rolled back.
  async function recoverInterrupted(storage) {
    if (storage.get(STATE_KEY) !== 'writing') return { recovered: false };
    var prev = storage.get(PREV_KEY);
    storage.set('vault', present(prev) ? String(prev) : '');
    storage.set(STATE_KEY, 'rolled-back');
    await flushOf(storage);
    return { recovered: true, message: 'A restore was interrupted, so your previous data was put back. Restore the backup again if you still need it.' };
  }

  return {
    parseText: parseText,
    validateEnvelope: validateEnvelope,
    validDBShape: validDBShape,
    normalizeDb: normalizeDb,
    summarise: summarise,
    duplicates: duplicates,
    plan: plan,
    commit: commit,
    recoverInterrupted: recoverInterrupted,
    KEYS: { previous: PREV_KEY, state: STATE_KEY },
    _test: { unwrapDek: unwrapDek, openDatabase: openDatabase, reseal: reseal }
  };
});

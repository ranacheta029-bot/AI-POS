/*! AI DG POS v10.2 central stock bridge. Local POS IDs are mapped to server UUIDs; stock writes are idempotent. */
(function () {
  'use strict';
  var A = window.AMH;
  if (!A) return;
  var MAP_KEY = 'amh_central_product_map_v1';
  var QUEUE_KEY = 'amh_central_stock_queue_v1';
  var MODE_KEY = 'amh_central_stock_enabled_v1';
  var C = A.cache;
  function read(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } }
  function map() { return read(MAP_KEY, {}); }
  function queue() { return read(QUEUE_KEY, []); }
  function owner() { return typeof me !== 'undefined' && me && me.r === 'owner'; }
  function signed() { return !!(A.state && A.state.user && A.state.csrf); }
  function norm(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
  function key() { return 'pos-' + A.deviceId + '-' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : String(Date.now()) + Math.random().toString(36).slice(2)); }
  function localProduct(id) { return (DB.stock || []).find(function (x) { return String(x.id) === String(id); }); }
  function findServer(local, products) {
    var barcode = String(local.bar || '').trim();
    if (barcode) { var b = products.filter(function (p) { return p.barcode && p.barcode === barcode; }); if (b.length === 1) return b[0]; }
    var n = norm((local.brand ? local.brand + ' ' : '') + local.n);
    var matches = products.filter(function (p) { return norm(p.name) === n || norm(p.name) === norm(local.n); });
    return matches.length === 1 ? matches[0] : null;
  }
  function ambiguousServerMatch(local, products) {
    var barcode = String(local.bar || '').trim();
    if (barcode && products.filter(function (p) { return p.barcode && p.barcode === barcode; }).length > 1) return true;
    var n = norm((local.brand ? local.brand + ' ' : '') + local.n);
    return products.filter(function (p) { return norm(p.name) === n || norm(p.name) === norm(local.n); }).length > 1;
  }
  function snapshot() { return A.api('/api/stock/snapshot').then(function (r) { return r.products || []; }); }
  function resolveProduct(local, products, allowCreate) {
    var m = map(), existing = m[String(local.id)];
    if (existing) {
      var byId = products.find(function (p) { return p.id === existing; });
      if (byId) return Promise.resolve(byId);
      if (!products.length) return Promise.resolve({ id: existing, name: local.n, qty: Number(local.q) || 0 });
      delete m[String(local.id)]; write(MAP_KEY, m);
    }
    if (ambiguousServerMatch(local, products)) return Promise.reject(new Error('More than one central product matches this item. The Owner must resolve the duplicate names/barcodes before syncing.'));
    var found = findServer(local, products);
    if (found) { m[String(local.id)] = found.id; write(MAP_KEY, m); return Promise.resolve(found); }
    if (!allowCreate || !owner()) return Promise.reject(new Error('Product is not mapped to central stock. Ask the Owner to sync the product catalogue first.'));
    return A.api('/api/stock/products', 'POST', {
      name: String((local.brand ? local.brand + ' ' : '') + local.n).slice(0, 120),
      barcode: /^[A-Za-z0-9-]{4,32}$/.test(String(local.bar || '')) ? String(local.bar) : undefined,
      salePrice: Math.max(0, Number(local.p) || 0), costPrice: Math.max(0, Number(local.c) || 0),
      openingQty: Math.max(0, Math.floor(Number(local.q) || 0))
    }).then(function (r) {
      var p = { id: r.id, name: String((local.brand ? local.brand + ' ' : '') + local.n), barcode: local.bar || null, salePrice: Number(local.p) || 0, costPrice: Number(local.c) || 0, qty: Number(r.openingQty) || 0, version: 1 };
      m[String(local.id)] = p.id; write(MAP_KEY, m); products.push(p); return p;
    });
  }
  function enqueue(tx) {
    var q = queue();
    if (q.some(function (x) { return x.tx && x.tx.idempotencyKey === tx.idempotencyKey; })) return;
    if (q.length >= 5000) throw new Error('Central stock queue is full. Connect and sync before making more sales.');
    q.push({ tx: tx, state: 'pending', queuedAt: Date.now(), error: '' });
    if (!write(QUEUE_KEY, q)) throw new Error('Could not save the offline stock queue. Free device storage and retry.');
  }
  function send(tx) {
    return A.api('/api/stock/transactions', 'POST', tx).then(function (r) {
      if (r.status === 'rejected' || r.status === 'rejected-duplicate') throw new Error('Central stock rejected this transaction. Check available stock and ask the Owner.');
      return r;
    });
  }
  function commit(kind, localLines, reason) {
    if (!A.centralEnabled) return Promise.resolve({ status: 'local-only' });
    var products = [];
    var getProducts = signed() ? snapshot().catch(function () { return []; }) : Promise.resolve([]);
    return getProducts.then(function (snap) {
      products = snap;
      return Promise.all(localLines.map(function (line) {
        var local = line.local || localProduct(line.id);
        if (!local) throw new Error('A local product disappeared. Refresh the screen and retry.');
        return resolveProduct(local, products, kind === 'purchase').then(function (p) { return { productId: p.id, qty: Math.abs(Number(line.q) || 0) }; });
      }));
    }).then(function (lines) {
      var tx = { kind: kind, idempotencyKey: key(), lines: lines };
      if (reason) tx.reason = reason;
      if (!signed() || !navigator.onLine) {
        enqueue(tx);
        A.state.lastError = 'Central stock transaction queued on this device; it is not yet confirmed by the shop server.';
        if (A.refreshStatus) A.refreshStatus();
        return { status: 'queued' };
      }
      return send(tx).then(function (r) { if (A.refreshStatus) A.refreshStatus(); return r; });
    });
  }
  A.centralEnabled = localStorage.getItem(MODE_KEY) === '1';
  A.stockSale = function (cart) { return commit('sale', cart); };
  A.stockPurchase = function (lines) { if (lines.some(function (l) { return l.cat === 'Mobile phones'; })) return Promise.reject(new Error('IMEI handset purchases are not yet part of the central ledger. Disable central mode before saving this invoice.')); var mapped = lines.map(function (l) { var local = (DB.stock || []).find(function (x) { return norm(x.n) === norm(l.n) && norm(x.brand) === norm(l.brand); }); if (!local) local = { id: 'draft-' + encodeURIComponent(norm((l.brand || '') + ' ' + l.n)).slice(0, 48), n: l.n, brand: l.brand || '', bar: '', q: 0, c: l.c, p: l.p }; return { id: local.id, q: l.q, local: local }; }); return commit('purchase', mapped); };
  A.stockQueueCount = function () { return queue().filter(function (x) { return x.state === 'pending'; }).length; };
  A.stockRejectedCount = function () { return queue().filter(function (x) { return x.state === 'rejected'; }).length; };
  A.flushStockQueue = function () {
    if (!signed() || !navigator.onLine) return Promise.resolve();
    var q = queue();
    var chain = Promise.resolve();
    q.forEach(function (entry) {
      if (entry.state !== 'pending') return;
      chain = chain.then(function () {
        return send(entry.tx).then(function () {
          var cur = queue().filter(function (x) { return x.tx.idempotencyKey !== entry.tx.idempotencyKey; });
          write(QUEUE_KEY, cur);
        }).catch(function (e) {
          var cur = queue();
          cur.forEach(function (x) { if (x.tx.idempotencyKey === entry.tx.idempotencyKey) { x.state = e.status === 409 || e.status === 403 ? 'rejected' : 'pending'; x.error = String(e.message || 'Sync failed').slice(0, 180); } });
          write(QUEUE_KEY, cur);
        });
      });
    });
    return chain.then(function () { if (A.refreshStatus) A.refreshStatus(); if (window.render && typeof tab !== 'undefined' && tab === 'centralstock') render(); });
  };
  window.addEventListener('online', function () { A.flushStockQueue(); });
  setInterval(function () { A.flushStockQueue(); }, 15000);

  A.centralStockSyncCatalog = function () {
    if (!owner() || !signed()) return Promise.reject(new Error('Owner must sign in to the shop server first.'));
    return snapshot().then(function (products) {
      var items = DB.stock || [], made = 0, matched = 0, chain = Promise.resolve();
      items.forEach(function (local) {
        chain = chain.then(function () {
          var m = map(), has = m[String(local.id)] && products.some(function (p) { return p.id === m[String(local.id)]; });
          if (has) { matched++; return; }
          var before = products.length;
          return resolveProduct(local, products, true).then(function () { if (products.length > before) made++; else matched++; });
        });
      });
      return chain.then(function () { return { created: made, matched: matched, products: products.length }; });
    });
  };
  A.centralStockRefresh = function () {
    if (C.centralstockBusy) return Promise.resolve(C.centralstock || {});
    C.centralstockBusy = true;
    if (!signed()) { C.centralstockBusy = false; return Promise.reject(new Error('Sign in to the shop server first.')); }
    if (!signed()) return Promise.reject(new Error('Sign in to the shop server first.'));
    return Promise.all([snapshot(), A.api('/api/stock/devices'), A.api('/api/stock/transactions?limit=100')]).then(function (r) {
      C.centralstock = { products: r[0], devices: r[1].devices || [], transactions: r[2].transactions || [], pending: A.stockQueueCount(), rejected: A.stockRejectedCount(), loadedAt: Date.now() };
      C.centralstockBusy = false; return C.centralstock;
    }, function (e) { C.centralstockBusy = false; throw e; });
  };
  A.centralStockApproveThis = function () {
    if (!owner()) return Promise.reject(new Error('Owner access is required.'));
    var name = (prompt('Name this terminal (e.g. Owner Counter):') || '').trim();
    if (!name) return Promise.resolve();
    return A.api('/api/stock/devices', 'POST', { id: A.deviceId, name: name });
  };
  A.centralStockRevoke = function (id) { if (!owner()) return Promise.reject(new Error('Owner access is required.')); return A.api('/api/stock/devices/' + encodeURIComponent(id) + '/revoke', 'POST', {}); };
  A.centralStockToggle = function (on) { if (!owner()) return; A.centralEnabled = !!on; localStorage.setItem(MODE_KEY, on ? '1' : '0'); if (window.render) render(); };
  A.centralStockView = function () {
    if (!owner()) return '<h2>Central Stock</h2><div class=notice>Only the Owner can manage central stock.</div>';
    if (!C.centralstockBusy && (!C.centralstock || !C.centralstock.loadedAt || Date.now() - C.centralstock.loadedAt > 5000)) A.centralStockRefresh().catch(function (e) { C.centralstock = { error: e.message, loadedAt: Date.now() }; if (window.render && tab === 'centralstock') render(); });
    var d = C.centralstock || {};
    var rows = (d.products || []).map(function (p) { return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.barcode || '—') + '</td><td>' + p.qty + '</td><td>' + rs(p.salePrice) + '</td></tr>'; }).join('') || '<tr><td colspan=4 class=muted>No central products loaded.</td></tr>';
    var dev = (d.devices || []).map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td><code>' + esc(x.id) + '</code></td><td>' + (x.revoked ? 'Revoked' : 'Approved') + '</td><td>' + (x.revoked ? '' : '<a onclick="AMH.centralStockRevoke(\'' + esc(x.id) + '\').then(()=>{AMH.centralStockRefresh().then(render)}).catch(e=>msg(e.message))">Revoke</a>') + '</td></tr>'; }).join('') || '<tr><td colspan=4 class=muted>No approved terminals.</td></tr>';
    var tx = (d.transactions || []).map(function (x) { return '<tr><td>' + esc(x.kind) + '</td><td>' + esc(x.status) + '</td><td>' + esc(x.actor) + '</td><td>' + esc(new Date(x.createdAt).toLocaleString()) + '</td></tr>'; }).join('') || '<tr><td colspan=4 class=muted>No central transactions.</td></tr>';
    var q = queue();
    var qrows = q.map(function (x) { return '<tr><td>' + esc(x.tx.kind) + '</td><td>' + esc(x.state) + '</td><td>' + esc(x.error || '—') + '</td></tr>'; }).join('') || '<tr><td colspan=3 class=muted>Queue empty.</td></tr>';
    return '<h2>🌐 Central Stock</h2><div class=notice>Central stock mode updates accessories sales and supplier invoices through the shop server. When offline, transactions are queued and shown below; a queued sale is not yet confirmed by the server. Mobile handset IMEI inventory is not integrated into this ledger yet.</div>' +
      '<div class=card><h3>Mode</h3><p>' + (A.centralEnabled ? '<b>Enabled</b>' : '<b>Disabled (this terminal uses local stock)</b>') + '</p><button class=pri onclick="AMH.centralStockToggle(' + (!A.centralEnabled) + ')">' + (A.centralEnabled ? 'Disable central mode' : 'Enable central mode') + '</button> <button class=secondary onclick="AMH.centralStockApproveThis().then(()=>AMH.centralStockRefresh().then(render)).then(()=>msg(\'Terminal approved.\')).catch(e=>msg(e.message))">Approve this terminal</button> <button class=secondary onclick="AMH.centralStockSyncCatalog().then(r=>{msg(\'Catalogue synced: \'+r.created+\' new, \'+r.matched+\' matched.\');AMH.centralStockRefresh().then(render)}).catch(e=>msg(e.message))">Sync local catalogue (Owner)</button> <button class=secondary onclick="AMH.flushStockQueue().then(()=>AMH.centralStockRefresh().then(render))">Sync pending queue</button></div>' +
      (d.error ? '<div class=notice>' + esc(d.error) + '</div>' : '') +
      '<div class=card><h3>Summary</h3><p>Products: ' + ((d.products || []).length) + ' · Pending: ' + A.stockQueueCount() + ' · Rejected: ' + A.stockRejectedCount() + '</p></div>' +
      '<div class=card><h3>Central products</h3><table><tr><th>Product</th><th>Barcode</th><th>Qty</th><th>Sale price</th></tr>' + rows + '</table></div>' +
      '<div class=card><h3>Approved terminals</h3><table><tr><th>Name</th><th>ID</th><th>Status</th><th>Action</th></tr>' + dev + '</table></div>' +
      '<div class=card><h3>Recent central transactions</h3><table><tr><th>Type</th><th>Status</th><th>By</th><th>Time</th></tr>' + tx + '</table></div>' +
      '<div class=card><h3>Offline queue</h3><table><tr><th>Type</th><th>Status</th><th>Details</th></tr>' + qrows + '</table></div>';
  };
  try { OWNK.add('centralstock'); var g = GL.find(function (x) { return x[0] === 'Owner Workspace'; }); if (g && !g[1].some(function (x) { return x[0] === 'centralstock'; })) g[1].push(['centralstock', '🌐', 'Central Stock', 1]); P.centralstock = A.centralStockView; } catch (_) { /* POS navigation not ready */ }
  if (window.render) { var oldRender = window.render; window.render = function () { var r = oldRender.apply(this, arguments); if (A.refreshStatus) A.refreshStatus(); return r; }; }
  if (A.refreshStatus) A.refreshStatus();
})();

/*! AI DG POS bridge (UI). Adds pages and actions using the POS design classes. Loaded after bridge-core.js. */
(function () {
  'use strict';
  var AMH = window.AMH;
  if (!AMH) return;
  var FILE = AMH.isFile;
  var C = AMH.cache;
  var A = AMH.api;
  var OUR = { gmail: 1, guardian: 1, serverbk: 1, bio: 1 };
  var PATHS = {
    gmail: '/api/gmail/status',
    guardian: '/api/guardian/status',
    incidents: '/api/guardian/incidents',
    backups: '/api/backups',
    creds: '/api/webauthn/credentials',
  };

  function fail(e) { msg(AMH.friendly(e) || 'Something went wrong.'); }
  function isOwner() { return typeof me !== 'undefined' && !!me && me.r === 'owner'; }
  function current() { return typeof tab !== 'undefined' ? tab : ''; }
  function pkt(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' PKT';
    } catch (e) { return String(iso); }
  }
  function pktMs(ms) { return pkt(new Date(Number(ms) || 0).toISOString()); }
  function yesterdayPKT() {
    var d = new Date(Date.now() + 5 * 3600e3);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  function splitEmails(text) { return String(text || '').split(/[\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean); }
  function reRender() { if (OUR[current()] && window.render) render(); }

  function ensure(key) {
    if (C[key] || C[key + '$busy']) return;
    if (FILE) { C[key] = { error: 'Open the app from the desktop app or http://localhost to use server features. The POS itself works offline.' }; return; }
    C[key + '$busy'] = true;
    A(PATHS[key]).then(function (d) { C[key] = d; }, function (e) { C[key] = { error: AMH.friendly(e) }; })
      .then(function () { C[key + '$busy'] = false; reRender(); });
  }
  function reload(key) {
    delete C[key];
    ensure(key);
  }
  AMH.reload = reload;

  function scriptOnce(src, test) {
    if (test()) return Promise.resolve();
    return new Promise(function (ok, bad) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { ok(); };
      s.onerror = function () { bad(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  // ---------- Gmail Reports (owner)
  AMH.gmailAction = function (action, arg) {
    var p;
    if (action === 'connect') {
      p = A('/api/gmail/oauth/start').then(function (r) {
        openUrl(r.url);
        msg('Finish the Google sign-in in the browser window, then come back here.');
      });
    } else if (action === 'save') {
      var box = document.getElementById('gm-rcp');
      p = A('/api/gmail/recipients', 'PUT', { recipients: splitEmails(box && box.value) }).then(function () { msg('Recipients saved.'); });
    } else if (action === 'enable') {
      p = A('/api/gmail/enabled', 'PUT', { enabled: !!arg }).then(function () { msg(arg ? 'Daily report is on (05:00 PKT).' : 'Daily report is off.'); });
    } else if (action === 'test') {
      p = A('/api/gmail/test', 'POST', {}).then(function () { msg('Test email sent. Check the inbox.'); });
    } else if (action === 'send') {
      var day = document.getElementById('gm-day');
      p = A('/api/gmail/send-report', 'POST', { day: day && day.value ? day.value : undefined }).then(function (r) {
        msg('Report sent for ' + r.day + ' (' + r.alerts + ' Guardian alerts that day).');
      });
    } else if (action === 'disconnect') {
      p = A('/api/gmail/disconnect', 'POST', {}).then(function () { msg('Gmail disconnected.'); });
    } else {
      return;
    }
    p.catch(fail).then(function () { reload('gmail'); });
  };

  P.gmail = function () {
    ensure('gmail');
    var d = C.gmail;
    var head = '<h2>✉ Gmail Reports</h2>';
    if (!d) return head + '<div class=card><p class=muted>Loading…</p></div>';
    if (d.error) return head + '<div class=notice>' + esc(d.error) + '</div>';
    var rec = (d.recipients || []).join(', ');
    var owner = isOwner();
    var rows = (d.recent || []).map(function (r) {
      var badge = r.status === 'sent' ? '<span class="badge ok">Sent</span>' : '<span class="badge out">' + esc(r.status) + '</span>';
      return '<tr><td>' + esc(r.report_day || '—') + '</td><td>' + esc(r.kind) + '</td><td>' + badge + '</td><td>' + esc(r.attempts) + '</td><td>' + esc(r.last_error || '') + '</td><td>' + esc(pktMs(r.created_at)) + '</td></tr>';
    }).join('') || '<tr><td colspan=6 class=muted>No emails yet.</td></tr>';
    var problem = d.lastError ? '<div class=notice style="background:#fff0f0;border-color:#ffd9dc;color:#c43d4b">Last problem: ' + esc(d.lastError) + '</div>' : '';
    return head +
      '<div class=notice>Every day at <b>05:00 Pakistan time</b> the shop server emails yesterday’s <b>Sales and Purchase report</b> (an HTML summary plus a CSV file). It runs on the server, so it sends even when the POS screen is closed. If the server was off at 05:00, the report goes out as soon as it starts.</div>' +
      '<div class=grid>' +
        '<div class=card><div class=metric-label>Google account</div><div class=metric style="font-size:17px">' + (d.connected ? esc(d.account || 'Connected') : 'Not connected') + '</div></div>' +
        '<div class=card><div class=metric-label>Next report</div><div class=metric style="font-size:16px">' + esc(pkt(d.schedule && d.schedule.nextRunAt)) + '</div></div>' +
        '<div class=card><div class=metric-label>Last report sent</div><div class=metric style="font-size:16px">' + (d.lastSentAt ? esc(pktMs(d.lastSentAt)) : 'None yet') + '</div></div>' +
      '</div>' +
      (owner ?
        '<div class=card><h3>Connection</h3><p class=muted>Sign in with the Gmail account that will send the reports. The app asks only for permission to send email.</p>' +
          '<div class=toolbar><button class=pri onclick="AMH.gmailAction(\'connect\')">' + (d.connected ? 'Reconnect Gmail' : 'Connect Gmail') + '</button>' +
          (d.connected ? ' <button class="secondary" onclick="AMH.gmailAction(\'disconnect\')">Disconnect</button>' : '') + '</div>' + problem + '</div>' +
        '<div class=card><h3>Recipients and schedule</h3>' +
          '<div class=field><label for=gm-rcp>Email addresses (up to 5, separated by commas)</label><input id=gm-rcp value="' + esc(rec) + '" placeholder="owner@example.com"></div>' +
          '<div class=toolbar><button class=small onclick="AMH.gmailAction(\'save\')">Save recipients</button> ' +
          '<label style="font-weight:600"><input type=checkbox style="width:auto" ' + (d.enabled ? 'checked ' : '') + 'onchange="AMH.gmailAction(\'enable\', this.checked)"> Send the daily report at 05:00</label></div></div>' +
        '<div class=card><h3>Send now</h3><div class=toolbar>' +
          '<input id=gm-day type=date value="' + yesterdayPKT() + '" style="width:auto"> ' +
          '<button class=small onclick="AMH.gmailAction(\'send\')">Send this day’s report</button> ' +
          '<button class="small secondary" onclick="AMH.gmailAction(\'test\')">Send test email</button></div></div>'
        : '<div class=notice>Only the Owner can connect Gmail and change recipients.</div>') +
      '<div class=card><h3>Recent emails</h3><table><tr><th>Report day</th><th>Type</th><th>Status</th><th>Tries</th><th>Note</th><th>Sent</th></tr>' + rows + '</table></div>';
  };

  // ---------- AI Guardian (owner)
  AMH.ackIncident = function (id) {
    A('/api/guardian/incidents/' + encodeURIComponent(id) + '/ack', 'POST', {})
      .then(function () { msg('Incident marked as reviewed.'); reload('incidents'); reload('guardian'); })
      .catch(fail);
  };

  P.guardian = function () {
    ensure('guardian');
    ensure('incidents');
    var st = C.guardian, inc = C.incidents;
    var head = '<h2>🛡 AI Guardian</h2>';
    var intro = '<div class=notice>AI Guardian uses an <b>Isolation Forest</b> model, an unsupervised machine-learning method. It learns this shop’s normal pattern from sales, voids, purchases, expenses, price edits, deletes, exports and failed sign-ins. Unusual activity creates an incident with a plain-language reason and an encrypted incident file on the shop server. High-risk incidents are also emailed to the owner.</div>';
    var rules = (typeof guardianFindings === 'function' ? guardianFindings() : []);
    var ruleList = rules.length ? rules.map(function (f) { return '<li>' + esc(f.level) + ': ' + esc(f.msg) + '</li>'; }).join('') : '<li>No rule problems found.</li>';
    var rulesCard = '<div class=card><h3>Hard rules (always on)</h3><p class=muted>Simple checks such as negative stock and sales below cost. They run alongside the AI model.</p><ul>' + ruleList + '</ul></div>';
    if (!st) return head + intro + '<div class=card><p class=muted>Loading…</p></div>' + rulesCard;
    if (st.error) return head + intro + '<div class=notice>' + esc(st.error) + '</div>' + rulesCard;
    var models = Object.keys(st.models || {}).map(function (t) {
      var m = st.models[t];
      var status = m.trained ? '<span class="badge ok">Active</span>' : '<span class="badge">Learning (' + m.samples + ' of 150)</span>';
      var alertAt = m.alertAt == null ? '—' : esc(m.alertAt), highAt = m.highAt == null ? '—' : esc(m.highAt);
      return '<tr><td>' + esc(t.replace(/_/g, ' ')) + '</td><td>' + status + '</td><td>' + m.samples + '</td><td>' + alertAt + '</td><td>' + highAt + '</td><td>' + (m.trainedAt ? esc(pktMs(m.trainedAt)) : '—') + '</td><td>' + (m.lastScore == null ? '—' : esc(m.lastScore)) + '</td></tr>';
    }).join('');
    var incRows = (inc && inc.incidents || []).map(function (i) {
      var action = i.acknowledged ? 'Reviewed' : '<a onclick="AMH.ackIncident(\'' + esc(i.id) + '\')">Mark reviewed</a>';
      return '<tr><td>' + esc(pktMs(i.ts)) + '</td><td><span class="badge' + (i.severity === 'high' ? ' out' : '') + '">' + esc(i.severity) + '</span></td><td>' + esc(String(i.kind).replace(/_/g, ' ')) + '</td><td>' + esc(i.actor || '—') + '</td><td>' + esc(i.summary) + '</td><td>' + action + ' · <a href="/api/guardian/incidents/' + encodeURIComponent(i.id) + '/file" download>File</a></td></tr>';
    }).join('') || '<tr><td colspan=6 class=muted>No incidents. Activity looks normal.</td></tr>';
    var cnt = st.incidents || {};
    return head + intro +
      '<div class=grid>' +
        '<div class=card><div class=metric-label>Open incidents</div><div class=metric>' + (cnt.open || 0) + '</div></div>' +
        '<div class=card><div class=metric-label>High risk, open</div><div class=metric>' + (cnt.openHigh || 0) + '</div></div>' +
        '<div class=card><div class=metric-label>Last 24 hours</div><div class=metric>' + (cnt.last24h || 0) + '</div></div>' +
      '</div>' +
      '<div class=card><h3>Models</h3><p class=muted>' + esc(st.method) + '. Each event type has its own alert level, calibrated on this shop’s normal history and never below the floor of ' + esc(st.thresholds.floorAlert) + '.</p>' +
        '<table><tr><th>Event type</th><th>Status</th><th>Samples</th><th>Alert at</th><th>High risk at</th><th>Last trained</th><th>Last score</th></tr>' + models + '</table></div>' +
      '<div class=card><h3>Incidents</h3><table><tr><th>Time</th><th>Severity</th><th>Type</th><th>Employee</th><th>Reason</th><th>Action</th></tr>' + incRows + '</table></div>' +
      rulesCard;
  };

  // ---------- Encrypted server backups (owner)
  AMH.backupAction = function (action, id) {
    if (action === 'create') {
      A('/api/backups', 'POST', {}).then(function (b) { msg('Encrypted backup created (' + Math.round(b.size / 1024) + ' KB).'); reload('backups'); }).catch(fail);
    } else if (action === 'drill') {
      msg('Running restore drill…');
      A('/api/backups/' + encodeURIComponent(id) + '/drill', 'POST', {}).then(function (r) {
        msg(r.ok ? 'Restore drill passed: the backup opened, passed integrity checks and every row count matched.' : 'Restore drill failed: ' + (r.error || 'row counts or integrity did not match.'));
        reload('backups');
      }).catch(fail);
    } else if (action === 'audit') {
      A('/api/audit/verify').then(function (r) {
        C.audit = r;
        msg(r.ok ? 'Activity log is intact (' + r.count + ' entries).' : 'Activity log was changed at entry ' + r.brokenAt + '.');
        reRender();
      }).catch(fail);
    }
  };

  P.serverbk = function () {
    ensure('backups');
    var head = '<h2>🗄 Encrypted Backups</h2>';
    var note = '<div class=notice>Backups of the shop server database are sealed with AES-256-GCM and checked with a SHA-256 digest. A <b>restore drill</b> opens a backup in a scratch database, checks its integrity and compares row counts. Drills never touch live data. Keep a copy of backup files off this computer.</div>';
    var d = C.backups;
    if (!d) return head + note + '<div class=card><p class=muted>Loading…</p></div>';
    if (d.error) return head + note + '<div class=notice>' + esc(d.error) + '</div>';
    var rows = (d.backups || []).map(function (b) {
      var dr = b.lastDrillResult;
      var drill = dr ? (dr.ok ? '<span class="badge ok">Passed</span> ' + esc(pktMs(dr.at)) : '<span class="badge out">Failed</span> ' + esc(dr.error || 'Row counts or integrity differ')) : 'Not tested yet';
      return '<tr><td>' + esc(b.id) + '</td><td>' + esc(pktMs(b.createdAt)) + '</td><td>' + Math.round(b.size / 1024) + ' KB</td><td>' + esc(Object.keys(b.counts).map(function (k) { return k + ' ' + b.counts[k]; }).join(', ')) + '</td><td>' + drill + '</td><td><a onclick="AMH.backupAction(\'drill\',\'' + esc(b.id) + '\')">Run restore drill</a> · <a href="/api/backups/' + encodeURIComponent(b.id) + '/download">Download</a></td></tr>';
    }).join('') || '<tr><td colspan=6 class=muted>No backups yet.</td></tr>';
    var audit = C.audit ? '<p class=' + (C.audit.ok ? 'muted' : '') + '>' + (C.audit.ok ? 'Activity log intact: ' + C.audit.count + ' entries checked.' : 'Activity log changed at entry ' + C.audit.brokenAt + '. Investigate before relying on it.') + '</p>' : '';
    return head + note +
      '<div class=card><div class=toolbar><button class=pri onclick="AMH.backupAction(\'create\')">Create encrypted backup now</button> <button class="secondary small" onclick="AMH.backupAction(\'audit\')">Verify activity log</button></div>' + audit + '</div>' +
      '<div class=card><table><tr><th>Backup</th><th>Created</th><th>Size</th><th>Rows</th><th>Last drill</th><th>Actions</th></tr>' + rows + '</table></div>';
  };

  // ---------- Biometric sign-in (all roles)
  AMH.bioAction = function (action) {
    if (action === 'setup') {
      askPw(function () {
        AMH.bioRegister().then(function () { msg('Biometric sign-in is on for this device.'); render(); }, fail);
      });
    } else if (action === 'remove') {
      AMH.bioRemove().then(function () { msg('Biometric sign-in is off on this device.'); render(); }, fail);
    }
  };
  AMH.allowEnroll = function () {
    var sel = document.getElementById('bio-staff');
    if (!sel || !sel.value) return;
    A('/api/auth/allow-enroll', 'POST', { username: sel.value })
      .then(function () { msg(sel.value + ' can register this device with the server within 24 hours.'); })
      .catch(fail);
  };

  P.bio = function () {
    ensure('creds');
    var mine = typeof me !== 'undefined' && me ? me.n : '';
    var local = AMH.bioHas(mine);
    var session = AMH.session();
    var serverLine = FILE
      ? '<p class=muted>Open the app from the desktop app or http://localhost to use server features.</p>'
      : session
        ? '<p>Connected to the shop server as <b>' + esc(session.username) + '</b> (' + esc(session.role) + ').</p>'
        : '<p class=muted>Not connected to the shop server. Sales are saved on this device and sync when you sign in again.</p>';
    var creds = (C.creds && C.creds.credentials) || [];
    var credRows = creds.map(function (c) { return '<li>Registered device · added ' + esc(pktMs(c.createdAt)) + (c.lastUsed ? ' · last used ' + esc(pktMs(c.lastUsed)) : '') + '</li>'; }).join('') || '<li>No devices registered on the server yet.</li>';
    var staff = (typeof V !== 'undefined' && V && V.users ? V.users : []).filter(function (u) { return u.n !== mine; });
    var staffOpts = staff.map(function (u) { return '<option>' + esc(u.n) + '</option>'; }).join('');
    return '<h2>🔐 Biometric Sign-in</h2>' +
      '<div class=notice>Sign in with a fingerprint or face instead of typing the password. The check happens on this device (Windows Hello, Touch ID or Android). Biometric data never leaves the device. The password stays as the fallback and is needed once to set this up.</div>' +
      '<div class=card><h3>This device</h3>' +
        '<p>Signed in as <b>' + esc(mine) + '</b>. Status: ' + (local ? '<span class="badge ok">Biometric sign-in is on</span>' : '<span class="badge">Not set up</span>') + '</p>' +
        (AMH.bioSupported() ? '' : '<p class=muted>This browser does not offer biometric sign-in. Use Chrome or Edge on Windows, macOS or Android.</p>') +
        '<div class=toolbar>' + (local ? '<button class="secondary" onclick="AMH.bioAction(\'remove\')">Turn off on this device</button>' : '<button class=pri onclick="AMH.bioAction(\'setup\')">Set up fingerprint or face</button>') + '</div>' +
      '</div>' +
      '<div class=card><h3>Shop server</h3>' + serverLine + '<ul>' + credRows + '</ul>' +
        (isOwner() && staff.length ?
          '<p class=muted>Owner: approve a staff device that was created before this version. The approval lasts 24 hours and works once.</p>' +
          '<div class=toolbar><select id=bio-staff style="width:auto">' + staffOpts + '</select> <button class="small" onclick="AMH.allowEnroll()">Approve this staff device</button></div>'
          : '') +
      '</div>';
  };

  function decorateLogin() {
    var box = document.querySelector('.loginbox');
    if (!box || FILE || !AMH.bioSupported()) return;
    var signIn = Array.prototype.filter.call(box.querySelectorAll('button'), function (b) { return /Sign in/.test(b.textContent); })[0];
    if (!signIn) return;
    var b = document.createElement('button');
    b.id = 'amh-bio-btn';
    b.className = 'secondary';
    b.textContent = '🔐 Sign in with fingerprint or face';
    b.style.display = 'none';
    b.style.marginTop = '8px';
    b.onclick = function () {
      var sel = document.getElementById('un');
      AMH.bioLogin(sel ? sel.value : '').then(function (bio) { return login(bio); }).catch(fail);
    };
    signIn.insertAdjacentElement('afterend', b);
    var sel = document.getElementById('un');
    var toggle = function () { b.style.display = sel && AMH.bioHas(sel.value) ? '' : 'none'; };
    if (sel) sel.addEventListener('change', toggle);
    toggle();
  }
  var origShowLogin = window.showLogin;
  window.showLogin = function () {
    var r = origShowLogin.apply(this, arguments);
    try { decorateLogin(); } catch (e) { /* login still works without the extra button */ }
    return r;
  };

  // ---------- Camera and USB barcode scanning, product lookup
  var scanCtl = null;
  function startCamera(onCode) {
    if (window.BarcodeDetector && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      var det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
      return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (stream) {
        var box = document.getElementById('amh-scan-box');
        var video = document.createElement('video');
        video.setAttribute('playsinline', '');
        video.muted = true;
        video.autoplay = true;
        video.style.cssText = 'width:100%;height:auto;display:block';
        video.srcObject = stream;
        if (box) box.appendChild(video);
        video.play().catch(function () {});
        var done = false;
        var timer = setInterval(function () {
          if (done || video.readyState < 2) return;
          det.detect(video).then(function (codes) {
            if (codes.length && !done) { done = true; onCode(codes[0].rawValue); }
          }).catch(function () {});
        }, 300);
        scanCtl = { stop: function () { done = true; clearInterval(timer); stream.getTracks().forEach(function (t) { t.stop(); }); } };
      });
    }
    return scriptOnce('/vendor/html5-qrcode.min.js', function () { return !!window.Html5Qrcode; }).then(function () {
      if (!window.Html5Qrcode) throw new Error('The scanner did not load.');
      var q = new Html5Qrcode('amh-scan-box');
      return q.start({ facingMode: 'environment' }, { fps: 8, qrbox: { width: 280, height: 150 } }, function (text) {
        onCode(text);
      }, function () {}).then(function () {
        scanCtl = { stop: function () { return q.stop().catch(function () {}); } };
      });
    });
  }
  AMH.scan = function () {
    if (FILE) return msg('Open the app from the desktop app or http://localhost to use the camera. A USB scanner also works in the search box.');
    if (document.getElementById('amh-scan')) return;
    var ov = document.createElement('div');
    ov.id = 'amh-scan';
    ov.style.cssText = 'position:fixed;inset:0;background:#07172dee;z-index:120;display:flex;align-items:center;justify-content:center;padding:16px';
    ov.innerHTML = '<div class=card style="max-width:520px;width:100%"><h3>📷 Scan barcode</h3><p class=muted>Hold the barcode steady inside the frame. The code fills the search box.</p><div id=amh-scan-box style="width:100%;min-height:240px;background:#000;border-radius:12px;overflow:hidden"></div><p id=amh-scan-msg class=muted></p><button class=secondary onclick="AMH.stopScan()">Close</button></div>';
    document.body.appendChild(ov);
    startCamera(function (code) {
      AMH.stopScan();
      var q = document.getElementById('q');
      if (q) { q.value = code; pq(1); }
    }).catch(function (e) {
      var m = document.getElementById('amh-scan-msg');
      if (m) m.textContent = (e && e.message) || 'The camera is not available. Use a USB barcode scanner or type the code.';
    });
  };
  AMH.stopScan = function () {
    if (scanCtl) { try { scanCtl.stop(); } catch (e) { /* ignore */ } scanCtl = null; }
    var ov = document.getElementById('amh-scan');
    if (ov) ov.remove();
  };

  AMH.lookup = function (code) {
    var box = document.getElementById('pres');
    if (!box) return;
    box.innerHTML = '<div class=card><p class=muted>Looking up ' + esc(code) + '…</p></div>';
    A('/api/products/' + encodeURIComponent(code)).then(function (d) {
      if (!d.found) {
        box.innerHTML = '<div class=card><b>No product information found for ' + esc(code) + '.</b><p class=muted>Add the product under Product &amp; Stock with this barcode.</p></div>';
        return;
      }
      var specs = (d.specs || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
      box.innerHTML = '<div class=card><b>' + esc(d.name) + '</b>' + (d.brand ? ' · ' + esc(d.brand) : '') +
        '<p class=muted>' + esc(d.category || '') + (d.quantity ? ' · ' + esc(d.quantity) : '') + ' · Source: ' + esc(d.source || 'lookup') + (d.confidence ? ' · confidence: ' + esc(d.confidence) : '') + '</p>' +
        (specs ? '<ul>' + specs + '</ul>' : '') +
        '<p class=muted>Check the details before you sell. AI-suggested details can be wrong.</p>' +
        '<button class="small" onclick="go(\'stock\')">Add to Product &amp; Stock</button></div>';
    }, function (e) {
      box.innerHTML = '<div class=card><p class=muted>' + esc(AMH.friendly(e)) + '</p></div>';
    });
  };

  function scanCard() {
    return '<div class=card><b>📷 Scan with camera or USB scanner</b><p class=muted>Scan a product label. A USB or Bluetooth scanner types into the search box and presses Enter, which adds the item.</p><button class="small" onclick="AMH.scan()">Scan barcode with camera</button></div>';
  }
  var origPos = P.pos;
  P.pos = function () { return origPos.call(P) + scanCard(); };

  var origPq = window.pq;
  window.pq = function (en) {
    var r = origPq.apply(this, arguments);
    try {
      var q = document.getElementById('q');
      var pres = document.getElementById('pres');
      var code = q ? q.value.trim() : '';
      if (en && code && pres && !pres.innerHTML && /^[A-Za-z0-9-]{4,32}$/.test(code)) AMH.lookup(code);
    } catch (e) { /* lookup is optional */ }
    return r;
  };

  // ---------- Barcode generation and labels (Product & Stock)
  function ensureJsBarcode() { return scriptOnce('/vendor/JsBarcode.all.min.js', function () { return !!window.JsBarcode; }); }
  AMH.genBarcode = function (id) {
    var it = (DB.stock || []).find(function (x) { return x.id == id; });
    if (!it || it.bar) return;
    it.bar = 'AMH' + String(it.id).padStart(6, '0');
    save().then(function () { msg('Barcode ' + it.bar + ' created for ' + it.n + '.'); render(); }).catch(fail);
  };
  AMH.genAllBarcodes = function () {
    var n = 0;
    (DB.stock || []).forEach(function (it) { if (!it.bar) { it.bar = 'AMH' + String(it.id).padStart(6, '0'); n++; } });
    if (!n) return msg('Every product already has a barcode.');
    save().then(function () { msg(n + ' barcodes created.'); render(); }).catch(fail);
  };
  AMH.printLabels = function () {
    var items = (DB.stock || []).filter(function (x) { return x.bar; });
    if (!items.length) return msg('Generate barcodes first.');
    ensureJsBarcode().then(function () {
      var w = DB.paper == 58 ? 54 : DB.paper == 85 ? 80 : 74;
      var html = items.map(function (it) {
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        JsBarcode(svg, String(it.bar), { format: 'CODE128', displayValue: true, fontSize: 12, height: 40, width: 1.5, margin: 0 });
        return '<div class=lb><div class=shop>' + esc(DB.shop || '') + '</div><div class=nm>' + esc(it.n) + '</div>' + svg.outerHTML + '<div class=pr>' + rs(it.p) + '</div></div>';
      }).join('');
      pr('<!doctype html><meta charset=utf-8><title>Labels</title><style>@page{margin:2mm}body{margin:0;font:11px Arial,sans-serif;color:#000}.lb{width:' + w + 'mm;margin:0 auto 4mm;padding:2mm 0;border-bottom:1px dashed #888;text-align:center;page-break-inside:avoid}.shop{font-size:9px;letter-spacing:1px}.nm{font-weight:700;font-size:11px;margin:1mm 0}.pr{font-weight:700;margin-top:1mm}svg{width:' + (w - 4) + 'mm;height:auto}</style>' + html);
    }).catch(fail);
  };
  function labelsCard() {
    var items = DB.stock || [];
    var missing = items.filter(function (x) { return !x.bar; }).length;
    var rows = items.slice(0, 200).map(function (x) {
      return '<tr><td>' + esc(x.n) + '</td><td>' + (x.bar ? '<code>' + esc(x.bar) + '</code>' : '<span class=muted>none</span>') + '</td><td>' + (x.bar ? '' : '<button class="small secondary" onclick="AMH.genBarcode(' + Number(x.id) + ')">Generate</button>') + '</td></tr>';
    }).join('') || '<tr><td colspan=3 class=muted>No products yet.</td></tr>';
    return '<div class=card><h3>🏷 Barcode labels</h3><p class=muted>Every product can have its own barcode. Labels are sized for the receipt paper (' + (DB.paper || 80) + ' mm). Scan them with the camera or a USB scanner.</p>' +
      '<div class=toolbar><button class="small" onclick="AMH.printLabels()">Print labels</button> <button class="small secondary" onclick="AMH.genAllBarcodes()">Generate missing (' + missing + ')</button></div>' +
      '<table><tr><th>Product</th><th>Barcode</th><th></th></tr>' + rows + '</table></div>';
  }
  var origG = window.G;
  window.G = function (k) {
    var html = origG.apply(this, arguments);
    return k === 'stock' && isOwner() ? html + labelsCard() : html;
  };

  // ---------- Navigation: owner pages, staff biometric page, clearer names
  (function () {
    var group = function (name) { return GL.find(function (g) { return g[0] === name; }); };
    GL.forEach(function (g) { g[1].forEach(function (x) { if (x[0] === 'guardian') x[2] = 'AI Guardian'; }); });
    var ow = group('Owner Workspace');
    var adm = group('Administration');
    if (ow) { ow[1].push(['gmail', '✉', 'Gmail Reports', 1]); ow[1].push(['serverbk', '🗄', 'Encrypted Backups', 1]); }
    if (adm) adm[1].push(['bio', '🔐', 'Biometric Sign-in']);
    OWNK.add('gmail');
    OWNK.add('serverbk');
  })();

  // ---------- First run: restore backup.txt from the old POS app. Nothing is written until the password checks out
  // and the Owner has confirmed the numbers (see public/js/legacy-restore.js).
  function legacyStorage() {
    return {
      get: function (k) { return HKV.get(k); },
      set: function (k, v) { HKV.set(k, v); },
      flush: function () { return HKV.flush(); }
    };
  }
  function legacyModal(html) {
    var old = document.getElementById('amh-legacy');
    if (old) old.remove();
    var ov = document.createElement('div');
    ov.id = 'amh-legacy';
    ov.style.cssText = 'position:fixed;inset:0;background:#07172dcc;z-index:130;display:flex;align-items:center;justify-content:center;padding:16px';
    ov.innerHTML = '<div class=card style="max-width:520px;width:100%">' + html + '</div>';
    document.body.appendChild(ov);
    return ov;
  }
  function restoreFromOldApp() {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = '.txt,.json,application/json,text/plain';
    input.onchange = function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { askLegacyPassword(String(reader.result)); };
      reader.readAsText(file);
    };
    input.click();
  }
  function askLegacyPassword(text) {
    var ov = legacyModal('<h3>Open the old backup</h3>' +
      '<p class=muted>Enter the password of an Owner account from the old app. It is used on this device only, to check the backup. Nothing is written yet.</p>' +
      '<div class=field><label for=amh-lg-pw>Owner password</label><input id=amh-lg-pw type=password autocomplete=off></div>' +
      '<div class=toolbar><button class=pri id=amh-lg-go>Check backup</button> <button class=secondary id=amh-lg-cancel>Cancel</button></div>' +
      '<p class=muted id=amh-lg-msg></p>');
    document.getElementById('amh-lg-cancel').onclick = function () { ov.remove(); };
    document.getElementById('amh-lg-go').onclick = function () {
      var status = document.getElementById('amh-lg-msg');
      status.textContent = 'Checking the backup…';
      LegacyRestore.plan(HKV.get('vault') || '', text, document.getElementById('amh-lg-pw').value).then(function (r) {
        if (!r.ok) { status.textContent = r.message; return; }
        confirmLegacy(r);
      }, function (e) { status.textContent = 'The backup could not be checked: ' + e.message; });
    };
  }
  function confirmLegacy(r) {
    var s = r.summary;
    var rows = [
      ['Shop', s.shop],
      ['Accounts', s.employees + ' (' + s.owners + ' Owner)'],
      ['Products', s.products + ' · ' + s.productUnits + ' units'],
      ['Customers', s.customers],
      ['Suppliers (used-phone sellers and purchase suppliers)', s.suppliers],
      ['Used-phone purchases', s.usedPhonePurchases],
      ['Stock purchases', s.purchases],
      ['Sales', s.sales + ' · ' + rs(s.salesTotal)],
      ['Expenses', s.expenses + ' · ' + rs(s.expensesTotal)]
    ].map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td style="text-align:right"><b>' + esc(x[1]) + '</b></td></tr>'; }).join('');
    var dups = Object.keys(r.duplicates || {}).map(function (k) { return k + ': ' + r.duplicates[k].length + ' repeated id'; });
    var notes = (r.changes && r.changes.length) ? '<p class=muted>Older backup: ' + esc(r.changes.join('; ')) + '. Existing records are kept unchanged.</p>' : '';
    var ov = legacyModal('<h3>Restore this backup?</h3>' +
      '<p class=muted>Opened with the Owner account <b>' + esc(r.owner) + '</b>. These are the numbers stored in the backup:</p>' +
      '<table>' + rows + '</table>' +
      (dups.length ? '<p class=muted>Repeated records are kept as they are: ' + esc(dups.join(', ')) + '</p>' : '') +
      notes +
      '<div class=toolbar><button class=pri id=amh-lg-do>Restore and sign in</button> <button class=secondary id=amh-lg-back>Cancel</button></div>' +
      '<p class=muted id=amh-lg-msg></p>');
    document.getElementById('amh-lg-back').onclick = function () { ov.remove(); };
    document.getElementById('amh-lg-do').onclick = function () {
      var status = document.getElementById('amh-lg-msg');
      status.textContent = 'Restoring…';
      LegacyRestore.commit(legacyStorage(), r.text, HKV.get('vault') || '').then(function (out) {
        if (!out.ok) { status.textContent = out.message; return; }
        msg('Backup restored. Sign in with the shop password.');
        setTimeout(function () { location.reload(); }, 800);
      });
    };
  }
  AMH.legacyPlan = function (text, password) { return LegacyRestore.plan(HKV.get('vault') || '', text, password); };
  AMH.legacyCommit = function (plan) { return LegacyRestore.commit(legacyStorage(), plan.text, HKV.get('vault') || ''); };
  if (window.amhRecovered) setTimeout(function () { msg(window.amhRecovered); }, 2500);

  function decorateSetup() {
    var box = document.querySelector('.loginbox');
    if (!box || FILE || document.getElementById('amh-restore-v9')) return;
    if (!document.getElementById('sn') || !document.getElementById('p1')) return; // only on the first-run screen
    var card = document.createElement('div');
    card.id = 'amh-restore-v9';
    card.style.cssText = 'margin-top:14px;padding-top:12px;border-top:1px solid #e3e9f3';
    card.innerHTML = '<p class=muted style="margin:0 0 8px">Moving from the old POS app? Restore its backup instead of starting a new shop.</p>' +
      '<button class=secondary type=button id=amh-restore-btn>📂 Restore backup.txt from the old app</button>';
    box.appendChild(card);
    document.getElementById('amh-restore-btn').onclick = restoreFromOldApp;
  }
  var origShowSetup = window.showSetup;
  if (typeof origShowSetup === 'function') {
    window.showSetup = function () {
      var r = origShowSetup.apply(this, arguments);
      try { decorateSetup(); } catch (e) { /* the restore link is optional */ }
      return r;
    };
  }

  // ---------- Sync status line in the sidebar and desktop-by-default
  AMH.refreshStatus = function () {
    var el = document.getElementById('amh-status');
    if (!el) return;
    var st = AMH.state, n = AMH.queuedCount(), sq = AMH.stockQueueCount ? AMH.stockQueueCount() : 0, sr = AMH.stockRejectedCount ? AMH.stockRejectedCount() : 0;
    var text, color = '#9eb4d4';
    if (AMH.isFile) text = '● Server features off (open the desktop app)';
    else if (st.user) { text = '● Shop server connected · ' + (n ? n + ' events waiting' : 'all synced'); color = '#8fe3b8'; }
    else { text = '● Not signed in to the server · sales saved on this device'; color = '#ffd27a'; }
    if (sq) text += ' · ' + sq + ' stock pending';
    if (sr) text += ' · ' + sr + ' stock rejected';
    if (st.lastError && !st.user) text += ' · ' + st.lastError.slice(0, 90);
    el.style.color = color;
    el.textContent = text;
  };
  function decorateShell() {
    var sb = document.querySelector('.sidebarbottom');
    if (!sb) return;
    if (!document.getElementById('amh-status')) {
      var el = document.createElement('div');
      el.id = 'amh-status';
      el.style.cssText = 'margin-top:10px;font-size:11px;line-height:1.4';
      sb.appendChild(el);
    }
    AMH.refreshStatus();
  }
  var origRender = window.render;
  window.render = function () {
    var r = origRender.apply(this, arguments);
    try { decorateShell(); } catch (e) { /* status line is optional */ }
    return r;
  };
  if (window.Desktop && !localStorage.view) localStorage.view = 'd';
  // The bridge can finish loading after the first-run or sign-in screen is already on display: decorate it now.
  try { decorateSetup(); decorateLogin(); } catch (e) { /* optional */ }
})();

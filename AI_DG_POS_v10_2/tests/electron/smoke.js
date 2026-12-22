'use strict';
// UI smoke test for the desktop app. It runs the real POS page inside Electron (under Xvfb) against the real server,
// drives the same steps a shop person takes, and writes results and screenshots to docs/.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..');
const { startServer } = require(path.join(ROOT, 'tests', 'helpers', 'harness'));

const results = [];
const consoleIssues = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let win = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + String(detail).slice(0, 220) + ']' : ''}`);
}
const js = code => win.webContents.executeJavaScript(code, true);
async function waitFor(code, ms = 15000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await js(code)) return true; } catch (e) { /* page still busy */ }
    await sleep(step);
  }
  return false;
}
async function shot(name) {
  const dir = path.join(ROOT, 'docs', 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
}

async function main() {
  const srv = await startServer({ clock: Date.now, sessionIdleMinutes: 240, sessionMaxMinutes: 1440 });
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    show: true,
    webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on('console-message', (...args) => {
    const d = args.length > 1 && typeof args[1] === 'object' ? args[1] : { level: args[1], message: args[2] };
    const level = typeof d.level === 'number' ? ['verbose', 'info', 'warning', 'error'][d.level] : d.level;
    const message = String(d.message || '');
    if ((level === 'error' || level === 'warning') && !/CreatePlatformSocket|ssl_client|dbus|GPU|gpu/i.test(message)) {
      consoleIssues.push(`${level}: ${message.slice(0, 160)}`);
      console.log(`[page ${level}] ${message.slice(0, 300)}`);
    }
  });

  await win.loadURL(srv.origin + '/');
  check('the POS page loads from the local shop server', await waitFor(`!!document.body && document.body.innerHTML.length > 500`, 20000));
  check('desktop bridge (window.Desktop) is present', await js(`!!(window.Desktop && window.Desktop.isDesktop)`));
  check('first run shows shop setup', await waitFor(`/create the owner account/i.test((function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})())`, 15000));
  check('first-run screen offers restoring a backup.txt from the old app', await js("!!document.getElementById('amh-restore-btn')"));
  await shot('01-shop-setup');

  // Owner setup, as a person does it.
  await waitFor(`!!document.getElementById('p2')`, 8000);
  const setupCall = await js(`(()=>{try{document.getElementById('sn').value='Smoke Test Hub';document.getElementById('p1').value='Owner#Passw0rd';document.getElementById('p2').value='Owner#Passw0rd';setup();return 'ok'}catch(e){return 'ERR: '+(e&&e.message)}})()`);
  if (setupCall !== 'ok') console.log('setup call returned:', setupCall);
  check('owner account is created and the recovery key is shown', await waitFor(`!!document.querySelector('button[onclick^="keyDone"]')`, 45000));
  await js(`(()=>{document.getElementById('ok').checked=true;document.querySelector('button[onclick^="keyDone"]').click();return true})()`);
  check('owner is signed in to the shop server after setup', await waitFor(`!!(window.AMH && AMH.state.user && AMH.state.user.role==='owner')`, 20000));

  const nav = await js(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})()`);
  check('owner navigation shows Gmail Reports', nav.includes('Gmail Reports'));
  check('owner navigation shows AI Guardian (renamed)', nav.includes('AI Guardian'));
  check('owner navigation shows Encrypted Backups', nav.includes('Encrypted Backups'));
  check('owner navigation shows Biometric Sign-in', nav.includes('Biometric Sign-in'));
  check('sync status line reports the server connection', (await js(`(document.getElementById('amh-status')||{}).textContent||''`)).includes('connected'));
  check('desktop view is on by default in the desktop app', await js(`localStorage.view === 'd' && document.body.classList.contains('desk')`));
  const maxW = await js(`(()=>{const m=document.querySelector('.main');return m?getComputedStyle(m).maxWidth:'missing'})()`);
  check('desktop layout rules apply to the main area', maxW === '1500px', maxW);
  await shot('02-owner-home-desktop');

  // Owner-created custom window must not be visible to staff (checked later); owner sees it now.
  await js(`(async()=>{DB.custom.push({k:'x1',t:'Owner Notes',f:['note']});DB.x1=[];await save();render();return true})()`);
  check('owner sees the custom window list', await waitFor(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('Your windows')`, 8000));

  // Modal windows open and close.
  await js(`(()=>{openHelp();return true})()`);
  check('help window opens', await waitFor(`!!document.getElementById('helpModal')`, 4000));
  await js(`(()=>{const m=document.getElementById('helpModal');if(m)m.remove();return true})()`);
  await js(`(()=>{askPw(()=>{});return true})()`);
  check('owner password confirmation window opens', await waitFor(`!!document.getElementById('pwm')`, 4000));
  await js(`(()=>{const m=document.getElementById('pwm');if(m)m.remove();return true})()`);

  // A sale on the till is stored on the server (idempotent event) and the outbox empties.
  const before = srv.db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
  await js(`(async()=>{DB.seq=(DB.seq||0)+1;DB.sales.push({id:DB.seq,t:Date.now(),kind:'pos',lines:[{i:'USB Cable',q:2,p:500,c:300,sid:1}],disc:0,total:1000,paid:1000,cust:'',pm:'Cash',ref:'R-SMOKE',ver:false,by:'Owner'});await save();return true})()`);
  const synced = await waitFor(`AMH.queuedCount()===0`, 15000);
  const after = srv.db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
  check('a sale is synced to the server and the outbox empties', synced && after > before, `events ${before} -> ${after}`);

  // Owner pages.
  await js(`(()=>{tab='set';render();return true})()`);
  check('settings offer 85 mm receipt paper', await waitFor(`!!document.getElementById('spp') && [...document.getElementById('spp').options].some(o=>o.value==='85')`, 6000));
  await js(`(()=>{tab='gmail';render();return true})()`);
  check('Gmail Reports page shows the connect button and the 05:00 schedule', await waitFor(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('Connect Gmail') && (function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('05:00')`, 10000));
  await shot('03-gmail-reports');

  await js(`(()=>{tab='guardian';render();return true})()`);
  check('AI Guardian page shows the Isolation Forest models', await waitFor(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('Isolation Forest') && (function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('Event type')`, 10000));
  await shot('04-ai-guardian');

  await js(`(()=>{tab='serverbk';render();return true})()`);
  check('Encrypted Backups page renders', await waitFor(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('Create encrypted backup now')`, 10000));
  await js(`(async()=>{await AMH.backupAction('create');return true})()`);
  const bk = await waitFor(`/BK-/.test((function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})())`, 12000);
  check('an encrypted backup is created on the server', bk && srv.db.prepare('SELECT COUNT(*) AS n FROM backups').get().n === 1);
  const bkId = srv.db.prepare('SELECT id FROM backups ORDER BY created_at DESC LIMIT 1').get().id;
  await js(`(async()=>{await AMH.backupAction('drill', ${JSON.stringify(bkId)});return true})()`);
  const drillOk = await waitFor(`false`, 1500).then(() => {
    const row = srv.db.prepare('SELECT last_drill_result FROM backups WHERE id = ?').get(bkId);
    return !!row && !!row.last_drill_result && JSON.parse(row.last_drill_result).ok === true;
  });
  check('restore drill passes (integrity and row counts match)', drillOk);
  await shot('05-encrypted-backups');

  // Biometric sign-in with a virtual platform authenticator (fingerprint/face simulator, PRF enabled).
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await dbg.sendCommand('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  });
  check('virtual platform authenticator is attached', !!authenticatorId);
  await js(`(()=>{tab='bio';render();window.__bio=undefined;return true})()`);
  await js(`(async()=>{try{await AMH.bioRegister();window.__bio='ok'}catch(e){window.__bio='ERR: '+e.message}})()`);
  await waitFor(`window.__bio!==undefined`, 60000);
  const bioSetup = await js(`window.__bio`);
  check('biometric sign-in is set up with the device key (WebAuthn + PRF)', bioSetup === 'ok', bioSetup);
  check('the biometric credential is stored on the shop server', srv.db.prepare('SELECT COUNT(*) AS n FROM webauthn_credentials').get().n === 1);
  await shot('06-biometric-setup');

  await js(`(()=>{lock();return true})()`);
  check('login screen offers fingerprint / face sign-in for the owner', await waitFor(`(()=>{const b=document.getElementById('amh-bio-btn');return !!b&&b.style.display!=='none'})()`, 10000));
  await shot('07-login-biometric');
  await js(`(async()=>{window.__bl=undefined;try{const bio=await AMH.bioLogin('Owner');await login(bio);window.__bl=(typeof me!=='undefined'&&me)?'ok':'no session'}catch(e){window.__bl='ERR: '+e.message}})()`);
  await waitFor(`window.__bl!==undefined`, 60000);
  const bl = await js(`window.__bl`);
  check('biometric sign-in unlocks the vault and starts a webauthn session', bl === 'ok' && (await js(`AMH.session().method`)) === 'webauthn', bl);

  // Staff account: created by the owner, signs in with the password, sees only staff pages.
  await js(`(async()=>{const u=await mkUser('Ali','staff','Ali#Passw0rd');V.users.push(u);await save();return true})()`);
  await js(`(()=>{lock();return true})()`);
  await waitFor(`!!document.getElementById('un')`, 8000);
  await js(`(async()=>{document.getElementById('un').value='Ali';document.getElementById('pw').value='Ali#Passw0rd';await login();return true})()`);
  check('staff member signs in with the password', await waitFor(`!!(typeof me!=='undefined'&&me&&me.n==='Ali')`, 25000));
  check('staff session on the server has the staff role', await waitFor(`!!(AMH.session()&&AMH.session().role==='employee')`, 10000));
  const staffNav = await js(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})()`);
  check('staff cannot see Gmail, Backups, AI Guardian or custom owner windows', !staffNav.includes('Gmail Reports') && !staffNav.includes('Encrypted Backups') && !staffNav.includes('AI Guardian') && !staffNav.includes('Your windows'));
  check('staff can open Biometric Sign-in', staffNav.includes('Biometric Sign-in'));
  check('server refuses owner endpoints to staff (HTTP 403)', (await js(`fetch('/api/guardian/status').then(r=>r.status)`)) === 403);

  await js(`(()=>{tab='pos';render();document.getElementById('q').value='8901234567890';pq(1);return true})()`);
  check('POS shows the camera and USB scanner panel', await waitFor(`(function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})().includes('Scan barcode with camera')`, 6000));
  check('barcode lookup answers offline without breaking the POS', await waitFor(`/No product information found|Looking up|Product found/.test((function(){const c=document.body.cloneNode(true);c.querySelectorAll('script,style').forEach(n=>n.remove());return c.textContent})())`, 12000));
  await shot('08-pos-staff');

  const vaultCheck = await js("(()=>{try{return validVaultEnvelope(JSON.parse(HKV.get('vault')))===true}catch(e){return 'ERR '+e.message}})()");
  check('a vault made by this build passes the backup check used by restore', vaultCheck === true, String(vaultCheck));
  const failed = results.filter(r => !r.ok);
  check('no JavaScript errors in the POS console', consoleIssues.length === 0, consoleIssues.slice(0, 3).join(' | '));
  const summary = { passed: results.filter(r => r.ok).length, failed: failed.length, total: results.length, consoleIssues, results, finishedAt: new Date().toISOString() };
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'ui-smoke-results.json'), JSON.stringify(summary, null, 2));
  console.log(`\nUI SMOKE: ${summary.passed}/${summary.total} passed`);
  await srv.stop();
  app.exit(failed.length ? 1 : 0);
}

app.whenReady().then(() => {
  main().catch(err => {
    console.error('SMOKE CRASHED:', err && err.stack ? err.stack : err);
    app.exit(2);
  });
});

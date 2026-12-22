'use strict';
// Load test for the shop server. The server runs in a separate process; autocannon drives it from this process.
// Scenario 1: authenticated reads from every terminal. Scenario 2: every terminal posts sales as fast as it can.
// Afterwards the server reports storage size, decryption time and report-build time for the day's sales.
// Environment: LOAD_TERMINALS (default 25), LOAD_SECONDS (default 20). Results: docs/load-test-results.json.
const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const autocannon = require('autocannon');
const { Client, authKeyFor } = require('../helpers/harness');

const TERMINALS = Number(process.env.LOAD_TERMINALS || 25);
const SECONDS = Number(process.env.LOAD_SECONDS || 20);
const ROOT = path.join(__dirname, '..', '..');
const OWNER_KEY = authKeyFor('Owner', 'Owner#Passw0rd');
const STAFF_PASS = 'Terminal#Passw0rd';
const CUSTOMERS_PER_DAY = 2000;

function once(child, type) {
  return new Promise((resolve, reject) => {
    const onMessage = m => {
      if (m.type === type) { child.off('message', onMessage); resolve(m); }
      else if (m.type === 'error') { child.off('message', onMessage); reject(new Error(m.message)); }
    };
    child.on('message', onMessage);
  });
}

function runAutocannon(opts) {
  return new Promise((resolve, reject) => {
    autocannon(opts, (err, result) => (err ? reject(err) : resolve(result)));
  });
}

function row(name, r) {
  return {
    scenario: name,
    seconds: r.duration,
    connections: r.connections,
    requestsPerSecond: Math.round(r.requests.average),
    requestsTotal: r.requests.total,
    latencyMs: { p50: r.latency.p50, p90: r.latency.p90, p99: r.latency.p99, max: r.latency.max },
    http2xx: r['2xx'],
    non2xx: r.non2xx,
    socketErrors: r.errors,
    timeouts: r.timeouts,
  };
}

async function main() {
  const child = fork(path.join(__dirname, 'serve-child.js'), [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const ready = await once(child, 'ready');
  const base = ready.url;

  const owner = new Client(base);
  await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false });
  if ((await owner.login('Owner', OWNER_KEY)).status !== 200) throw new Error('owner sign-in failed');

  const setupStart = Date.now();
  const terminals = [];
  for (let i = 1; i <= TERMINALS; i++) {
    const name = `Terminal${String(i).padStart(2, '0')}`;
    const key = authKeyFor(name, STAFF_PASS);
    const enrolled = await owner.post('/api/auth/enroll', { username: name, role: 'employee', authKey: key.toString('base64') });
    if (enrolled.status !== 200) throw new Error(`enrol ${name} failed (${enrolled.status})`);
    const c = new Client(base);
    if ((await c.login(name, key)).status !== 200) throw new Error(`sign-in ${name} failed`);
    terminals.push({ cookie: c.cookie, csrf: c.csrf });
  }
  const setupSeconds = Math.round((Date.now() - setupStart) / 100) / 10;

  // Each connection keeps one terminal's session for its whole run, like a real till.
  let connections = 0;
  const terminalFor = context => {
    if (context.terminal === undefined) context.terminal = connections++ % terminals.length;
    return terminals[context.terminal];
  };

  console.log(`\n${TERMINALS} terminals signed in (${setupSeconds}s). Scenario 1: authenticated reads for 10 s ...`);
  const reads = await runAutocannon({
    url: base,
    connections: TERMINALS,
    duration: 10,
    requests: [{
      method: 'GET',
      path: '/api/auth/me',
      setupRequest: (req, context) => {
        req.headers.cookie = terminalFor(context).cookie;
        return req;
      },
    }],
  });

  console.log(`Scenario 2: ${TERMINALS} terminals post sales as fast as they can for ${SECONDS} s ...`);
  let seq = 0;
  const sales = await runAutocannon({
    url: base,
    connections: TERMINALS,
    duration: SECONDS,
    requests: [{
      method: 'POST',
      path: '/api/events',
      headers: { 'content-type': 'application/json' },
      setupRequest: (req, context) => {
        const t = terminalFor(context);
        seq++;
        const total = 500 + ((seq * 37) % 4000);
        req.headers.cookie = t.cookie;
        req.headers['x-csrf-token'] = t.csrf;
        req.body = JSON.stringify({
          events: [{
            id: `load-${context.terminal}-${seq}-${Date.now().toString(36)}`,
            type: 'sale',
            ts: Date.now(),
            payload: { sale_id: seq, kind: 'pos', total, disc: 0, paid: total, pm: seq % 3 ? 'Cash' : 'Easypaisa', cost: Math.round(total * 0.7), units: 1, lines: 1, items: [{ n: `Item ${seq % 50}`, q: 1, p: total }] },
          }],
        });
        return req;
      },
    }],
  });

  const statsReply = await new Promise(resolve => {
    child.once('message', m => resolve(m));
    child.send({ cmd: 'stats' });
  });
  const server = statsReply.stats;
  const salesPerSecond = sales.requests.average;
  const daily = Math.round(salesPerSecond * 86400);
  const out = {
    generatedAt: new Date().toISOString(),
    machine: {
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0] && os.cpus()[0].model,
      memoryMB: Math.round(os.totalmem() / 1048576),
      node: process.version,
      platform: `${os.platform()} ${os.release()}`,
    },
    terminals: TERMINALS,
    sessionSetupSeconds: setupSeconds,
    scenarios: [row('authenticated reads (GET /api/auth/me)', reads), row('sales posted by terminals (POST /api/events)', sales)],
    server,
    capacity: {
      salesPerSecondSustained: Math.round(salesPerSecond),
      salesPerDayAtThatRate: daily,
      multipleOfTwoThousandCustomersPerDay: Math.round((daily / CUSTOMERS_PER_DAY) * 10) / 10,
      note: 'Synthetic bursts from every terminal at once. A shop of 2,000 customers a day averages well under one sale per second.',
    },
  };

  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'load-test-results.json'), JSON.stringify(out, null, 2));
  for (const s of out.scenarios) {
    console.log(`\n${s.scenario}`);
    console.log(`  req/s ${s.requestsPerSecond} · total ${s.requestsTotal} · p50 ${s.latencyMs.p50} ms · p90 ${s.latencyMs.p90} ms · p99 ${s.latencyMs.p99} ms · max ${s.latencyMs.max} ms · non-2xx ${s.non2xx} · socket errors ${s.socketErrors} · timeouts ${s.timeouts}`);
  }
  console.log(`\nServer: ${server.storedEvents} events stored · ${server.dayEvents} today · decrypt ${server.decryptMs} ms · report build ${server.reportMs} ms · database ${server.databaseKB} KB (+ WAL ${server.walKB} KB) · incidents ${server.incidentsRaised}`);
  console.log(`Capacity: ${out.capacity.salesPerSecondSustained} sales/s sustained = about ${out.capacity.multipleOfTwoThousandCustomersPerDay}× the daily load of ${CUSTOMERS_PER_DAY} customers, if it were sustained all day.`);

  child.send({ cmd: 'stop' });
  await new Promise(resolve => child.once('exit', resolve));
}

main().catch(err => {
  console.error('LOAD TEST FAILED:', err.message);
  process.exit(1);
});

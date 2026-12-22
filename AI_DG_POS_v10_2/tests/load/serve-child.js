'use strict';
// Runs the shop server in its own process for the load test and answers stats requests over IPC.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { start } = require('../../server');
const { freePort, tempDir } = require('../helpers/harness');
const { buildReport } = require('../../server/reports');
const { pktDay } = require('../../server/time');

(async () => {
  const port = await freePort();
  const dataDir = tempDir('load');
  const srv = await start({
    port,
    dataDir,
    masterKeyB64: crypto.randomBytes(32).toString('base64'),
    // Sign-in limits are lifted too: the test enrols and signs in 25 terminals from one address in seconds.
    rateLimits: { auth: 1e7, events: 1e7, api: 1e7, lookup: 1e7 },
    sessionIdleMinutes: 600,
    sessionMaxMinutes: 1440,
  });
  process.send({ type: 'ready', url: srv.url, dataDir });

  process.on('message', msg => {
    if (msg.cmd === 'stats') {
      const day = pktDay(Date.now());
      const t0 = process.hrtime.bigint();
      const events = srv.eventStore.eventsForDay(day);
      const decryptMs = Number(process.hrtime.bigint() - t0) / 1e6;
      const t1 = process.hrtime.bigint();
      const report = buildReport(day, events, { incidents: [] });
      const reportMs = Number(process.hrtime.bigint() - t1) / 1e6;
      const db = path.join(dataDir, 'amh.sqlite');
      const wal = db + '-wal';
      process.send({
        type: 'stats',
        stats: {
          dayEvents: events.length,
          salesInReport: report.summary.sales.count,
          decryptMs: Math.round(decryptMs * 10) / 10,
          reportMs: Math.round(reportMs * 10) / 10,
          storedEvents: srv.db.prepare('SELECT COUNT(*) AS n FROM events').get().n,
          incidentsRaised: srv.db.prepare('SELECT COUNT(*) AS n FROM incidents').get().n,
          databaseKB: Math.round(fs.statSync(db).size / 1024),
          walKB: fs.existsSync(wal) ? Math.round(fs.statSync(wal).size / 1024) : 0,
        },
      });
    }
    if (msg.cmd === 'stop') {
      srv.stop().then(() => process.exit(0));
    }
  });
})().catch(err => {
  process.send({ type: 'error', message: err.message });
  process.exit(1);
});

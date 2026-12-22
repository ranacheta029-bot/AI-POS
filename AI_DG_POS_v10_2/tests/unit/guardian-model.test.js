'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { IsolationForest, robustStats, mulberry32 } = require('../../server/ml/isoforest');
const { extract, Guardian } = require('../../server/guardian');
const { openDatabase } = require('../../server/db');
const { tempDir } = require('../helpers/harness');
const path = require('path');

function gaussian(rng) {
  const u = Math.max(rng(), 1e-12), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Mann-Whitney formulation of ROC AUC: probability an anomaly scores above a normal point.
function auc(normalScores, anomalyScores) {
  let wins = 0, ties = 0;
  for (const a of anomalyScores) for (const n of normalScores) {
    if (a > n) wins++; else if (a === n) ties++;
  }
  return (wins + ties / 2) / (anomalyScores.length * normalScores.length);
}

test('isolation forest separates injected anomalies from normal points (AUC >= 0.97)', () => {
  const rng = mulberry32(99);
  const normal = Array.from({ length: 1500 }, () => [gaussian(rng), gaussian(rng)]);
  const anomalies = Array.from({ length: 150 }, () => [6 + rng() * 4 * (rng() > 0.5 ? 1 : -1), 6 + rng() * 4 * (rng() > 0.5 ? 1 : -1)]);
  const forest = new IsolationForest({ nTrees: 100, sampleSize: 256, seed: 1 }).fit(normal);
  const nScores = normal.slice(0, 500).map(x => forest.score(x));
  const aScores = anomalies.map(x => forest.score(x));
  const value = auc(nScores, aScores);
  assert.ok(value >= 0.97, `AUC was ${value.toFixed(3)}`);
  const meanN = nScores.reduce((a, b) => a + b, 0) / nScores.length;
  const meanA = aScores.reduce((a, b) => a + b, 0) / aScores.length;
  assert.ok(meanA > meanN + 0.15, `anomaly mean ${meanA.toFixed(3)} vs normal ${meanN.toFixed(3)}`);
});

test('a fixed seed gives identical scores (reproducible models)', () => {
  const rng = mulberry32(5);
  const X = Array.from({ length: 300 }, () => [rng(), rng(), rng()]);
  const a = new IsolationForest({ seed: 42 }).fit(X);
  const b = new IsolationForest({ seed: 42 }).fit(X);
  for (const x of X.slice(0, 20)) assert.equal(a.score(x), b.score(x));
});

test('scores are in (0, 1) and an untrained model refuses to score', () => {
  const f = new IsolationForest({ seed: 3 });
  assert.throws(() => f.score([0, 0]));
  f.fit([[0, 0], [1, 1], [2, 2], [3, 3]]);
  const s = f.score([100, 100]);
  assert.ok(s > 0 && s < 1);
});

test('robust statistics use the median and MAD (not the mean)', () => {
  const X = [[1], [2], [3], [4], [1000]];
  const st = robustStats(X);
  assert.equal(st.median[0], 3);
  assert.ok(st.mad[0] < 5, 'a single outlier does not inflate the spread estimate');
});

test('sale features are numeric, bounded and reflect employee velocity', () => {
  const st = { sales: [], totals: [], voids: [], deletes: [], fails: [] };
  const base = Date.UTC(2026, 11, 21, 6, 0, 0);
  const ev = (i, total) => ({ ts: base + i * 1000, actor: 'Ali', payload: { total, disc: 0, cost: total * 0.7, paid: total, lines: 1, pm: 'Cash', kind: 'pos' } });
  let x;
  for (let i = 0; i < 10; i++) x = extract('sale', ev(i, 1000), st);
  assert.equal(x.length, 10);
  assert.ok(x.every(Number.isFinite));
  assert.ok(x[6] > 0.4, 'ten sales in ten seconds raise the velocity feature');
  for (const v of x) assert.ok(v >= -1.5 && v <= 1.5, `feature out of range: ${v}`);
});

test('guardian stays silent during warm-up and alerts on an extreme sale after training', () => {
  const dir = tempDir('guardian');
  const db = openDatabase(path.join(dir, 'g.sqlite'));
  const key = crypto.randomBytes(32);
  const now = Date.UTC(2026, 11, 21, 6, 0, 0);
  let clock = now;
  const alerts = [];
  const g = new Guardian({
    db, dbKey: key, dataDir: dir, cfg: { guardian: { alertThreshold: 0.62, highThreshold: 0.74, minTrain: 150, retrainEvery: 200 } },
    clock: () => clock, onIncident: i => alerts.push(i),
  });
  const rng = mulberry32(11);
  const normal = i => ({
    id: `n${i}`, type: 'sale', actor: i % 2 ? 'Ali' : 'Sara', ts: now - (400 - i) * 60e3,
    payload: { total: Math.round(800 + rng() * 1600), disc: Math.round(rng() * 40), cost: 900, paid: 0, lines: 1 + Math.floor(rng() * 3), pm: 'Cash', kind: 'pos' },
  });
  for (let i = 0; i < 149; i++) g.observe(normal(i));
  assert.equal(alerts.length, 0, 'no alerts while the model is still learning');
  for (let i = 149; i < 400; i++) g.observe(normal(i));
  const quiet = alerts.length;
  assert.ok(quiet <= 4, `false alerts on normal sales: ${quiet}`);
  const extreme = { id: 'x1', type: 'sale', actor: 'Ali', ts: now, payload: { total: 480000, disc: 230000, cost: 610000, paid: 0, lines: 1, pm: 'Cash', kind: 'pos' } };
  const before = alerts.length;
  g.observe(extreme);
  assert.equal(alerts.length, before + 1, 'extreme sale raises an incident');
  const inc = alerts[alerts.length - 1];
  assert.match(inc.summary, /Unusual sale/);
  assert.ok(['medium', 'high'].includes(inc.severity));
  assert.ok(inc.id.startsWith('INC-'));
  db.close();
});

test('old backfilled events train the model but never raise alerts', () => {
  const dir = tempDir('guardian2');
  const db = openDatabase(path.join(dir, 'g2.sqlite'));
  const now = Date.UTC(2026, 11, 21, 6, 0, 0);
  const alerts = [];
  const g = new Guardian({ db, dbKey: crypto.randomBytes(32), dataDir: dir, cfg: { guardian: { alertThreshold: 0.5, highThreshold: 0.6, minTrain: 150, retrainEvery: 200 } }, clock: () => now, onIncident: i => alerts.push(i) });
  for (let i = 0; i < 160; i++) g.observe({ id: `b${i}`, type: 'sale', actor: 'Ali', ts: now - 30 * 24 * 3600e3, payload: { total: 1000 + i, disc: 0, cost: 700, paid: 1000 + i, lines: 1, pm: 'Cash', kind: 'pos' } });
  g.observe({ id: 'old-odd', type: 'sale', actor: 'Ali', ts: now - 30 * 24 * 3600e3, payload: { total: 900000, disc: 0, cost: 1, paid: 0, lines: 1, pm: 'Cash', kind: 'pos' } });
  assert.equal(alerts.length, 0);
  db.close();
});

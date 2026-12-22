'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { IsolationForest, robustStats } = require('./ml/isoforest');
const { sealJSON } = require('./crypto');
const { appendAudit } = require('./audit');
const { pktHourFraction } = require('./time');

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const TAU = Math.PI * 2;

// Feature definitions. Each entry: extractor + labels used in plain-language explanations.
const SPEC = {
  sale: {
    labels: [
      { name: 'sale amount', hi: 'higher', lo: 'lower' },
      { name: 'discount share', hi: 'higher', lo: 'lower' },
      { name: 'number of items', hi: 'more', lo: 'fewer' },
      { name: 'time of day', time: true },
      { name: 'time of day', time: true },
      { name: 'profit margin', hi: 'higher', lo: 'lower (possibly below cost)' },
      { name: 'sales by this employee in 10 minutes', hi: 'higher', lo: 'lower' },
      { name: 'amount compared with this employee\'s usual sales', hi: 'higher', lo: 'lower' },
      { name: 'unpaid balance', hi: 'more often', lo: 'less often' },
      { name: 'mobile sale', hi: 'more often', lo: 'less often' },
    ],
  },
  void: {
    labels: [
      { name: 'voided amount', hi: 'higher', lo: 'lower' },
      { name: 'time of day', time: true },
      { name: 'time of day', time: true },
      { name: 'voids by this employee in one hour', hi: 'higher', lo: 'lower' },
      { name: 'time between the sale and its void', hi: 'longer', lo: 'shorter' },
    ],
  },
  price_change: {
    labels: [
      { name: 'size of the price change', hi: 'larger', lo: 'smaller' },
      { name: 'direction of the price change', hi: 'increase', lo: 'decrease' },
      { name: 'time of day', time: true },
      { name: 'time of day', time: true },
    ],
  },
  delete: {
    labels: [
      { name: 'deletes by this employee in one hour', hi: 'higher', lo: 'lower' },
      { name: 'time of day', time: true },
      { name: 'time of day', time: true },
    ],
  },
  login_fail: {
    labels: [
      { name: 'failed sign-ins in 10 minutes', hi: 'higher', lo: 'lower' },
      { name: 'time of day', time: true },
      { name: 'time of day', time: true },
    ],
  },
};

// Continuous features (not sin/cos or 0/1 flags) that can show a tail outlier.
const TAIL = {
  sale: [0, 1, 2, 5, 6, 7],
  void: [0, 3, 4],
  price_change: [0],
  delete: [0],
  login_fail: [0],
};

const ML_TYPES = Object.keys(SPEC);

// Rolling lists are capped: velocity features saturate at 20, so older entries never change a feature.
const WINDOW_CAP = 200;
function pushCapped(list, value) {
  list.push(value);
  if (list.length > WINDOW_CAP) list.splice(0, list.length - WINDOW_CAP);
}

function pruneWindow(list, now, windowMs) {
  let i = 0;
  while (i < list.length && now - list[i] > windowMs) i++;
  if (i) list.splice(0, i);
  return list;
}

function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// Extracts a numeric feature vector from one event. `st` is per-employee rolling state.
function extract(type, ev, st) {
  const p = ev.payload || {};
  const ts = ev.ts;
  const h = (2 * Math.PI * pktHourFraction(ts)) / 24;
  const sin = Math.sin(h);
  const cos = Math.cos(h);
  if (type === 'sale') {
    const total = Math.max(0, num(p.total));
    const disc = Math.max(0, num(p.disc));
    const cost = Math.max(0, num(p.cost));
    const paid = num(p.paid, total);
    const lines = num(p.lines, 1);
    pruneWindow(st.sales, ts, 10 * 60e3);
    const velocity = st.sales.length;
    pushCapped(st.sales, ts);
    const usual = median(st.totals) || total || 1;
    const vsUsual = clamp(Math.log10((total + 1) / (usual + 1)), -3, 3) / 3;
    st.totals.push(total);
    if (st.totals.length > 100) st.totals.shift();
    return [
      clamp(Math.log10(1 + total) / 6, 0, 1.5),
      total + disc > 0 ? clamp(disc / (total + disc), 0, 1) : 0,
      clamp(lines, 0, 40) / 40,
      sin,
      cos,
      total > 0 ? clamp((total - cost) / total, -1, 1) : 0,
      clamp(velocity, 0, 20) / 20,
      vsUsual,
      paid < total ? 1 : 0,
      p.kind === 'mobile' ? 1 : 0,
    ];
  }
  if (type === 'void') {
    const total = Math.max(0, num(p.total));
    pruneWindow(st.voids, ts, 60 * 60e3);
    const count = st.voids.length;
    pushCapped(st.voids, ts);
    const saleAt = num(p.sale_t, ts);
    const ageMin = Math.max(0, (ts - saleAt) / 60e3);
    return [
      clamp(Math.log10(1 + total) / 6, 0, 1.5),
      sin,
      cos,
      clamp(count, 0, 10) / 10,
      clamp(Math.log10(1 + ageMin) / 4, 0, 1.5),
    ];
  }
  if (type === 'price_change') {
    const oldP = Math.max(1, num(p.old, 1));
    const newP = Math.max(0, num(p.new, oldP));
    const ratio = Math.abs(newP - oldP) / oldP;
    return [clamp(Math.log10(1 + ratio * 100) / 3, 0, 1.5), newP >= oldP ? 1 : 0, sin, cos];
  }
  if (type === 'delete') {
    pruneWindow(st.deletes, ts, 60 * 60e3);
    const count = st.deletes.length;
    pushCapped(st.deletes, ts);
    return [clamp(count, 0, 20) / 20, sin, cos];
  }
  if (type === 'login_fail') {
    pruneWindow(st.fails, ts, 10 * 60e3);
    const count = st.fails.length;
    pushCapped(st.fails, ts);
    return [clamp(count, 0, 10) / 10, sin, cos];
  }
  throw new Error(`no feature set for ${type}`);
}

function newActorState() {
  return { sales: [], totals: [], voids: [], deletes: [], fails: [] };
}

class Guardian {
  constructor({ db, dbKey, dataDir, cfg, onIncident, clock = Date.now, seed = 7 }) {
    this.db = db;
    this.dbKey = dbKey;
    this.cfg = cfg;
    this.onIncident = onIncident || (() => {});
    this.clock = clock;
    this.incidentsDir = path.join(dataDir, 'incidents');
    fs.mkdirSync(this.incidentsDir, { recursive: true });
    this.actors = new Map();
    this.models = {};
    for (const t of ML_TYPES) {
      this.models[t] = { buf: [], forest: null, stats: null, sinceTrain: 0, trainedAt: null, lastScore: null, seen: 0 };
    }
    this.seed = seed;
    this.insertIncident = db.prepare(`INSERT INTO incidents (id, ts, severity, kind, score, actor, summary, file, acknowledged)
      VALUES (@id, @ts, @severity, @kind, @score, @actor, @summary, @file, 0)`);
  }

  actorState(name) {
    let st = this.actors.get(name);
    if (!st) {
      st = newActorState();
      this.actors.set(name, st);
    }
    return st;
  }

  // Replays stored history (oldest first) so the models learn the shop's normal pattern after a restart.
  loadHistory(decrypt, perTypeLimit = 4000) {
    let trained = 0;
    for (const t of ML_TYPES) {
      const rows = this.db.prepare('SELECT id, type, actor, ts, payload FROM events WHERE type = ? ORDER BY ts DESC LIMIT ?')
        .all(t, perTypeLimit).reverse();
      for (const r of rows) {
        const payload = decrypt(r);
        if (!payload) continue;
        const st = this.actorState(r.actor);
        const x = extract(t, { ts: r.ts, payload }, st);
        this.pushSample(t, x);
      }
      if (this.models[t].buf.length >= this.cfg.guardian.minTrain) {
        this.train(t);
        trained++;
      }
    }
    return { trainedTypes: trained };
  }

  pushSample(type, x) {
    const m = this.models[type];
    m.buf.push(x);
    if (m.buf.length > 5000) m.buf.shift();
    m.seen++;
    m.sinceTrain++;
  }

  train(type) {
    const m = this.models[type];
    const forest = new IsolationForest({ nTrees: 100, sampleSize: 256, seed: this.seed }).fit(m.buf);
    m.forest = forest;
    m.stats = robustStats(m.buf);
    // Calibrate the alert level on this shop's own history: the top 0.5% most isolated points of normal trading
    // set the bar, never below the configured floor. Each shop therefore gets an alert level that fits its data.
    const step = Math.max(1, Math.floor(m.buf.length / 1000));
    const scores = [];
    for (let i = 0; i < m.buf.length; i += step) scores.push(forest.score(m.buf[i]));
    scores.sort((a, b) => a - b);
    const top = scores[Math.min(scores.length - 1, Math.floor(scores.length * 0.995))];
    m.alertAt = Math.max(this.cfg.guardian.alertThreshold, top);
    m.highAt = Math.max(this.cfg.guardian.highThreshold, m.alertAt + 0.08);
    m.trainedAt = this.clock();
    m.sinceTrain = 0;
    return forest;
  }

  // Called for every newly stored event. Never throws into the request path.
  observe(ev) {
    try {
      if (!ML_TYPES.includes(ev.type)) return null;
      const st = this.actorState(ev.actor);
      const x = extract(ev.type, ev, st);
      const m = this.models[ev.type];
      const now = this.clock();
      let result = null;
      if (m.forest) {
        const score = m.forest.score(x);
        m.lastScore = score;
        const recent = now - ev.ts <= 60 * 60e3; // historical backfill is learned from, never alerted on
        const z = this.tailZ(ev.type, x);
        const g = this.cfg.guardian;
        // Two independent signals: the forest's score, and a clear tail outlier against the shop's own history.
        if (recent && (score >= m.alertAt || (score >= g.tailFloor && z >= g.tailZ))) {
          result = this.raise(ev.type, ev, score, x, z);
        }
      }
      this.pushSample(ev.type, x);
      const g = this.cfg.guardian;
      if ((!m.forest && m.buf.length >= g.minTrain) || (m.forest && m.sinceTrain >= g.retrainEvery)) {
        this.train(ev.type);
      }
      return result;
    } catch (err) {
      console.error('[guardian] observe failed:', err.message);
      return null;
    }
  }

  // Largest robust z-score over continuous features: how far this event sits outside the shop's own normal range.
  tailZ(type, x) {
    const m = this.models[type];
    if (!m.stats) return 0;
    let best = 0;
    for (const i of TAIL[type]) {
      const z = Math.abs((x[i] - m.stats.median[i]) / m.stats.mad[i]);
      if (z > best) best = z;
    }
    return best;
  }

  explain(type, x) {
    const m = this.models[type];
    const labels = SPEC[type].labels;
    const scored = x.map((v, i) => {
      if (labels[i].time) return { i, z: 0 };
      const z = (v - m.stats.median[i]) / m.stats.mad[i];
      return { i, z };
    });
    return scored
      .filter(s => !labels[s.i].time && Math.abs(s.z) >= 2.5)
      .sort((a, b) => Math.abs(b.z) - Math.abs(a.z))
      .slice(0, 2)
      .map(s => {
        const lb = labels[s.i];
        const dir = s.z >= 0 ? lb.hi : lb.lo;
        return { feature: lb.name, direction: dir, z: Math.round(s.z * 100) / 100 };
      });
  }

  describe(type, ev, reasons) {
    const p = ev.payload || {};
    const money = v => `Rs ${Math.round(num(v)).toLocaleString('en-IN')}`;
    const why = reasons.length
      ? reasons.map(r => `${r.feature} is ${r.direction} than usual`).join('; ')
      : 'the combination of values is rare for this shop';
    if (type === 'sale') return `Unusual sale ${money(p.total)} by ${ev.actor}: ${why}.`;
    if (type === 'void') return `Sale voided (${money(p.total)}) by ${ev.actor}: ${why}.`;
    if (type === 'price_change') return `Price change on an item by ${ev.actor}: ${why}.`;
    if (type === 'delete') return `Several records deleted by ${ev.actor}: ${why}.`;
    return `Repeated failed sign-in attempts (${ev.actor || 'unknown'}): ${why}.`;
  }

  raise(type, ev, score, x, z = 0) {
    const now = this.clock();
    const severity = score >= this.models[type].highAt || z >= 14 ? 'high' : 'medium';
    const reasons = this.explain(type, x);
    const summary = this.describe(type, ev, reasons);
    const id = `INC-${now.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const details = {
      id, ts: now, kind: type, severity, score: Math.round(score * 1000) / 1000,
      threshold: this.models[type].alertAt, actor: ev.actor,
      event: { id: ev.id, type, ts: ev.ts, payload: ev.payload },
      features: x.map(v => Math.round(v * 1000) / 1000),
      tailZ: Math.round(z * 100) / 100,
      explanation: reasons, summary,
      model: { trainedOn: this.models[type].forest.trainedOn, trainedAt: this.models[type].trainedAt },
    };
    const file = `${id}.json.enc`;
    fs.writeFileSync(path.join(this.incidentsDir, file), sealJSON(this.dbKey, details, id), { mode: 0o600 });
    this.insertIncident.run({ id, ts: now, severity, kind: type, score: details.score, actor: ev.actor || null, summary, file });
    appendAudit(this.db, 'AI Guardian', 'incident', `${id} ${severity} ${type}`);
    const incident = { id, ts: now, severity, kind: type, score: details.score, actor: ev.actor, summary };
    try { this.onIncident(incident); } catch (e) { console.error('[guardian] notify failed:', e.message); }
    return incident;
  }

  status() {
    const models = {};
    for (const t of ML_TYPES) {
      const m = this.models[t];
      models[t] = {
        trained: !!m.forest,
        samples: m.buf.length,
        alertAt: m.alertAt === undefined ? null : Math.round(m.alertAt * 1000) / 1000,
        highAt: m.highAt === undefined ? null : Math.round(m.highAt * 1000) / 1000,
        trainedAt: m.trainedAt,
        lastScore: m.lastScore === null ? null : Math.round(m.lastScore * 1000) / 1000,
      };
    }
    const since = this.clock() - 24 * 3600e3;
    const counts = this.db.prepare(`SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN acknowledged = 0 THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN severity = 'high' AND acknowledged = 0 THEN 1 ELSE 0 END) AS openHigh,
        SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END) AS last24h
      FROM incidents`).get(since);
    return {
      method: 'Isolation Forest (unsupervised anomaly detection, 100 trees per event type)',
      thresholds: { floorAlert: this.cfg.guardian.alertThreshold, floorHigh: this.cfg.guardian.highThreshold, calibrated: 'per model, top 0.5% of normal history' },
      models,
      incidents: { total: counts.total, open: counts.open || 0, openHigh: counts.openHigh || 0, last24h: counts.last24h || 0 },
    };
  }

  listIncidents(limit = 100) {
    return this.db.prepare('SELECT id, ts, severity, kind, score, actor, summary, acknowledged FROM incidents ORDER BY ts DESC LIMIT ?').all(limit);
  }

  acknowledge(id) {
    const r = this.db.prepare('UPDATE incidents SET acknowledged = 1 WHERE id = ?').run(id);
    return r.changes > 0;
  }
}

module.exports = { Guardian, extract, SPEC, ML_TYPES };

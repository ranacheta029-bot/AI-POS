'use strict';
// Isolation Forest: anomalies are points that random axis-aligned splits isolate in few steps.
// Score near 1 = very likely anomalous, near 0.5 or below = normal. Deterministic for a given seed.

const EULER = 0.5772156649015329;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Average path length of an unsuccessful binary-search-tree lookup, used to normalise depths.
function cFactor(n) {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + EULER) - (2 * (n - 1)) / n;
}

function buildTree(X, idx, depth, maxDepth, rng, nf) {
  if (idx.length <= 1 || depth >= maxDepth) return { leaf: true, size: idx.length };
  for (let attempt = 0; attempt < nf * 3; attempt++) {
    const f = Math.floor(rng() * nf);
    let min = Infinity;
    let max = -Infinity;
    for (const i of idx) {
      const v = X[i][f];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (max - min > 1e-12) {
      const split = min + rng() * (max - min);
      const left = [];
      const right = [];
      for (const i of idx) (X[i][f] < split ? left : right).push(i);
      return {
        leaf: false,
        f,
        split,
        left: buildTree(X, left, depth + 1, maxDepth, rng, nf),
        right: buildTree(X, right, depth + 1, maxDepth, rng, nf),
      };
    }
  }
  return { leaf: true, size: idx.length };
}

function pathLength(x, node) {
  let depth = 0;
  while (!node.leaf) {
    node = x[node.f] < node.split ? node.left : node.right;
    depth++;
  }
  return depth + cFactor(node.size);
}

class IsolationForest {
  constructor({ nTrees = 100, sampleSize = 256, seed = 20260101 } = {}) {
    this.nTrees = nTrees;
    this.sampleSize = sampleSize;
    this.seed = seed;
    this.trees = [];
    this.psi = 0;
    this.trained = false;
    this.nf = 0;
  }

  fit(X) {
    if (!X.length) throw new Error('cannot fit an empty dataset');
    this.nf = X[0].length;
    const rng = mulberry32(this.seed);
    this.psi = Math.min(this.sampleSize, X.length);
    const maxDepth = Math.ceil(Math.log2(Math.max(2, this.psi)));
    this.trees = [];
    for (let t = 0; t < this.nTrees; t++) {
      // Sample psi rows without replacement (partial Fisher-Yates on an index array).
      const pool = X.map((_, i) => i);
      for (let i = 0; i < this.psi; i++) {
        const j = i + Math.floor(rng() * (pool.length - i));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const sample = pool.slice(0, this.psi);
      this.trees.push(buildTree(X, sample, 0, maxDepth, rng, this.nf));
    }
    this.trained = true;
    this.trainedOn = X.length;
    return this;
  }

  // Returns an anomaly score in (0, 1).
  score(x) {
    if (!this.trained) throw new Error('model is not trained');
    let sum = 0;
    for (const tree of this.trees) sum += pathLength(x, tree);
    const avg = sum / this.trees.length;
    const c = cFactor(this.psi);
    return c > 0 ? Math.pow(2, -avg / c) : 0.5;
  }
}

// Median and median-absolute-deviation per feature: robust statistics for explaining alerts.
function robustStats(X) {
  const nf = X[0].length;
  const median = [];
  const mad = [];
  for (let f = 0; f < nf; f++) {
    const col = X.map(r => r[f]).sort((a, b) => a - b);
    const m = quantile(col, 0.5);
    const dev = col.map(v => Math.abs(v - m)).sort((a, b) => a - b);
    median.push(m);
    // Floor keeps constant features from turning any small change into a huge z-score.
    mad.push(Math.max(quantile(dev, 0.5) * 1.4826, 0.02));
  }
  return { median, mad };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

module.exports = { IsolationForest, robustStats, mulberry32, cFactor };

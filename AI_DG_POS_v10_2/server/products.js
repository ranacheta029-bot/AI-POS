'use strict';
const { z } = require('zod');

const BARCODE_RE = /^[A-Za-z0-9-]{4,32}$/;
const TTL_MS = 30 * 24 * 3600e3;
const clean = (v, max = 120) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

const llmSchema = z.object({
  name: z.string().max(160).optional(),
  brand: z.string().max(80).optional(),
  category: z.string().max(80).optional(),
  specs: z.array(z.string().max(160)).max(12).optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
}).strict();

function createProducts({ db, cfg, fetchImpl = globalThis.fetch, clock = Date.now }) {
  const get = db.prepare('SELECT * FROM products WHERE barcode = ?');
  const put = db.prepare(`INSERT INTO products (barcode, source, data, fetched_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (barcode) DO UPDATE SET source = excluded.source, data = excluded.data, fetched_at = excluded.fetched_at`);

  async function fromOpenFoodFacts(barcode) {
    const url = `${cfg.openFoodFactsBase}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,brands,categories,quantity,generic_name`;
    const res = await fetchImpl(url, { headers: { 'User-Agent': 'AI-DG-POS/10 (shop management)' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const body = await res.json();
    if (body.status !== 1 || !body.product) return null;
    const p = body.product;
    const name = clean(p.product_name || p.generic_name);
    if (!name) return null;
    return { name, brand: clean(p.brands, 80), category: clean(String(p.categories || '').split(',')[0], 80), quantity: clean(p.quantity, 40), specs: [], confidence: 'high' };
  }

  async function fromClaude(barcode) {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.anthropicKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: cfg.anthropicModel,
        max_tokens: 300,
        messages: [{
          role: 'user',
          content: `Barcode ${barcode}. If you can identify the product sold by a mobile or electronics shop, reply with JSON only: {"name":"","brand":"","category":"","specs":[],"confidence":"high|medium|low"}. If unsure, use confidence "low" and do not invent specifications.`,
        }],
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const text = (body.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    let parsed;
    try { parsed = llmSchema.parse(JSON.parse(match[0])); } catch (e) { return null; }
    const name = clean(parsed.name);
    if (!name) return null;
    return {
      name, brand: clean(parsed.brand, 80), category: clean(parsed.category, 80),
      specs: (parsed.specs || []).map(s => clean(s, 160)).filter(Boolean),
      confidence: parsed.confidence || 'low',
    };
  }

  async function lookup(barcode) {
    if (!BARCODE_RE.test(String(barcode))) return { barcode: clean(barcode, 40), found: false, error: 'Invalid barcode.' };
    const row = get.get(barcode);
    if (row && clock() - row.fetched_at < TTL_MS) {
      return { barcode, found: true, cached: true, ...JSON.parse(Buffer.from(row.data).toString('utf8')), source: row.source };
    }
    let product = null;
    let source = null;
    if (!cfg.offline) {
      try { product = await fromOpenFoodFacts(barcode); source = product ? 'Open Food Facts' : null; } catch (e) { product = null; }
      if (!product && cfg.anthropicKey) {
        try { product = await fromClaude(barcode); source = product ? 'AI (Claude)' : null; } catch (e) { product = null; }
      }
    }
    if (!product) return { barcode, found: false };
    const data = Buffer.from(JSON.stringify(product), 'utf8');
    put.run(barcode, source, data, clock());
    return { barcode, found: true, cached: false, ...product, source };
  }

  return { lookup, fromOpenFoodFacts, fromClaude };
}

module.exports = { createProducts, BARCODE_RE };

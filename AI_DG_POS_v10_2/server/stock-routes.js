'use strict';
// HTTP routes for the central stock ledger. Sessions (with CSRF) identify the person, X-Device-Id identifies the terminal.
const { z } = require('zod');

const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/;
const PRODUCT_ID = /^[A-Za-z0-9-]{8,64}$/;
const KEY = /^[A-Za-z0-9_.:-]{12,80}$/;

const lineSchema = z.object({
  productId: z.string().regex(PRODUCT_ID, 'Invalid product id'),
  qty: z.number().int().min(1).max(100000).optional(),
  delta: z.number().int().min(-100000).max(100000).optional(),
  expectedVersion: z.number().int().min(1).optional(),
}).strict();

const txSchema = z.object({
  kind: z.enum(['sale', 'purchase', 'adjust']),
  idempotencyKey: z.string().regex(KEY, 'Invalid idempotency key'),
  lines: z.array(lineSchema).min(1).max(50),
  reason: z.string().max(120).optional(),
}).strict();

const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  barcode: z.string().regex(/^[A-Za-z0-9-]{4,32}$/).optional(),
  salePrice: z.number().min(0).max(10000000),
  costPrice: z.number().min(0).max(10000000),
  openingQty: z.number().int().min(0).max(100000).default(0),
}).strict();

const productPatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  barcode: z.string().regex(/^[A-Za-z0-9-]{4,32}$/).optional(),
  salePrice: z.number().min(0).max(10000000).optional(),
  costPrice: z.number().min(0).max(10000000).optional(),
}).strict();

function lineProblem(kind, lines, reason) {
  if (kind === 'adjust' && !(reason && reason.trim())) return 'An adjustment needs a reason.';
  for (const l of lines) {
    if (kind === 'adjust') {
      if (l.delta === undefined || l.delta === 0 || l.qty !== undefined) return 'Adjustments use a non-zero "delta" for each line.';
    } else if (l.qty === undefined || l.delta !== undefined || l.expectedVersion !== undefined) {
      return 'Sales and purchases use "qty" for each line.';
    }
  }
  return null;
}

function registerStockRoutes({ router, auth, limiters, stock }) {
  const requireDevice = (req, res, next) => {
    const id = req.get('x-device-id');
    if (!id || !DEVICE_ID.test(id)) return res.status(400).json({ error: 'This request does not identify the terminal (X-Device-Id).' });
    const st = stock.deviceStatus(id);
    if (!st.ok) return res.status(403).json({ error: st.error });
    req.deviceId = id;
    return next();
  };
  const owner = auth.requireSession(['owner']);

  router.get('/api/stock/snapshot', auth.requireSession(), requireDevice, (req, res) => {
    res.json({ products: stock.snapshot(), serverTime: new Date().toISOString() });
  });

  router.post('/api/stock/transactions', auth.requireSession(), requireDevice, limiters.events, (req, res) => {
    const parsed = txSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the transaction: ' + (parsed.error.issues[0] ? parsed.error.issues[0].message : 'invalid data') });
    const { kind, idempotencyKey, lines, reason } = parsed.data;
    if (kind !== 'sale' && req.session.role !== 'owner') {
      return res.status(403).json({ error: 'Only the Owner can record purchases and stock adjustments.' });
    }
    const problem = lineProblem(kind, lines, reason);
    if (problem) return res.status(400).json({ error: problem });
    const out = stock.apply({ kind, idempotencyKey, lines, reason, actor: req.session.username, deviceId: req.deviceId });
    return res.status(out.code).json(out.body);
  });

  router.post('/api/stock/products', owner, (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the product details.' });
    const id = require('crypto').randomUUID();
    try {
      stock.createProduct({ id, ...parsed.data, actor: req.session.username });
    } catch (err) {
      if (/UNIQUE/i.test(err.message)) return res.status(409).json({ error: 'That barcode is already used by another product.' });
      throw err;
    }
    return res.status(201).json({ id, openingQty: parsed.data.openingQty });
  });

  router.put('/api/stock/products/:id', owner, (req, res) => {
    if (!PRODUCT_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid product id.' });
    const parsed = productPatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the product details.' });
    try {
      if (!stock.updateProduct({ id: req.params.id, ...parsed.data, actor: req.session.username })) return res.status(404).json({ error: 'Product not found.' });
    } catch (err) {
      if (/UNIQUE/i.test(err.message)) return res.status(409).json({ error: 'That barcode is already used by another product.' });
      throw err;
    }
    return res.json({ ok: true });
  });

  router.put('/api/stock/policy', owner, (req, res) => {
    const parsed = z.object({ allowNegative: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Send allowNegative: true or false.' });
    return res.json(stock.setPolicy({ allowNegative: parsed.data.allowNegative, actor: req.session.username }));
  });

  router.post('/api/stock/devices', owner, (req, res) => {
    const parsed = z.object({ id: z.string().regex(DEVICE_ID), name: z.string().trim().min(1).max(60) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Send a terminal id (8 to 64 letters, digits or dashes) and a name.' });
    const out = stock.approveDevice({ id: parsed.data.id, name: parsed.data.name, approver: req.session.username });
    return out.ok ? res.json({ ok: true }) : res.status(out.status).json({ error: out.error });
  });

  router.get('/api/stock/devices', owner, (req, res) => res.json({ devices: stock.listDevices() }));

  router.post('/api/stock/devices/:id/revoke', owner, (req, res) => {
    if (!DEVICE_ID.test(req.params.id)) return res.status(400).json({ error: 'Invalid terminal id.' });
    return stock.revokeDevice({ id: req.params.id, approver: req.session.username })
      ? res.json({ ok: true })
      : res.status(404).json({ error: 'Terminal not found.' });
  });

  router.get('/api/stock/transactions', owner, (req, res) => res.json({ transactions: stock.recent(req.query.limit) }));
}

module.exports = { registerStockRoutes };

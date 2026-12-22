'use strict';
const { pktParts } = require('./time');

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round2 = v => Math.round(v * 100) / 100;

function money(v) {
  return `Rs ${Math.round(num(v)).toLocaleString('en-IN')}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Spreadsheet apps execute cells that start with these characters; neutralise them.
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function summarise(events) {
  const sales = { count: 0, revenue: 0, discounts: 0, cost: 0, cash: 0, digital: 0, credit: 0, pos: 0, mobile: 0 };
  const voids = { count: 0, amount: 0, cost: 0 };
  const purchases = { count: 0, amount: 0 };
  const expenses = { count: 0, amount: 0 };
  const byEmployee = new Map();
  const items = new Map();

  for (const e of events) {
    const p = e.payload || {};
    if (e.type === 'sale') {
      const total = num(p.total);
      const cost = num(p.cost);
      sales.count++;
      sales.revenue += total;
      sales.discounts += num(p.disc);
      sales.cost += cost;
      if (p.pm === 'Cash' || p.pm === undefined) sales.cash += total; else sales.digital += total;
      if (num(p.paid, total) < total) sales.credit += total - num(p.paid, total);
      if (p.kind === 'mobile') sales.mobile++; else sales.pos++;
      const emp = byEmployee.get(e.actor) || { name: e.actor, sales: 0, revenue: 0 };
      emp.sales++;
      emp.revenue += total;
      byEmployee.set(e.actor, emp);
      for (const it of Array.isArray(p.items) ? p.items.slice(0, 40) : []) {
        const key = String(it.n || 'Item').slice(0, 80);
        const row = items.get(key) || { name: key, qty: 0, revenue: 0 };
        row.qty += num(it.q);
        row.revenue += num(it.q) * num(it.p);
        items.set(key, row);
      }
    } else if (e.type === 'void') {
      voids.count++;
      voids.amount += num(p.total);
      voids.cost += num(p.cost);
    } else if (e.type === 'purchase') {
      purchases.count++;
      purchases.amount += num(p.amount);
    } else if (e.type === 'expense') {
      expenses.count++;
      expenses.amount += num(p.amount);
    }
  }

  // Voided sales are reversed: their revenue and their cost both leave the day's figures.
  const netRevenue = sales.revenue - voids.amount;
  const netCost = sales.cost - voids.cost;
  const grossProfit = netRevenue - netCost;
  const netProfit = grossProfit - expenses.amount;
  return {
    sales: { ...sales, revenue: round2(sales.revenue), discounts: round2(sales.discounts), cost: round2(sales.cost), cash: round2(sales.cash), digital: round2(sales.digital), credit: round2(sales.credit) },
    voids: { count: voids.count, amount: round2(voids.amount), cost: round2(voids.cost) },
    purchases: { count: purchases.count, amount: round2(purchases.amount) },
    expenses: { count: expenses.count, amount: round2(expenses.amount) },
    grossProfit: round2(grossProfit),
    netRevenue: round2(netRevenue),
    netCost: round2(netCost),
    netProfit: round2(netProfit),
    byEmployee: [...byEmployee.values()].sort((a, b) => b.revenue - a.revenue).map(e => ({ ...e, revenue: round2(e.revenue) })),
    topItems: [...items.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10).map(i => ({ ...i, revenue: round2(i.revenue) })),
  };
}

function timeOf(ts) {
  const p = pktParts(ts);
  return `${p.dayStr} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

function buildCsv(events) {
  const header = ['Time (PKT)', 'Type', 'Reference', 'Employee', 'Payment', 'Amount', 'Discount', 'Cost', 'Note'];
  const rows = [header.map(csvCell).join(',')];
  for (const e of events) {
    const p = e.payload || {};
    if (!['sale', 'void', 'purchase', 'expense'].includes(e.type)) continue;
    const label = { sale: 'Sale', void: 'Void', purchase: 'Purchase', expense: 'Expense' }[e.type];
    const amount = e.type === 'sale' || e.type === 'void' ? num(p.total) : num(p.amount);
    rows.push([
      timeOf(e.ts), label, String(p.ref || p.sale_id || e.id), e.actor,
      p.pm || '', round2(amount), round2(num(p.disc)), round2(num(p.cost)), String(p.note || ''),
    ].map(csvCell).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

function row(label, value) {
  return `<tr><td style="padding:8px 10px;border-bottom:1px solid #e5eaf2;color:#5a6a80">${esc(label)}</td><td style="padding:8px 10px;border-bottom:1px solid #e5eaf2;text-align:right;font-weight:600">${esc(value)}</td></tr>`;
}

function buildReport(dayStr, events, { incidents = [], shopName = 'AI DG POS', generatedAt = Date.now() } = {}) {
  const s = summarise(events);
  const subject = `${shopName} · Daily Sales & Purchase Report · ${dayStr}`;
  const empRows = s.byEmployee.map(e => `<tr><td style="padding:6px 10px">${esc(e.name)}</td><td style="padding:6px 10px;text-align:right">${e.sales}</td><td style="padding:6px 10px;text-align:right">${esc(money(e.revenue))}</td></tr>`).join('') || '<tr><td colspan="3" style="padding:6px 10px;color:#5a6a80">No sales recorded.</td></tr>';
  const itemRows = s.topItems.map(i => `<tr><td style="padding:6px 10px">${esc(i.name)}</td><td style="padding:6px 10px;text-align:right">${round2(i.qty)}</td><td style="padding:6px 10px;text-align:right">${esc(money(i.revenue))}</td></tr>`).join('') || '<tr><td colspan="3" style="padding:6px 10px;color:#5a6a80">No items recorded.</td></tr>';
  const incCount = incidents.length;
  const html = `<!doctype html><html><body style="margin:0;background:#f3f6fb;font:14px/1.5 Segoe UI,Arial,sans-serif;color:#172338">
<div style="max-width:640px;margin:0 auto;padding:20px">
<div style="background:#10233f;color:#fff;border-radius:14px;padding:22px">
<div style="font-size:20px;font-weight:800;letter-spacing:1px">${esc(shopName)}</div>
<div style="color:#9eb4d4;margin-top:4px">Daily Sales &amp; Purchase Report · ${esc(dayStr)} (PKT)</div>
</div>
<div style="background:#fff;border-radius:14px;padding:18px;margin-top:14px">
<table style="width:100%;border-collapse:collapse">
${row('Sales (count)', s.sales.count)}
${row('Sales revenue', money(s.sales.revenue))}
${row('Voided sales (reversed)', `${s.voids.count} · ${money(s.voids.amount)}`)}
${row('Discounts given', money(s.sales.discounts))}
${row('Cost of goods sold (after voids)', money(s.netCost))}
${row('Gross profit', money(s.grossProfit))}
${row('Cash sales', money(s.sales.cash))}
${row('Digital / bank sales', money(s.sales.digital))}
${row('Unpaid (credit) amount', money(s.sales.credit))}
${row('Purchases (used phones and stock)', `${s.purchases.count} · ${money(s.purchases.amount)}`)}
${row('Expenses', `${s.expenses.count} · ${money(s.expenses.amount)}`)}
${row('Net profit (estimate)', money(s.netProfit))}
${row('AI Guardian alerts today', incCount)}
</table>
</div>
<div style="background:#fff;border-radius:14px;padding:18px;margin-top:14px">
<div style="font-weight:700;margin-bottom:6px">Sales by employee</div>
<table style="width:100%;border-collapse:collapse"><tr style="color:#5a6a80;text-align:left"><th style="padding:6px 10px">Employee</th><th style="padding:6px 10px;text-align:right">Sales</th><th style="padding:6px 10px;text-align:right">Revenue</th></tr>${empRows}</table>
</div>
<div style="background:#fff;border-radius:14px;padding:18px;margin-top:14px">
<div style="font-weight:700;margin-bottom:6px">Top items</div>
<table style="width:100%;border-collapse:collapse"><tr style="color:#5a6a80;text-align:left"><th style="padding:6px 10px">Item</th><th style="padding:6px 10px;text-align:right">Qty</th><th style="padding:6px 10px;text-align:right">Revenue</th></tr>${itemRows}</table>
</div>
<p style="color:#5a6a80;font-size:12px;margin:14px 4px">The full list of sales, voids, purchases and expenses is attached as a CSV file. Generated ${esc(timeOf(generatedAt))} PKT.</p>
</div></body></html>`;
  const text = [
    `${shopName} - Daily Sales & Purchase Report - ${dayStr} (PKT)`,
    `Sales: ${s.sales.count} (${money(s.sales.revenue)})`,
    `Gross profit: ${money(s.grossProfit)}`,
    `Voided: ${s.voids.count} (${money(s.voids.amount)})`,
    `Purchases: ${s.purchases.count} (${money(s.purchases.amount)})`,
    `Expenses: ${s.expenses.count} (${money(s.expenses.amount)})`,
    `Net profit (estimate): ${money(s.netProfit)}`,
    `AI Guardian alerts: ${incCount}`,
  ].join('\n');
  const csv = buildCsv(events);
  return { day: dayStr, subject, summary: s, html, text, csv, csvName: `sales-purchases-${dayStr}.csv`, alerts: incCount };
}

module.exports = { buildReport, summarise, buildCsv, csvCell, esc, money };

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pktDay, pktInstant, addDays, pktHourFraction } = require('../../server/time');
const { buildReport, buildCsv, csvCell, esc } = require('../../server/reports');

test('PKT is UTC+5 with no daylight saving: 05:00 PKT is 00:00 UTC', () => {
  const at05 = pktInstant('2026-12-22', 5, 0);
  assert.equal(new Date(at05).toISOString(), '2026-12-22T00:00:00.000Z');
  const midnight = pktInstant('2026-12-22', 0, 0);
  assert.equal(pktDay(midnight - 1), '2026-12-21', 'one millisecond before PKT midnight is still the previous day');
  assert.equal(pktDay(midnight), '2026-12-22');
  assert.equal(pktDay(at05), '2026-12-22');
});

test('day arithmetic crosses month and year boundaries', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29', 'leap day handled');
});

test('hour fraction used for time-of-day features', () => {
  const ms = Date.UTC(2026, 11, 21, 6, 30, 0); // 11:30 PKT
  assert.equal(pktHourFraction(ms), 11.5);
});

const day = '2026-12-20';
const t = h => pktInstant(day, h, 0);
const events = [
  { id: 's1', type: 'sale', actor: 'Ali', ts: t(10), payload: { total: 1000, cost: 600, disc: 50, paid: 1000, pm: 'Cash', kind: 'pos', items: [{ n: 'Cable', q: 2, p: 500 }] } },
  { id: 's2', type: 'sale', actor: 'Sara', ts: t(12), payload: { total: 25000, cost: 20000, disc: 0, paid: 10000, pm: 'Easypaisa', kind: 'mobile', items: [{ n: 'Phone <script>x</script>', q: 1, p: 25000 }] } },
  { id: 'v1', type: 'void', actor: 'Ali', ts: t(13), payload: { total: 1000, cost: 600, sale_id: 's1' } },
  { id: 'b1', type: 'purchase', actor: 'Owner', ts: t(14), payload: { amount: 8000, model: 'Samsung A15' } },
  { id: 'e1', type: 'expense', actor: 'Owner', ts: t(15), payload: { amount: 300, note: '=HYPERLINK("http://x","go")' } },
];

test('report totals: revenue, cost, voids reversed, purchases kept separate, expenses reduce profit', () => {
  const r = buildReport(day, events, { incidents: [{ id: 'i1' }] });
  const s = r.summary;
  assert.equal(s.sales.count, 2);
  assert.equal(s.sales.revenue, 26000);
  assert.equal(s.voids.count, 1);
  assert.equal(s.voids.amount, 1000);
  assert.equal(s.netRevenue, 25000, 'voided revenue is reversed');
  assert.equal(s.netCost, 20000, 'voided cost is reversed (20600 - 600)');
  assert.equal(s.grossProfit, 5000);
  assert.equal(s.purchases.amount, 8000, 'purchases are not counted as expenses');
  assert.equal(s.expenses.amount, 300);
  assert.equal(s.netProfit, 4700);
  assert.equal(s.sales.digital, 25000);
  assert.equal(s.sales.cash, 1000);
  assert.equal(s.sales.credit, 15000, 'unpaid balance on the mobile sale');
  assert.equal(r.alerts, 1);
  assert.match(r.subject, /2026-12-20/);
});

test('CSV neutralises spreadsheet formulas and quotes every cell', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+1+1'), `"'+1+1"`);
  assert.equal(csvCell('-cmd'), `"'-cmd"`);
  assert.equal(csvCell('@SUM(A1)'), `"'@SUM(A1)"`);
  const csv = buildCsv(events);
  assert.ok(csv.split('\r\n')[0].startsWith('"Time (PKT)"'));
  assert.ok(csv.includes('"\'=HYPERLINK'), 'expense note is neutralised');
  assert.equal(csv.split('\r\n').filter(Boolean).length, 1 + 5, 'header plus five rows');
});

test('HTML report escapes item names (no script injection in the email)', () => {
  const r = buildReport(day, events, {});
  assert.ok(!r.html.includes('<script>x</script>'));
  assert.ok(r.html.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.equal(esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
});

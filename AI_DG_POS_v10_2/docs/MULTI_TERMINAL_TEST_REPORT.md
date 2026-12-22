# Multi-terminal test report (central stock, v10.1)

## 1. What these tests are, and are not

These tests run **real HTTP requests** from **25 separately signed-in terminals** (each with its own session, CSRF token and approved terminal id) against **one central server process**. They prove that the server's stock rules hold under concurrent load.

They do **not** prove that the POS screens share stock. The POS does not yet send stock transactions (see `CENTRAL_STOCK_ARCHITECTURE.md` §8). They also do not use real tills, Wi-Fi, a real network drop, TLS, printers or barcode hardware.

Environment: Linux x86_64 sandbox, 1 vCPU, Node.js 22.24.0. The load generator and the server share the same CPU.

## 2. Concurrency results (`tests/integration/stock-concurrency.test.js`): 6 of 6 pass

| Scenario | Result | Duration (incl. setup) |
|---|---|---|
| 25 terminals send 200 sale requests for one product (50 units) at the same time | **50 applied (201), 150 refused (409, insufficient-stock), 0 other status codes**. Final quantity 0. Sale movements total −50. Opening stock plus all movements equals the quantity. `PRAGMA integrity_check` = ok | 6,223 ms |
| 50 identical retries (same key) sent in parallel by 25 terminals | **1 applied, 49 answered as duplicate**. Stock fell by one | 5,605 ms |
| A response lost after the server committed the sale (the terminal aborted and never read the answer) | The retry with the same key returns "duplicate". Stock fell by exactly one | 514 ms |
| Server restarted on the same data folder | Snapshot identical before and after. The key used before the restart is still known (duplicate). A new sale succeeds and the ledger stays consistent | 815 ms |
| 25 terminals send 100 two-product sales at the same time | After the burst every terminal's snapshot equals the central database exactly | 6,684 ms |
| Backup and restore drill with the stock tables | Integrity ok; restored counts equal the backup's counts for `stock_products` and `stock_movements` | 741 ms |

The 200-request burst is run with all 25 terminals starting together; the durations above include signing in the terminals and approving them, which is most of the time.

## 3. Functional results (`tests/integration/stock.test.js`): 11 of 11 pass

Covers: creation with opening stock and a matching ledger; idempotency (applied once, duplicate retry, 422 for reused key); rejection with the exact reason and a stable retry answer; staff limits; adjustments (reason, non-zero delta, expected version); negative stock policy (off by default, flagged when allowed); terminal approval, revocation and re-approval; an **offline queue replayed after reconnect** (3 applied, 2 refused, a second replay changes nothing, never negative); multi-line atomicity; sessions ending; audit chain verification.

## 4. Requirement status

| Requirement | Status | Note |
|---|---|---|
| Concurrent stock updates | PASS (server level) | §2 |
| Simultaneous sales of one product | PASS (server level) | §2, first row |
| Duplicate requests | PASS (server level) | §2, rows 2 and 3 |
| Network interruption | PASS for a simulated lost response | A real Wi-Fi drop was not reproduced |
| Server restart | PASS | §2, fourth row |
| Multi-terminal synchronisation | PASS at HTTP level; **NOT PASSED for the POS screens** | POS integration not built |
| Permission enforcement | PASS (server level) | Functional tests |
| Backup and restore | PASS (stock tables in the drill) | Functional and concurrency tests |
| Offline-to-online reconciliation | PASS for the server rules; **NOT PASSED for the POS** | The POS does not queue stock transactions yet |

## 5. Limitations of the 25-terminal test

- One server process; no cluster and no multiple writers.
- No real POS screens, devices, networks, TLS or printers.
- Timings come from one shared vCPU and will differ on real hardware. They are not a capacity figure.
- The terminals are simulated HTTP clients. Their behaviour in a real till (typing, scanning, printing) is not tested.

## 6. What would make this a real multi-terminal test

1. The POS sends stock transactions (requires the product-identity change in §7 of the architecture document).
2. Two or more real devices on a LAN, served over HTTPS, doing the same sales in an agreed script.
3. The same checks as in §2, read from the central database afterwards.

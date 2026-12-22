# Central stock architecture (v10.1)

## 1. Status

- **Implemented and tested on the server:** the central stock ledger, atomic and idempotent transactions, the device approval list, owner and staff permissions, the negative-stock policy, the movement ledger and its consistency check, the audit trail, backups that include the stock tables, and HTTP routes for all of them.
- **Not implemented:** the POS screens do not yet send their sales or purchases to the central ledger. Today a till still changes only its own copy of stock. Owner screens for stock and terminal approval are also not built yet; the owner uses the API for them. See `KNOWN_LIMITATIONS.md`.

## 2. Goals and how they are met

| Requirement | How it is met | Verified by |
|---|---|---|
| One authoritative stock database | A single `stock_products.qty` per product, on the server | Functional and concurrency tests |
| Several authorised terminals | Owner approves each terminal by id (`X-Device-Id`); revoked terminals are refused at once | "terminals must be approved ..." |
| Owner and staff RBAC | Staff may sell; purchases, adjustments, products, policy and terminals are owner-only | "staff can sell but cannot buy stock ..." |
| Consistent quantities across terminals | Every terminal reads the same snapshot; the snapshot equals the central table | "after a burst every terminal sees the same quantities ..." |
| Atomic sales and purchases | Each transaction runs in one database transaction (`BEGIN IMMEDIATE`); if any line fails, none is applied | "a multi-line sale is atomic ..." |
| No negative stock unless the Owner permits it | Checked inside the transaction; the policy is off by default and is audited when changed | "negative stock needs an explicit Owner permission ..." |
| Duplicate sales prevented | Idempotency keys: a repeated key returns the stored answer, and a key reused with other content is refused (422) | "a sale is applied once ...", "50 identical retries ..." |
| Simultaneous sales of one product | Transactions are serialised by the database; 200 concurrent requests never oversell | "25 terminals selling the same product ..." |
| Conflict detection and clear messages | Reasons: `insufficient-stock` (with available and requested), `unknown-product`, `version-changed` (with current and expected version) | Functional tests |
| Synchronisation after a network interruption | A terminal retries with the same key; the server answers "duplicate" without a second change | "a response lost after the server committed ..." |
| Audit log for stock | `stock_*` entries in the hash-chained audit log; `GET /api/audit/verify` recomputes the chain | "the audit chain still verifies ..." |
| HTTPS/TLS in deployment | **Not implemented in this build.** Required before any use over a network (see SA-07) | Not tested |
| Session expiry and device authorisation | Existing session rules (idle 30 min, absolute 12 h, CSRF) plus the terminal approval list | "stock calls need a live session", terminal tests |
| Safe recovery after a server restart | State is in SQLite (WAL). Snapshot, ledger and idempotency records survive a restart | "a server restart keeps the stock ..." |

## 3. Data model

| Table | Purpose | Key rules |
|---|---|---|
| `stock_products` | Current quantity and prices per product | `id` is a server-generated UUID; `qty` changes only through transactions; `version` increases on each change; barcode is unique when present |
| `stock_transactions` | One row per idempotency key, applied or rejected, with the stored answer | `idem_key` is the primary key; `request_hash` (SHA-256 of the normalised request) detects a reused key |
| `stock_movements` | Movement ledger: every product change with its delta and the quantity after it | Opening stock is recorded as a movement with key `opening-<product id>` |
| `stock_devices` | Approved terminals | `revoked` flag; re-approval is allowed after revocation |
| `stock_settings` | Policy values (for example `allow_negative`) | Changed by the owner only |

**Invariant:** for every product, opening stock plus the sum of its movements equals `qty`. `ledgerCheck()` returns this per product, and the tests assert it after every scenario.

## 4. Transaction rules

1. Validate the request: kind (`sale`, `purchase`, `adjust`), idempotency key (12 to 80 safe characters), 1 to 50 lines, whole-number quantities.
2. Check role: any approved terminal may sell; only the owner may purchase or adjust.
3. Check the terminal: approved and not revoked.
4. Inside one database transaction:
   - If the key exists with the same request, return the stored answer (`duplicate`). If the key exists with a different request, return 422.
   - Add up the deltas per product (a transaction may name a product twice).
   - Check every product: it exists; if an expected version is given, it matches; the result is not negative unless the policy allows it.
   - If any check fails, **store the rejection** under the key and change nothing (409). A retry gets the same rejection.
   - Otherwise update every product, write one movement per product and the applied record, and write the audit entry (201).

Rejections are final for their key. To retry a sale after stock was added, the terminal must send a **new** key. The owner decides how to resolve it.

## 5. API

| Method and path | Who | Purpose |
|---|---|---|
| `GET /api/stock/snapshot` | any approved terminal | Current products, quantities and versions |
| `POST /api/stock/transactions` | sale: any approved terminal; purchase and adjust: owner | Apply a transaction (201 applied, 200 duplicate, 409 rejected, 422 key reused) |
| `POST /api/stock/products` | owner | Create a product with opening quantity |
| `PUT /api/stock/products/:id` | owner | Change name, barcode or prices (not quantity) |
| `PUT /api/stock/policy` | owner | Allow or refuse negative stock |
| `POST /api/stock/devices` | owner | Approve a terminal `{ id, name }` |
| `GET /api/stock/devices` | owner | List terminals |
| `POST /api/stock/devices/:id/revoke` | owner | Revoke a terminal |
| `GET /api/stock/transactions` | owner | Recent transactions with their status |

Every route except the product, policy and terminal routes needs a session. The terminal routes also need `X-Device-Id`. Changes need the session's CSRF token.

## 6. Concurrency model

- The server is one process. Each transaction is a single synchronous database transaction, so no two transactions interleave.
- A multi-process or clustered deployment would need a database that serialises writers across processes. This build does not provide one.

## 7. Product identity (blocker for POS integration)

The POS identifies products by a local sequence number (`DB.seq`) stored on each device. Two tills can create different products with the same number. Central stock therefore cannot safely accept the POS's product ids.

Options:
1. **Recommended:** the owner creates products on the server, which assigns UUIDs. Each till keeps a mapping from its local id to the central id, and sales carry the central id.
2. A migration that renumbers local products into the central id space on first sync, with an owner review.

Neither option is implemented. Until one is, the POS must not send stock transactions.

## 8. Planned POS integration (not built)

- A sale that is valid online is checked against the snapshot before it is completed. The till asks for the central decision and shows the reason if it is refused.
- A sale made offline is queued with its key (see `OFFLINE_SYNC_GUIDE.md`) and sent when the server is reachable.
- The till shows central quantities (last snapshot minus its own pending sales) and never writes the central quantity directly.

## 9. Backups

The backup snapshot includes `stock_products`, `stock_transactions` and `stock_movements` in its row counts. The restore drill compares those counts, so a restored stock ledger is checked as well (test "the stock tables and the backup of them pass ...").

## 10. Scale

Measured on one vCPU shared with the load generator: 200 concurrent sale requests from 25 terminals completed correctly, with the 25-terminal setup included in the same test (see `MULTI_TERMINAL_TEST_REPORT.md`). This is evidence of correctness, not a capacity figure for a shop.

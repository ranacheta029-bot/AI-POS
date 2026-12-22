# Security audit: v10.1 changes

## 1. Scope and method

Reviewed in this round: the legacy restore path (module, bridge and loader changes), the central stock ledger and its routes, the terminal approval list, and the backup changes. Method: code review against the threat model in `SECURITY.md`, plus the automated tests listed below. Carried-over items from v10 are listed in §4.

Not done: a third-party penetration test, fuzzing of the restore parser on hostile files, and review of the v9 code beyond the parts the restore uses.

## 2. Findings

| ID | Severity | Finding | Status | Evidence |
|---|---|---|---|---|
| SA-01 | High | v10 restore overwrote the device's vault before checking the password or the data, and kept no copy of the previous vault. A wrong or damaged file could destroy existing data. | **Fixed.** Staged checks, password verification, confirmation, a rollback copy, and startup recovery | Legacy restore unit tests (wrong password, damaged data, existing data, interrupted commit, recovery); desktop restore checks |
| SA-02 | High | Staff role mismatch: the POS uses `staff`, the server accepted only `employee`. Staff enrolment would have failed in real use. The earlier test had used the wrong name and hid the problem. | **Fixed** at the boundary; the UI test now uses the POS role name | UI smoke test "staff member signs in ..." |
| SA-03 | Medium | The restore control could appear on the sign-in screen, or be missing when the bridge loaded after the first-run screen. | **Fixed**: shown only on the first-run screen, and applied to a screen already on display | Desktop restore check "first-run screen offers ..." |
| SA-04 | Medium | Terminal identity is a client-generated id. The owner's approval is the only control; there is no hardware attestation. A copied id is usable once the owner approves it. | **Open (mitigated).** Owner approval and immediate revocation. Recommended: a per-approval secret | Terminal tests (unknown, revoked, re-approved) |
| SA-05 | Medium | Idempotency keys are chosen by the client, so a terminal could create many keys and grow the table. | **Open (mitigated).** Requests are rate-limited and need an approved terminal and a session. Recommended: a retention rule | Rate-limit tests (existing) |
| SA-06 | Medium | Concurrency safety relies on one server process and synchronous database transactions. A second writer process would need its own serialisation. | **Open (design).** Documented in the architecture | Concurrency tests |
| SA-07 | High | No TLS in this build. Plain HTTP on a shop network would expose sessions and stock changes. Biometric sign-in also needs HTTPS off localhost. | **Open.** Deployment requirement | Not tested |
| SA-08 | Medium | The existing POS page still allows inline scripts (`script-src 'unsafe-inline'`). | **Open** (carried over from v10) | Headers tests |
| SA-09 | High | POS product ids are device-local. Naively sending them to central stock would merge different products. | **Open.** Blocks POS integration until the identity change is made | Architecture §7 |
| SA-10 | Low | The previous vault copy kept for rollback stays in the browser's storage until the next restore. It is encrypted, but it doubles the storage used. | **Open.** Planned: clear it after the owner confirms the restore | Legacy restore tests (copy is stored) |
| SA-11 | Info | The restore password is typed into the page, used only to derive keys in memory, and is not stored. | Verified by code review | Module source |
| SA-12 | Info | Fixture passwords (`Owner#Fixture1`, `Ali#Fixture1`) and the fixture data are synthetic and test-only. No real credentials or customer data are in the project. | Verified by review | `tests/fixtures/legacy-v9/README.md` |
| SA-13 | Low | Stock quantities are integers within ±100,000 per line, and prices are capped at 10,000,000. Larger values are refused by the input rules. | Implemented | Route validation tests |

## 3. Controls added in this round

- Restore: password and data checks before any write; a rollback copy; a marker for interrupted writes; startup recovery.
- Stock: one database transaction per request; idempotency keys with request fingerprints; stored rejections; per-product conflict reasons; owner-only money and quantity changes; device approval and revocation; audit entries for every change; backup of the stock tables.
- Input rules for stock: strict schemas (unknown fields refused), key format, quantity and price limits, one reason for every adjustment.

## 4. Open items carried from v10 (see `SECURITY.md`)

Inline handlers and the CSP exception; in-memory rate limits and sessions; master-key custody; no third-party penetration test; TLS.

## 5. Recommended before any shop-wide use

1. Fix SA-07 (HTTPS for every device that is not the server computer).
2. Fix SA-09 before connecting the POS to central stock.
3. Decide on SA-04 and SA-05 controls (per-approval device secrets; key retention).
4. Commission a penetration test covering the restore parser, the stock API and the terminal approval flow.


## 6. v10.2 development-candidate delta

- SA-09 is addressed for the **accessory stock path only** through a local-ID to central UUID mapping. It is not addressed for IMEI handset stock; central mode blocks handset sales and handset purchases to avoid false shared-stock claims.
- SA-07 now has configurable HTTPS server support. This is not a completed deployment control until the Owner installs a certificate trusted by all terminals and verifies hostname/certificate trust on each device.
- SA-04 remains open: the install ID is client-generated and not hardware-attested. Owner approval/revocation is a mitigation, not hardware binding.
- SA-05 remains open: idempotency key retention/cleanup is not implemented.
- SA-08 remains open: the legacy app uses inline scripts, inline styles and inline event handlers. Removing `unsafe-inline` without breaking the app requires a wider migration.
- The central-stock bridge and HTTPS code passed static syntax checks, but dependency-based integration/security tests could not run because dependency installation timed out and `express` was unavailable. No real LAN or multi-terminal POS test is claimed.

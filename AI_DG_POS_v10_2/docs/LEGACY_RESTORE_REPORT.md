# Legacy restore report: v9 backup.txt into v10

## 1. Status at a glance

| Item | Status | Evidence |
|---|---|---|
| Genuine v9 backup.txt from a real shop | **BLOCKED**: no such file was supplied | Skipped test "genuine v9 backup.txt from a real shop" (reason printed) |
| v9 backup made by the unmodified v9 source, opened and restored by v10 | PASS (synthetic data, test-only passwords) | 13 unit tests, 16 desktop checks |
| Complete v9 backup needs no migration | PASS | Unit test "plan: correct password ..." (no changes listed, original bytes kept) |
| Legacy gaps (missing collections, categories, record counter) | PASS (simulated legacy backup) | Unit test "legacy schema ..." (changes listed, re-sealed, second pass idempotent) |
| Other legacy format versions (v other than 1, very old builds) | NOT TESTED: no sample available | None |
| Failed restore never destroys existing data | PASS | Wrong password, damaged data, damaged account, unsupported version, missing owner, existing data, desktop check "refused restore leaves the existing data untouched" |
| Interrupted restore | PASS for a simulated interruption; a real power cut was not reproduced | Commit rollback test; startup recovery test; desktop check "interrupted restore is rolled back on the next start" |
| Duplicate records | PASS: reported, never removed | Unit test; desktop check "repeated customer id is reported, not removed" |
| Encryption and integrity | PASS: damaged data refused before anything is written | AES-GCM authentication tests (damaged data, altered account key) |

No claim of compatibility with a real v9 shop backup is made. Compatibility is verified only for a v9 backup produced by the unmodified v9 source.

## 2. Inspection findings

**v9 backup format.** v9 "Share backup" writes `HKV.get("vault")`, a JSON text. Its envelope is `{ v: 1, shop, users: [{ n, r, s, i, w }], db: { iv, ct }, rec? }`. Roles are `owner` and `staff`. `db` is the encrypted shop data (`DB`). Each account wraps the data key with a key derived from its password (PBKDF2-SHA256, `i` iterations, 600,000 for accounts created by v9's current code, 300,000 for older ones). The shop data must contain the arrays `sales, instpay, att, audit, cashclose, cpay, invoices, stock, purchases, mobiles, usedbuy, repairs, inst, customers, returns, expenses, salary`, plus `cats`, `rack`, the objects `budget, rates, pay`, and a counter `seq >= 1`.

**v9 restore.** v9 checks the envelope, keeps a copy of the previous vault in `hubosPreRestore`, and writes the new vault. A wrong password or damaged data is only discovered at sign-in.

**v10 before this change.** The first-run restore wrote the vault immediately after checking the envelope. It did not check the password or the data, and kept no copy of the previous vault. A wrong or damaged file could therefore replace data without any way back. This is finding SA-01 in `SECURITY_AUDIT.md`, and it is fixed.

## 3. What the restore does now

1. **Read and check the file** (no writes): text, JSON, envelope rules with a reason for every refusal.
2. **Open with the password** of an Owner account from the backup, using the same derivation as sign-in. A wrong password is refused.
3. **Decrypt the shop data** with AES-GCM authentication. Damaged data is refused as damaged.
4. **Normalise older backups**: add missing empty collections, default categories and the record counter. Existing values are never changed. The data is re-sealed only when something was added.
5. **Refuse if the device already has shop data.** Existing data is never replaced.
6. **Show the numbers and ask for confirmation.** Nothing is written before the Owner confirms.
7. **Commit in three durable steps**: store the previous vault and a "writing" marker, write the new vault, read it back and mark "done". Any failure puts the previous vault back.
8. **On startup**, a restore still marked "writing" is rolled back before the app opens, and the Owner is told.

## 4. Test environment

- Unit tests use the fixture files read-only. Their checksums were recorded before and after the test runs:
  - `v9-generated-backup.txt`: `1b6419b6aaa1b9cb1fbf8f662cc6ec496890c8bc38cac15820ad3b19ad751ed3`
  - `v9-generated-expected.json`: `fc4a8c182156f643552a8d4023ccbae06af6c3ca5d40e61c2d7d8f57879e5a15`
- The v9 fixture was produced by running the **unmodified** v9 app (`legacy/web-source-v9/index.html`) in Electron, using a disposable profile, with synthetic data and test-only passwords. Its records are typed in through the v9 app's own code and saved with its own vault writer.
- The desktop test starts a new server with a new data folder and a new browser profile, so nothing from earlier runs is reused.

## 5. Migration and totals: v9 snapshot compared with the restored v10 app

| Measure | v9 snapshot | v10 after restore (live app) |
|---|---|---|
| Shop name | Fixture Mobile Hub | Fixture Mobile Hub |
| Accounts (Owner) | 2 (1) | 2 (1) |
| Products | 3 | 3 |
| Stock units | 65 | 65 |
| Stock at cost / at sale price | 16,540 / 32,000 | 16,540 / 32,000 |
| Customers (incl. 1 repeated id) | 3 | 3 |
| Suppliers (used-phone sellers and stock suppliers) | 2 | 2 |
| Used-phone purchases | 1 | 1 |
| Stock purchases | 1 | 1 |
| Sales | 3, total 42,900 | 3, total 42,900 |
| Expenses | 1, total 15,000 | 1, total 15,000 |
| Paper width | 80 mm | 80 mm |
| Record counter (seq) | 12 | 12 |

Settings are compared only for shop name, paper width and the record counter. Footer text, categories and budgets are restored unchanged but are not compared value by value. This is a known limitation.

## 6. Results

- Unit tests (legacy restore): 14 tests, 13 pass, 1 BLOCKED.
- Desktop restore test (`npm run test:restore-desktop:linux`): 16 of 16 pass, no console errors.
- The v10 build was not changed by these tests. The app's own sign-in, sync and stock flows remain as tested in `TEST_REPORT.md`.

## 7. What is still needed for a real compatibility claim

1. A **genuine v9 backup.txt** from a shop or a test device, made with the old app's "Share backup".
2. Its Owner password, entered **only in your own terminal** through the environment variable described in `tests/fixtures/legacy-v9/USER-PROVIDED/README.txt`. Do not send passwords in chat.
3. A run of `npm test`. The blocked test must then pass, and the desktop restore should be repeated with the same file.

Passwords, Gmail secrets, private keys and production customer data must never be pasted into chat or committed to the project.

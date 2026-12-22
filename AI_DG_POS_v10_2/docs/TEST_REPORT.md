# Test report — AI DG POS v10

## v10.1 update (read this first)

- Automated suite: **82 tests, 81 pass, 1 BLOCKED** (the genuine v9 backup, which has not been supplied). Groups: unit 34 (including 14 legacy-restore tests), integration 33 (including 11 functional and 6 concurrency stock tests), security 15.
- UI smoke test: 37 of 37 pass (after the loader and bridge changes).
- Desktop restore test with the v9 fixture (made by the unmodified v9 app): 16 of 16 pass, no console errors.
- Central stock and concurrency results: `MULTI_TERMINAL_TEST_REPORT.md`. Restore results: `LEGACY_RESTORE_REPORT.md`. Security: `SECURITY_AUDIT.md`.
- The load test below was run on v10 and was not repeated after the stock changes.

The sections below describe the v10 results.

Environment for every result below: Linux x86_64 sandbox, 1 vCPU, 3.9 GB RAM, Node.js 22.24.0, Electron 45.8.2 (Chromium 156, Node 24.24.0), server clock on Asia/Karachi. Results vary between machines and runs; re-run with `npm test`, `npm run test:desktop:linux` and `npm run loadtest`.

## 1. Automated tests (`npm test`): 51 of 51 passed

| Suite | Tests | Result | What it covers |
|---|---|---|---|
| Unit: cryptography | 7 | pass | AES-256-GCM round trip, tamper and wrong-key rejection, HKDF purpose separation, scrypt verifiers, master key validation, hash-chained audit log (edit and deletion detected) |
| Unit: AI Guardian model | 7 | pass | Isolation Forest detection quality on injected anomalies (AUC ≥ 0.97), reproducible scores for a fixed seed, robust statistics, velocity features, silence during warm-up, alert on an extreme sale, backfilled history never alerts |
| Unit: time and reports | 6 | pass | PKT offset and midnight boundary, day arithmetic, hour features, report totals (voids reversed from revenue and cost, purchases not expenses), CSV formula-injection protection, HTML escaping |
| Integration: core | 8 | pass | Owner bootstrap, login, CSRF; staff enrolment and role limits; idempotent event ingestion and timestamp clamping; AI Guardian incident, encrypted incident file, live SSE alert, acknowledgement; failed sign-ins recorded and learned; encrypted backups, restore drill, tamper refusal, download; product lookup with cache and offline mode; audit verification and tamper detection |
| Integration: Gmail and biometrics | 8 | pass | OAuth start and PKCE-verified callback (single use), status, Google not configured (503), recipient validation, report delivery with correct subject, sender and CSV attachment, retry after a transient error, revoked access reported as "connect again", 05:00 PKT scheduler (not early, once per day, catch-up after a missed run, disabled schedule); WebAuthn registration and sign-in with a software authenticator, replay, wrong origin, wrong RP ID, cloned-counter detection, no account enumeration, staff cannot see owner credentials |
| Security | 15 | pass | Headers (CSP, nosniff, frame denial, referrer, COOP, permissions, no server banner, no-store API, HSTS only on https); Secure, HttpOnly, SameSite=Strict cookies; generic login errors; lockout after five failures and release after 15 min; session rotation, logout, idle and absolute timeouts; CSRF, cross-site origin block; JSON-only input, malformed JSON, body limit; staff refused owner actions with audit entries; enrolment abuse (no self-registered owner, single-use approvals, no role escalation); SQL-style and path-traversal input refused; no stack traces in errors; rate limit with Retry-After; encryption at rest (no plaintext in database, incident or backup files); stored verifier is not the login key |

## 2. Electron UI smoke test (`npm run test:desktop:linux`): 37 of 37 passed

Runs the real POS page inside the desktop shell against the real server. Checks use visible page text only.

- Page loads from the local server; the desktop bridge is present; the first-run setup appears, with a button to restore a backup.txt from the old app.
- Owner account created, recovery key shown and continued, owner signed in to the server.
- Owner navigation shows Gmail Reports, AI Guardian (renamed), Encrypted Backups and Biometric Sign-in; the sync status line reports the connection.
- Desktop view is on by default and the desktop layout rules apply.
- Owner-created custom window appears in the owner's navigation; help and password windows open.
- A sale on the till syncs to the server and the outbox empties (events 0 → 1).
- Settings offer 85 mm paper; Gmail page shows the connect button and the 05:00 schedule; the AI Guardian page shows the Isolation Forest models; Encrypted Backups renders, creates a backup on the server, and the restore drill passes.
- Biometric sign-in set up through a virtual platform authenticator with the PRF extension; the credential is stored on the server; the login screen offers fingerprint or face sign-in; signing in with it unlocks the vault and starts a WebAuthn session.
- A staff account (POS role "staff", mapped to the server role "employee") is created by the owner, signs in with its password, the server gives it the staff role, the owner pages and owner-created windows are not visible, Biometric Sign-in is visible, and the owner endpoints return HTTP 403.
- The POS shows the camera and scanner panel, and barcode lookup answers offline without breaking the screen. No JavaScript errors reached the console.
- A vault created by this build passes the same envelope check the app uses before a restore.

Screenshots: `docs/screenshots/`. Raw results: `docs/ui-smoke-results.json`.

## 3. Load test (`npm run loadtest`)

25 terminals sign in, then (a) read `GET /api/auth/me` for 10 s and (b) post one sale per request for 20 s as fast as they can. The server runs in its own process; the load generator (autocannon) runs in another. Both share the one vCPU, so these numbers are a floor, not a ceiling.

| Scenario | Requests / s | p50 | p90 | p99 | max | Non-2xx | Socket errors | Timeouts |
|---|---|---|---|---|---|---|---|---|
| Authenticated reads | 2,168 | 10 ms | 19 ms | 36 ms | 268 ms | 0 | 0 | 0 |
| Sales posted by 25 terminals | 857 | 22 ms | 57 ms | 82 ms | 512 ms | 0 | 0 | 0 |

After the sales run: 17,156 events stored (17,131 completed requests plus 25 in flight when the timer stopped), decrypted in 356 ms, day report built in 160 ms, database 5,820 KB plus 4,056 KB WAL. The AI Guardian raised 73 incidents, because deliberate bursts of about 35 sales per second from one employee are abnormal, and the alerts were produced as designed.

Capacity: a shop of 2,000 customers a day averages about 0.02 sales per second. The measured sustained rate was 857 per second on one shared vCPU. The worst-case latency (512 ms) is consistent with periodic SQLite checkpoints and model retraining every 200 events. Those costs are the next place to tune under a real, longer load.

Raw results: `docs/load-test-results.json`.

## 4. Not verified in this build

- Real fingerprint, face or Windows Hello hardware (virtual authenticator used).
- A real Google account and sending from it (mock Google used).
- Restoring a real backup.txt written by the v9 app (the restore check was tested on a vault created by this build).
- Physical printers at 58, 80 and 85 mm, and the camera barcode scanner on a device.
- Android APK build and signing; Windows, macOS or Linux installers.
- Multi-hour soak tests, disk-full behaviour, and a third-party penetration test.

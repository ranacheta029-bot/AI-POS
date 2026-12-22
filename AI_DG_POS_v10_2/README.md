# AI DG POS — v10

**اردو خلاصہ:** یہ v10.2 development candidate آپ کی پرانی POS ایپ کا وہی ڈیزائن اور وہی کوڈ سسٹم رکھتا ہے۔ اس میں چار فیچرز اب حقیقت میں کام کرتے ہیں: **AI Guardian** (Isolation Forest مشین لرننگ ماڈل کے ساتھ)، **روزانہ 05:00 PKT پر Gmail رپورٹ**، **فنگر پرنٹ / چہرے سے سائن اِن** (WebAuthn)، اور **ڈیسک ٹاپ ایپ** (Electron)۔ ساتھ میں سرور پر انکرپشن، انکرپٹڈ بیک اپ اور ریسٹور ڈرِل، تبدیلی نہ ہونے والا آڈٹ لاگ، سیکیورٹی ٹیسٹ، UI ٹیسٹ اور لوڈ ٹیسٹ شامل ہیں۔ جو چیزیں ابھی ثابت نہیں ہوئیں وہ آخر میں صاف لکھی ہیں۔

> **v10.2.1 status — offline Android debug build candidate. The Android wrapper now bundles the POS web assets inside the APK and opens them through AndroidX WebViewAssetLoader; it no longer requires a hosted SHOP_ORIGIN. It is not yet a verified production release: a successful CI build and physical-device tests are still required.** This package adds accessory POS sale/purchase hooks for the central stock ledger, terminal approval UI, a persistent pending/rejected stock queue, and configurable HTTPS. The central ledger does not yet cover IMEI handset stock. Offline queued sales are not confirmed until the server accepts them. HTTPS requires a certificate trusted by every terminal. The full dependency-based test suite could not be run in the current build environment; see `docs/V10_2_IMPLEMENTATION_REPORT.md`. Android APK build execution, real-device tests, genuine v9 backup verification, CSP inline-script removal and third-party penetration testing remain outstanding. Do not use this candidate as the only live shop database.

## What is in this build

| Area | What it does | How it was checked |
|---|---|---|
| POS screens | Original design and code kept. Sync bridge and new pages added without restyling. | UI smoke test in Electron |
| Shop server | Express 5 + Helmet, `node:sqlite`, encrypted events, owner and staff roles | 51 automated tests, security suite |
| AI Guardian | Isolation Forest per event type (sales, voids, price edits, deletes, failed sign-ins), learns this shop's normal pattern, explains each alert in plain language, writes an encrypted incident file, alerts the owner live and by email for high risk | Unit tests on detection quality (AUC ≥ 0.97), integration test of the full path |
| Gmail reports | Google OAuth 2.0 with PKCE, `gmail.send` scope only, daily report at 05:00 Asia/Karachi with a CSV attachment, catch-up when the server was off, retries, mail log | Integration tests against a mock Google (token, profile, send) |
| Biometric sign-in | WebAuthn platform authenticator (fingerprint, face, Windows Hello, Touch ID). The device key wraps the vault key, the biometric never leaves the device | Integration tests with a software authenticator; UI test with a virtual platform authenticator (PRF on) |
| Desktop app | Electron window that starts the server inside the app, sandboxed page, OS-protected master key, silent or dialog printing through the existing setting | Launched under a virtual display; UI smoke test |
| Backups | AES-256-GCM sealed snapshots, SHA-256 digest, restore drill into a scratch database that compares row counts | Integration and security tests, tamper detection |
| Barcodes | Camera scan (BarcodeDetector, html5-qrcode fallback), USB or Bluetooth scanner typing into the search box, product lookup (Open Food Facts, optional AI on the server), barcode generation and labels | Code paths tested; camera not tested on hardware |
| Receipts | 58, 80 and 85 mm paper; developer credit line; holiday and Ramadan greetings | Settings UI tested; printers not tested |

## Requirements

- Node.js **22.13 or newer** (SQLite is built in, so there is no native compiler step).
- Windows 10/11, macOS or Linux. A modern browser (Chrome or Edge) for browser use.
- For biometric sign-in: a device with a fingerprint reader or face unlock, and the app opened at `http://localhost` or over HTTPS.
- For Gmail reports: a Google Cloud OAuth client (see `docs/GMAIL_SETUP.md`).
- `npm install` downloads Electron (about 150 MB). It is needed for the desktop app and the UI test only.

## Quick start

```bash
npm install
cp .env.example .env            # Windows PowerShell: copy .env.example .env
npm test                        # automated tests (about 25 s)
npm start                       # server at http://localhost:8787
npm run desktop                 # desktop window (starts the same server inside the app)
```

The first run asks you to create the Owner account, exactly as the POS always did. The Owner can then open **Gmail Reports**, **AI Guardian**, **Encrypted Backups**, **Biometric Sign-in** and **Central Stock** from the sidebar. For Central Stock, approve this terminal first, then sync the Owner terminal catalogue before enabling central mode. Staff see the sales pages and **Biometric Sign-in** only.

## Configuration

All settings are environment variables. `.env` in the project folder is loaded automatically, and values already set in the environment win. The full list with comments is in `.env.example`. The most important ones:

- `AMH_PUBLIC_ORIGIN` and `AMH_RP_ID`: the address the app is opened at. Biometrics and Gmail links depend on it.
- `AMH_MASTER_KEY`: 32 random bytes, base64. Leave it empty to use the OS secret store (desktop app) or `data/master.key` (mode 0600). **Back this key up securely. Without it the encrypted server data cannot be opened.**
- `AMH_REPORT_HOUR` and `AMH_REPORT_MINUTE`: report time, Asia/Karachi (default 05:00).
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Gmail reporting.
- `ANTHROPIC_API_KEY` (optional): AI enrichment for barcode lookups. The key stays on the server.
- `AMH_OFFLINE=1`: stops every outgoing call (product lookup, Gmail, AI).

## Daily Sales and Purchase report

Every day at **05:00 PKT** the server emails yesterday's report to up to five recipients: an HTML summary (sales, voids reversed from revenue and cost, cash and digital split, unpaid balance, used-phone purchases, expenses, net profit estimate, sales by employee, top items, Guardian alerts) and a CSV with every line. If the server was off at 05:00, the report goes out as soon as it starts. The owner can also send any day's report or a test email from the page.

Setup steps are in `docs/GMAIL_SETUP.md`.

## Biometric sign-in

Turn it on in **Biometric Sign-in** after signing in with the password once. The app asks for the password again to confirm. The fingerprint or face unlocks this device's copy of the vault key. The password is always the fallback.

Requirements: WebAuthn needs a secure context (`http://localhost` or HTTPS). Use Chrome or Edge on Windows, macOS or Android. Some devices do not support the PRF extension that unlocks the vault. The app then says so and keeps the password.

## AI Guardian

AI Guardian uses an **Isolation Forest** (unsupervised learning). For each event type it learns from this shop's own history. It needs about 150 events of a type before alerts start. Each alert is explained in plain language, for example "Unusual sale Rs 4,80,000 by Ali: amount compared with this employee's usual sales is higher than usual." Each model sets its own alert level from the top 0.5% of normal history, never below a fixed floor. A second check raises an alert when an event is far outside the shop's own normal range (robust z-score of 8 or more) and the model score is already elevated.

Incidents are stored encrypted (`data/incidents/*.json.enc`), can be downloaded by the owner, and can be marked as reviewed. High-risk incidents also go to the owner by email, at most once every 10 minutes.

Limits: alerts are signals for a person to check, not verdicts. Busy trading can raise alerts, and the load test showed that deliberate bursts from one employee do.

## Backups and restore drills

**Encrypted Backups** creates a snapshot of the server database, compresses it, and seals it with AES-256-GCM. The file is stored in `data/backups/`. **Run restore drill** opens the backup in a scratch database, runs an integrity check, and compares row counts. The live data is never touched. A changed file fails the drill. Keep copies of backup files off the computer.

Moving data from the old POS app: see `docs/UPGRADE_FROM_V9.md`.

## Barcodes, labels and receipts

- Scan with the camera from the POS ("Scan barcode with camera"), or with a USB or Bluetooth scanner that types into the search box and presses Enter.
- An unknown barcode is looked up (Open Food Facts first, then optional AI). Check the details before you sell.
- **Product & Stock** shows barcode labels: generate missing codes and print labels sized for the receipt paper (58, 80 or 85 mm).
- Receipts use the paper size from Settings (58, 80 or 85 mm). Holiday and Ramadan greetings appear automatically, and the developer credit line is printed.

## Tests

```bash
npm test                 # unit, integration and security tests (51)
npm run test:desktop     # Electron UI smoke test (Windows, macOS; needs a display)
npm run test:desktop:linux   # same test under a virtual display (Linux)
npm run loadtest         # 25 terminals for 20 s, server in its own process
```

Results and the environment they were measured in: `docs/TEST_REPORT.md`, `docs/ui-smoke-results.json`, `docs/load-test-results.json`. Screenshots from the UI test are in `docs/screenshots/`.

## Folder layout

```
server/          Express server: auth, sessions, events, AI Guardian, Gmail, WebAuthn, backups, products
server/ml/       Isolation Forest (pure JavaScript, deterministic with a seed)
public/          The POS page (original design) and js/bridge-*.js (sync, biometrics, new pages)
public/vendor/   JsBarcode and html5-qrcode browser builds, with their licences
desktop/         Electron main process, sandboxed preload
tests/           unit, integration, security, helpers, load and Electron UI tests
docs/            Test report, security notes, Gmail setup, upgrade notes, result files, screenshots
legacy/          The original APK extract and recovery notes, kept for reference
```

## Known limits (read before going live)

- **Not tested on real hardware here:** fingerprint or face sensors, Windows Hello, printers (58, 80, 85 mm), the camera scanner, and a real Gmail account. The tests use a software authenticator, a mock Google, and a virtual display.
- **No Android APK in this build.** The APK rebuild and signing need the Android SDK. The original APK remains in `legacy/`.
- **One shop server, one vault per device.** Stock is not shared live between terminals yet. A multi-terminal inventory needs a central data model, which is the next stage.
- **Local network access needs HTTPS.** The server listens on 127.0.0.1 by default. Biometrics do not work on plain `http://` addresses on other devices.
- **Desktop installer not built here.** `npm run desktop` runs the app from source. Packaging with electron-builder should be done on the target platform.
- Read `docs/SECURITY.md` for the threat model, the controls and the remaining gaps (for example, the existing UI uses inline handlers, so the page keeps `script-src 'unsafe-inline'`).

## v10.1 additions

- **Legacy restore:** the first-run screen restores a `backup.txt` from the old app after checking the password and the data. Nothing is written before confirmation, and an interrupted restore is rolled back on the next start. See `docs/LEGACY_RESTORE_REPORT.md`.
- **Central stock (server only):** atomic, idempotent stock transactions with owner and staff permissions, approved terminals and a movement ledger. The POS does not use it yet. See `docs/CENTRAL_STOCK_ARCHITECTURE.md` and `docs/OFFLINE_SYNC_GUIDE.md`.
- **Documents:** `docs/SECURITY_AUDIT.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/MULTI_TERMINAL_TEST_REPORT.md` and the Urdu owner guide `docs/OWNER_TEST_GUIDE_URDU.md`.
- **Tests:** `npm test` runs 82 tests (1 BLOCKED until a genuine v9 backup is supplied). Desktop tests: `npm run test:restore-desktop:linux` and `npm run test:desktop:linux`.


## v10.2 Central Stock and LAN HTTPS

See `docs/V10_2_IMPLEMENTATION_REPORT.md`, `docs/V10_2_RELEASE_CHECKLIST.md` and `docs/ANDROID_BUILD_PLAN.md`. Configure `AMH_PUBLIC_ORIGIN=https://shop-host:8787`, `AMH_TLS_KEY_FILE` and `AMH_TLS_CERT_FILE` for a trusted LAN certificate. Do not bypass browser certificate warnings.


## Android APK build (GitHub Actions)

This source includes an Android WebView shell and `.github/workflows/android-apk.yml`. The POS frontend is bundled inside the APK at `android/app/src/main/assets/www/` and opened with AndroidX WebViewAssetLoader. **No hosted origin, custom domain, or `SHOP_ORIGIN` GitHub secret is required.** The APK does not embed or start the Node.js/SQLite backend, so server-dependent features and shared multi-terminal stock need separate server integration. Run Actions → Build Offline Android APK. The artifact is a debug/test APK, not a release-signed production APK. Physical-device testing remains required. See `docs/ANDROID_GITHUB_BUILD_URDU.md`.

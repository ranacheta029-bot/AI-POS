# AI DG POS v10.2 — implementation report (development candidate)

Date: 2026-12-22

## Changes made in this source package

1. Added `public/js/bridge-stock.js` and loaded it after the existing POS bridge.
2. Added a stable per-install terminal ID header (`X-Device-Id`) to API requests.
3. Added Owner Workspace > Central Stock:
   - approve this terminal;
   - import/map the current local accessory catalogue into the central product ledger;
   - list central products and quantities;
   - list approved terminals and revoke a terminal;
   - review recent central transactions;
   - view pending and rejected offline stock transactions.
4. Integrated the Accessories POS `done()` sale flow with the central stock transaction API before the local inventory is decremented. The server is authoritative when online and an unaccepted transaction prevents the local sale from proceeding.
5. Integrated supplier invoice purchase lines with the central stock transaction API before local inventory changes.
6. Added a persistent localStorage stock transaction queue with idempotency keys, retry on reconnect, and visible rejected/pending states.
7. Added configurable HTTPS support to the server. When `AMH_PUBLIC_ORIGIN` is HTTPS, TLS key and certificate paths are mandatory; the server refuses to start without them. Existing Electron loopback remains HTTP unless configured otherwise.
8. Updated package and bridge version to 10.2.0.

## Important operating constraints

- Central stock currently covers accessory products in `DB.stock`; it does **not** cover IMEI/serialised handset stock. The handset sale flow is blocked while central mode is enabled so it cannot silently claim shared-stock protection it does not have.
- Each terminal must sign in, be approved by the Owner, and have a valid product mapping before central stock sales can work.
- The Owner must first approve the terminal and sync the local accessory catalogue. Product matching uses barcode first, then a unique normalized product name. Ambiguous products are not automatically merged.
- If offline, an accessories transaction is stored locally as pending and retried after reconnect. A pending sale is not server-confirmed; it may later be rejected if another terminal used the stock first. The UI displays this state. This is not equivalent to guaranteed offline shared-stock consistency.
- The central stock ledger is a single-server SQLite deployment. No multi-server clustering is implemented.
- Cross-database atomicity between the local encrypted vault and the central server cannot be guaranteed. If local persistence fails after the server accepts a purchase/sale, the Owner must reconcile using the central transaction ledger and local audit history.

## Not completed / release blockers

- Android Gradle project and APK build/signing are not included. The package remains an Electron/web source project.
- IMEI handset stock is not integrated into central stock.
- Phone-model AI specification lookup is not complete: the POS still relies on its offline curated phone catalogue; the optional server AI lookup is not yet a verified phone-model enrichment flow.
- Real two-device and 25-terminal end-to-end POS tests have not been run against this new bridge.
- Genuine v9 user backup was not supplied; only the synthetic v9 fixture was tested in v10.1.
- Real printers, Android camera scanning, biometric hardware and real Gmail account are not tested here.
- CSP still permits `unsafe-inline` for scripts and styles. Removing it safely requires refactoring the legacy inline app script, inline styles, and inline event handlers; it has deliberately not been removed because doing so would break existing UI interactions.
- TLS is configurable but requires a certificate trusted by every shop device. A self-signed certificate will cause trust warnings unless installed as trusted on each device.
- No third-party penetration test has been completed.

## Verification performed for this package

- Source archive extraction and static inspection completed.
- The original v10.1 test suite was attempted with Node.js v22.16.0. It could not fully run because `npm ci` timed out and the `express` dependency was not installed. The test command reported 7 test-file failures caused by the missing dependency, 19 individual tests passed, and one genuine-v9 test remained skipped/blocked. This is an environment/dependency failure, not a passing full suite.
- No real device, printer, Gmail, Android APK, LAN TLS trust, or 25-terminal integration test is claimed as passed.


## Android offline wrapper correction (v10.2.1 candidate)

- Bundled `public/` into `android/app/src/main/assets/www/` so the POS UI and local JS assets ship inside the APK.
- Replaced the hosted `SHOP_ORIGIN` WebView target with AndroidX `WebViewAssetLoader` at `https://appassets.androidplatform.net/assets/www/index.html`.
- Updated the POS bridge to treat the appassets origin as local/offline, preventing it from attempting server API sync from the standalone APK.
- Updated the GitHub Actions workflow to build without a `SHOP_ORIGIN` secret and added static checks for bundled assets.
- Updated Android shell static tests to assert the offline bundle contract.
- Verification status: ZIP integrity, source-to-bundle asset consistency, and Android shell static tests can be run locally; this environment has no Android SDK and no Gradle executable, so no APK build or emulator/device test is claimed.
- Scope limitation: this makes the single-device POS UI and its local storage offline-capable. It does not provide multi-device shared inventory by itself; that still requires the Windows/local server and LAN integration.

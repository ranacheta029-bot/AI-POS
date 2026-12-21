# AiDigiShop — Offline POS Design Update

**Product owner / receipt credit:** Abu Huraira  
**Package:** `com.aidigishop.app`  
**Version:** 1.0.2 (versionCode 3)  
**Android:** min API 26, target/compile SDK 34  
**Build toolchain:** JDK 17, Gradle 8.7

## What changed in this update
- Reworked the Android Home dashboard with a clean, retail-grade visual hierarchy inspired by modern shopping apps, while keeping it a shop POS (not a customer marketplace).
- Added a prominent offline/private indicator and device-local data message.
- Added a tap-to-open voice Khata search entry point.
- Made New Sale the primary dashboard action and improved the visibility of customer, stock, report, and recent-sale information.
- Kept existing screen routes, employee visibility checks, owner lock action, and saved Mobile/Desktop preference.
- Preserved existing application modules and Room database schema; this update does not replace the project with a new starter app.

## Offline and data protection found in the source
- Android manifest removes the INTERNET permission; normal application use is offline.
- Android backup is disabled (`allowBackup=false`).
- Database is opened through SQLCipher `SupportFactory` and a key from the Android Keystore-backed `KeyVault` implementation.
- App window uses `FLAG_SECURE` to block screenshots/recent-app previews.
- Existing local backup worker creates on-device copies of the SQLCipher database.
- Existing portable backup uses password-based AES-GCM encryption; restore validates the staged database before replacement.

These are source-level observations, not a substitute for a device security audit or restore test. Keep at least one encrypted backup copied to a separate safe device/location; an on-phone backup alone cannot protect against loss or damage to the phone.

## Existing modules retained
PIN and owner/employee access, optional owner biometric, products/stock, barcode/QR, sale, customer Khata, attendance/salary, expenses, purchases/suppliers, mobile load/bank records, repairs/used phones, reports, settings, Urdu/RTL support, encrypted backup/restore, calculator, and Android Print Framework receipt support.

## Not claimed as complete
- No customer-facing marketplace or 1,000-user online service is included.
- No cloud sync/server, automatic Google Drive schedule, Gmail daily report, cloud AI product lookup, Windows desktop app, or dedicated Bluetooth/Wi-Fi printer transport is implemented by this update.
- Not every listed module has been proven end-to-end on a physical device. Test business workflows and employee permissions with sample data before shop deployment.

## Build and verification
The source ZIP was checked for archive integrity and XML well-formedness. A successful Gradle/Kotlin build, unit-test run, APK installation, and physical-device test are **not claimed** because the Gradle 8.7 distribution/dependencies were not available in this preparation environment.

To verify on GitHub Actions or Android Studio:
1. Extract the contents of this ZIP; the `aidigishop_work` folder is the project root.
2. Use JDK 17 and allow Gradle 8.7 dependencies to download.
3. Run `./gradlew testDebugUnitTest` and `./gradlew assembleDebug`.
4. Install the debug APK on the actual shop phone.
5. Test PIN/lockout, employee access, barcode sales, stock deduction, Khata, receipts, backup/export, and restore using disposable test data before using live records.

**Release status:** updated source candidate; not yet a verified production APK.

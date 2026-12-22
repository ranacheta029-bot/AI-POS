# Android build status and important limitations

## Android project
This package includes an Android Gradle application module and a bundled POS frontend under `android/app/src/main/assets/www/`. `MainActivity` uses AndroidX `WebViewAssetLoader` and opens `https://appassets.androidplatform.net/assets/www/index.html` from the APK assets.

## Build configuration
No `SHOP_ORIGIN` value, hosted web origin, custom domain, or GitHub Actions secret is required to compile or open the bundled frontend. The workflow installs Gradle 8.9, JDK 17, Android platform 35 and build-tools 35.0.0, then runs `assembleDebug` and uploads the debug APK.

## Critical application limitations
The Android APK bundles the POS web frontend but does not bundle or start the Node.js/SQLite backend. Backend-dependent APIs, Gmail, cloud backups and shared multi-terminal stock therefore require a separately configured server and have not been proven by an APK build. Local IndexedDB/storage persistence and core workflows still require physical-device testing. A successful Gradle build proves compilation only; it does not prove every POS feature works.

## Verification honesty
The ZIP archive can be integrity-checked separately. A local Android Gradle build must not be claimed unless it was actually run. Use the GitHub Actions workflow for the Android build and inspect its logs. The generated artifact is a debug/test APK, not a release-signed production APK.

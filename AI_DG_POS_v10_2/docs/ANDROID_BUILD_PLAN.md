# Android application preparation — not yet an APK

The current v10.2 package is a Node.js + Electron/web application. It does not contain an Android Gradle project, Android manifest, native activity, or Android signing configuration. Do not rename the ZIP or an existing APK and call it a v10.2 APK.

## Recommended Android architecture

- Native Android shell (Kotlin, Android Gradle Plugin) hosting the POS web UI in a hardened WebView.
- `JavaScript` bridge disabled by default; expose only narrowly scoped native functions if a verified feature requires them.
- `allowFileAccess=false`, `allowContentAccess=false`, `mixedContentMode=never`, safe browsing enabled, cleartext traffic disabled.
- Load only the configured HTTPS shop origin; validate certificate chain and hostname. Never bypass certificate errors.
- Camera permission requested only when the user starts barcode scanning; no microphone permission.
- Keep server master keys and Gmail/AI provider secrets on the shop server, never in the APK.
- Use Android Keystore for device-bound local secrets; require Owner approval for terminal enrollment.
- Keep the local encrypted-vault restore flow and provide explicit pending/rejected transaction status.
- Test Android 10+ initially, then current supported Android versions; test camera scanning and supported Bluetooth/USB printers on physical devices.

## Required before APK signing

1. Finish serialised handset central-stock design and end-to-end stock reconciliation.
2. Decide and document the Android offline data model and conflict resolution.
3. Add Gradle project, app ID, versioning, icons, network security config and release build configuration.
4. Run Android lint, dependency/SBOM checks, WebView security tests and physical-device QA.
5. Generate a test-signed APK, test install/upgrade/uninstall/data preservation, then perform release signing with a key held by the Owner outside the repository.

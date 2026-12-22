# AI DG POS — APK Recovery Package

## What is included
- `web-source/index.html`: the original embedded HTML/CSS/JavaScript extracted from the supplied APK. The visual design and existing code are preserved.
- `android-original/`: files extracted from the APK, including compiled DEX files, Android resources, manifest, and a copy of the original APK.

## Important recovery limitations
This is a recovery/source-extraction package, not a verified finished rebuild.
The supplied APK does not contain the original Gradle/Android Studio project, Git history, signing key, or a complete editable native source tree. Compiled DEX files are not equivalent to original Java/Kotlin source.
A desktop application target/build configuration is not present in this APK. The embedded web app has a viewport toggle, but that alone does not create a native desktop app.

## Findings from static inspection
- The embedded page uses a strict offline Content Security Policy (`connect-src 'none'`) and stores application data using IndexedDB with a localStorage fallback.
- The current Guardian implementation describes itself as local rule-based monitoring, not a cloud AI security agent.
- The page contains receipt printing and paper-width configuration, but printer compatibility still requires testing on the actual printer/browser/device.
- The login flow uses password-based key derivation and encrypted stored data; this static inspection is not a penetration test or proof of bank-grade security.
- No Gmail integration or biometric authentication implementation was identified in the embedded HTML.
- Camera/barcode-related references exist, but a complete, verified scan workflow was not established by static inspection.

## Required next engineering stage
1. Recover/recreate the Android Studio project shell and inspect the WebView/native bridge.
2. Add automated tests and test Owner/Employee permission separation.
3. Fix and test desktop/responsive layouts in a real desktop browser target.
4. Implement barcode scanning with camera permission and hardware scanner input.
5. Implement AI product lookup through a controlled backend; do not expose API keys in the APK.
6. Add Gmail reporting through OAuth and a trusted backend scheduler (5:00 AM Pakistan time).
7. Add biometric verification using Android BiometricPrompt where supported.
8. Add encrypted, authenticated backups and perform restore drills.
9. Perform security review, load tests, and printer tests at 58/80/85 mm.
10. Build and sign new APKs only after those tests pass.

## Account safety
Do not distribute test credentials in project files. Change any shared/test password before real shop use and use unique credentials for Owner and each Employee.

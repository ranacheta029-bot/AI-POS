# GitHub se Android APK banana — Urdu guide

## SHOP_ORIGIN ki zaroorat nahi
Yeh Android app POS ka web frontend APK ke andar bundle karti hai: `android/app/src/main/assets/www/`. `MainActivity` AndroidX `WebViewAssetLoader` ke zariye is local file ko `https://appassets.androidplatform.net/assets/www/index.html` par kholti hai. Is liye APK build karne ke liye hosted website, domain, `SHOP_ORIGIN` secret, ya internet server ki zaroorat nahi.

## GitHub steps
1. ZIP extract karein aur `AI_DG_POS_v10_2` folder ke andar ka poora source GitHub repository ke root mein upload karein.
2. Repository ka **Actions** tab kholein.
3. **Build Offline Android APK** workflow select karke **Run workflow** dabayein.
4. Successful run ke Artifacts mein `AI-DG-POS-offline-debug-apk` download karein. APK file `app-debug.apk` hogi.

## Offline aur server ki hudood
- APK ke andar bundled frontend local taur par khulta hai; `SHOP_ORIGIN` ya hosted web page par depend nahi karta.
- Android APK Node.js/SQLite backend ko bundle ya start nahi karti. Is liye server APIs, Gmail reports, cloud backup aur multiple terminals ka shared stock is APK se akelay available nahi samjha jana chahiye.
- Local browser storage/IndexedDB ki persistence aur tamam sale/purchase flows ko real Android device par test karna baqi hai. APK compile ho jana feature-complete hone ka saboot nahi.
- Multiple devices ke shared stock/LAN sync ke liye shop PC par backend server aur network integration alag se configure aur test karni hogi.

## Release signing
Workflow debug/test APK banata hai, Play Store ya production release APK nahi. Release ke liye private keystore aur secure signing setup alag se chahiye. Keystore ko GitHub repository mein commit na karein.

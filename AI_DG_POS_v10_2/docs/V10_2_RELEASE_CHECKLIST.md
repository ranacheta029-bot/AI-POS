# v10.2 release checklist

| Area | Status | Evidence / remaining work |
|---|---|---|
| Accessory sale central transaction hook | Implemented in source; not runtime-tested | `public/index.html`, `public/js/bridge-stock.js` |
| Supplier invoice central transaction hook | Implemented in source; not runtime-tested | `public/index.html`, `public/js/bridge-stock.js` |
| Local-to-central product mapping | Implemented, barcode then unique name | Owner must sync catalogue; ambiguous matches require manual resolution |
| Owner central stock page | Implemented in source; not runtime-tested | `P.centralstock` |
| Terminal approval/revocation UI | Implemented in source; not runtime-tested | Server stock routes |
| Persistent offline transaction queue | Implemented with pending/rejected states; not runtime-tested | localStorage queue; not guaranteed offline shared consistency |
| Configurable LAN HTTPS | Implemented; certificate trust not tested | `AMH_PUBLIC_ORIGIN`, `AMH_TLS_KEY_FILE`, `AMH_TLS_CERT_FILE` |
| CSP `unsafe-inline` removal | NOT DONE | Legacy inline JS/CSS/event handlers need refactor |
| IMEI handset central stock | NOT DONE | Handset sale/purchase blocked while central mode enabled |
| Phone-model AI specification lookup | NOT DONE | Offline curated phone catalogue remains; AI lookup not verified for phone model specs |
| Real two-device / 25-terminal end-to-end POS | NOT TESTED | Must run after install on shop LAN |
| Genuine v9 backup restore | BLOCKED | Genuine user backup not supplied |
| Real Gmail / biometric / printer / camera | NOT TESTED | Physical account/devices required |
| Android project / APK / signing | NOT DONE | This ZIP is not an Android project |
| Third-party penetration test | NOT DONE | External security review required |

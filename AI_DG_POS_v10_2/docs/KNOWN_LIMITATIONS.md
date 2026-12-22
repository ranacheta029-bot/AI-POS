# Known limitations (v10.1)

## Legacy restore

1. **No genuine v9 backup has been tested.** The test that needs one is marked BLOCKED. Compatibility is verified only for a v9 backup produced by the unmodified v9 source.
2. **Only format version 1 (the v9 vault format) is handled.** Other versions are refused with a clear message. Samples of older app builds were not available.
3. **Settings are compared partly**: shop name, paper width and the record counter. Footer text, categories and budgets are restored but not compared value by value.
4. **Interrupted restore was simulated** by writing the "writing" marker and a broken vault. A real power cut during the write was not reproduced.
5. **The previous-vault copy is kept** in browser storage until the next restore (SA-10).

## Central stock

6. **The POS does not send stock transactions.** Sales, purchases and adjustments on a till still change only its local copy.
7. **Product identity is device-local** (SA-09). Central stock cannot accept POS product ids until the identity change is made.
8. **No owner screens for stock.** Products, adjustments, terminal approval and the negative-stock policy are API calls. The owner test guide explains this.
9. **Terminal identity is not hardware-bound** (SA-04).
10. **One server process only.** No cluster, no second writer (SA-06).
11. **Concurrency tests are HTTP-level simulations** on one machine. They are not real tills on a real network.

## Offline

12. **The POS has no queue for stock transactions.** Only the event outbox exists. The offline rules are defined and the server side is tested, but the till does not yet follow them for stock.
13. **Outbox limit:** 5,000 queued items per device; older items are dropped beyond that.

## Deployment and security

14. **No TLS in this build** (SA-07). Do not use plain HTTP on a shop network.
15. **Inline scripts are still allowed by the page's policy** (SA-08).
16. **Rate limits and sessions are in memory**; they reset on restart.
17. **No third-party penetration test.**

## Carried from v10 (not re-tested in v10.1)

18. Printing at 58, 80 and 85 mm on real printers; camera barcode decoding; fingerprint or face hardware; a real Gmail account; the Android APK; Windows, macOS and Linux installers; long soak tests.

# Offline sync guide

This document defines how the app must behave when a till cannot reach the shop server. It states what is implemented and what is not.

## 1. Status

- **Implemented and tested:** the server rules that make offline replay safe (idempotency keys, rejection records, conflict reasons, no absolute overwrites). The test "an offline queue replayed after reconnect ..." passes.
- **Implemented earlier and unchanged:** the event outbox. Business events (sales, voids, purchases, expenses, price changes, deletes, exports) are queued on the device and sent when the server is reachable. Each event has a stable id, so a resend is a duplicate and is ignored.
- **Not implemented:** a queue for central stock transactions in the POS. Stock decisions are not made centrally by the POS yet.

## 2. What works offline and what needs the server

| Operation | Offline | Notes |
|---|---|---|
| Open the POS, sign in with the password | Yes | The vault is on the device |
| View products, prices and the last known stock | Yes | Last snapshot, with the time it was taken |
| Record a sale, a repair or a cash entry | Yes | Stored on the device and in the event outbox |
| Print a receipt or a label | Yes | |
| Scan a barcode that is already known on the device | Yes | |
| Central stock decision for a sale | **Deferred**: decided when the sale syncs | Shown as "pending check" |
| Owner: purchase, adjustment, new product, terminal approval, negative-stock policy | No | Server-only operations |
| AI product lookup, Gmail reports, backup creation | No | Server features |
| Biometric sign-in | Depends on the server session | The device key unlocks the vault; the server session starts when online |

## 3. Queueing

1. Each offline sale gets a **key** derived from the device's local sale id and time (for example `sale-<device>-<id>-<time>`). The same sale always gets the same key.
2. Keys are kept in the device's outbox in the order they were made.
3. When the server answers, the device sends the queue in batches. A success or a duplicate answer removes the item from the queue.
4. A refused item stays marked as refused with its reason, and is shown to the owner. It is never sent again with the same key.

## 4. Duplicate prevention

The server stores every key with a fingerprint of its request. The same key and the same request return the stored answer. The same key with a different request is refused (422). A retry after a lost answer therefore never sells twice (tested).

## 5. Conflict resolution

- The server applies **changes**, not totals. A sale subtracts its quantity; it never writes a new total. A later update therefore cannot erase an earlier one.
- If central stock cannot cover an offline sale, the server refuses that sale with `insufficient-stock` and changes nothing. The owner sees the refusal and decides: record a purchase, adjust the count, or accept the sale through the negative-stock policy (which must be switched on by the owner).
- If an adjustment was made against an old version, the server refuses it with `version-changed`, giving the current version. The owner repeats the adjustment against the current state.
- The device never overwrites central data with its older copy. When it refreshes its snapshot, the central quantities replace the device's view, and only the device's own pending items are re-applied on top.

## 6. Telling the user

- The sidebar status line shows the connection state and the number of events waiting to sync (for example "Shop server connected · 3 events waiting").
- A refused offline sale is shown with its reason, the product and the time.
- Until the device has synced, the stock shown for it is labelled as its last known state.

## 7. Reconciliation procedure (owner)

1. Reconnect the till and wait until the waiting count is 0.
2. Open the refused list (once the owner screens exist; until then, `GET /api/stock/transactions` shows the same data).
3. For each refused sale: record the purchase, or adjust with a reason, or decide not to keep the sale.
4. Run the ledger check (`ledgerCheck()` in the test suite) and confirm every product is consistent.

## 8. Limits of this guide

- The POS does not yet send stock transactions. Until it does, offline stock is local only, and this procedure applies to the server rules only.
- A device that is offline for a long time may accumulate many events. The outbox holds up to 5,000 items; beyond that the oldest are dropped. Keep devices online regularly.

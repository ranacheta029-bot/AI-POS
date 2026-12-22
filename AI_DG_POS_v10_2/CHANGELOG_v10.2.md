# AI DG POS v10.2

- Added Owner Central Stock workspace for terminal approval/revocation, catalogue mapping, product snapshot and transaction history.
- Connected Accessories POS sales and supplier invoice purchases to the central stock API.
- Added local-to-central product UUID mapping and an idempotent persistent offline transaction queue with pending/rejected visibility.
- Added configurable HTTPS/TLS server startup for LAN deployment.
- Preserved the existing POS page and styling; added bridge modules rather than replacing the main interface.
- Explicitly kept IMEI handset central stock out of scope and blocked handset sale/purchase while central mode is enabled.
- Added release, implementation and Android architecture documents.

This is a development candidate, not a production release. See `docs/V10_2_IMPLEMENTATION_REPORT.md`.

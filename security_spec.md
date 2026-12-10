# Current security model (owner-only manual pilot candidate)

`firestore.rules` is the implementation, not the historical blueprint. Owner access requires a verified Firebase identity; each record is tagged with `ownerId`. Creating a child record checks institute ownership. There is no hard-coded administrative email. Demo roles are presentation only; real staff membership/RBAC is NOT implemented. Browser clients are not privileged backend workers.

Payment entries use a Firestore transaction and a normalized reference hash per institute. Rules require a new linked receipt with the fee balance increase in the same atomic commit. Receipts and interactions cannot be modified by normal clients. These are manual entries, not proof of bank settlement. An owner with direct SDK access can create their own records; the client cannot be the sole authority for production-grade financial audit or duplicate detection. Move financial and external event writes into a trusted, authenticated backend before broad launch.

AI is disabled by default. Optional AI uses project-bound identity lookup, per-instance rate limiting, explicit de-identification confirmation and a server-held API key. This does not guarantee removal of personal data, model output validity, or distributed quota control. Keep off until processor terms, threat model and integration tests are approved.

No automated contact, dialing, payment destination generation, or gateway reconciliation is enabled. Consent/opt-out, durable daily frequency limits and dispatch authorization are required before those capabilities may be enabled. The task review queue is not a messaging worker.

## Required security verification
Run the supplied local emulator smoke test. Extend it to test unverified accounts, all collections, orphan references, terminal-state changes, same-owner cross-institute policy, simultaneous payment writes, hold changes, import bounds, access revocation, append-only interaction behavior, and rule query compatibility. Run dependency/advisory review, authenticated browser tests, backups/restoration, and third-party security review. No emulator test or live security certification was completed in the packaging environment.

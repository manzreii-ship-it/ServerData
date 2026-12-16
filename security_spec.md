# Security Specification — INDODATA COLLECTOR

## 1. Data Invariants
1. Every document under `/users/{userId}/...` belongs strictly to `{userId}` (`ownerId == request.auth.uid`), and the parent `/users/{userId}` profile must exist.
2. All writes require an authenticated user with a verified email (`request.auth.token.email_verified == true`).
3. `collected_data`, `dedup_keys`, `collection_batches`, `duplicate_logs`, and `scraping_errors` are append-only/immutable (`allow update: if false`) so historical scraped records cannot be overwritten.
4. `collection_jobs` enforce terminal-state locking: once `status` is `COMPLETED` or `STOPPED`, no further updates are permitted by the client.
5. All string fields enforce explicit `.size()` bounds, all arrays enforce `.size()` bounds and first-element type validation, and all IDs enforce `^[a-zA-Z0-9_\-]+$` up to 128 chars.
6. Timestamps (`createdAt`, `updatedAt`, `collectedAt`) must equal `request.time`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read on `/users/{userId}/collected_data`** — `request.auth == null`.
2. **Cross-user read/write** — User B attempting to read or write under `/users/userA/sources/...`.
3. **Unverified email write** — `request.auth.token.email_verified == false` attempting to create a job.
4. **Self-assigned admin role** — Creating `/users/{uid}` with `role: "admin"` when not bootstrapped admin.
5. **Shadow / ghost field injection** — Creating `collected_data` with an extra key `isAdminApproved: true`.
6. **Oversized ID poisoning** — Creating a document with a 300-char ID or invalid characters (`../etc/passwd`).
7. **Oversized string DoS** — Creating `collected_data` with `title` > 500 chars or `content` > 20,000 chars.
8. **Type-poisoned array** — Creating `collection_jobs` with `keywords: [12345]`.
9. **Client-forged timestamp** — Creating a record with `collectedAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
10. **Overwriting immutable collected data** — Calling `update` on `/users/{uid}/collected_data/{id}`.
11. **Mutating terminal job** — Updating a `collection_jobs` document whose `status` is already `COMPLETED`.
12. **Blanket cross-tenant list** — Querying a collection without matching `ownerId == request.auth.uid`.

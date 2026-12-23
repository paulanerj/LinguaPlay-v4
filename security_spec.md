# LinguaPlay Phase 44 — Firestore Security Specification (Phase 0)

## 1. Architectural Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched is denied (`match /{document=**} { allow read, write: if false; }`).
2. **Strict Multi-Tenant Ownership**: Every user's study data lives under `/users/{userId}` and its subcollections (`syncState`, `mediaCards`, `bookmarks`, `customLessons`). Cross-user read or write is strictly forbidden.
3. **Verified Identity Gate**: All mutations (`create`, `update`, `delete`) require `request.auth != null && request.auth.uid == userId && request.auth.token.email_verified == true`.
4. **Master Gate (Parent Existence)**: All subcollection reads and writes verify `exists(/databases/$(database)/documents/users/$(userId))` so orphaned records cannot be created without an initialized user root document.
5. **PII Isolation**: `/users/{userId}` stores `email`. `allow list: if false;` on `/users/{userId}` and `/users/{userId}/syncState/{sectionId}`. Subcollection `list` operations on `mediaCards`, `bookmarks`, and `customLessons` enforce `isOwner(userId) && resource.data.ownerId == request.auth.uid`.
6. **Temporal Integrity**: `createdAt == request.time` on `create`; `createdAt == existing().createdAt` (immutable) and `updatedAt == request.time` on `update`.
7. **Zero Blob / Zero JSON-String Pollution**: `MediaCardDoc` forbids `thumbnailDataUrl` via strict `hasOnly(...)` allowlists. `CustomLessonDoc` forbids `blob:` URLs via regex exclusion (`!incoming().videoUrl.matches('^blob:.*')`).
8. **Volumetric Bounds & Path Hardening**: Every single-doc `get`, `create`, `update`, and `delete` validates `isValidId(...)` (`^[a-zA-Z0-9_-]+$`, `<= 128`). Every string, list, and map enforces explicit `.size()` caps synchronized verbatim with `firebase-blueprint.json`.

---

## 2. The "Dirty Dozen" — 12 Adversarial Payloads (Must ALL Be Rejected)

1. **Unauthenticated Read/Write (`auth == null`)**:
   - Payload: `GET /users/alice/mediaCards/card_1` with `request.auth == null`.
   - Expected: DENY (`isSignedIn()` fails).
2. **Cross-User Identity Spoofing**:
   - Payload: Authenticated as `bob`, `CREATE /users/alice/mediaCards/card_1` with `{ ownerId: "bob", ... }`.
   - Expected: DENY (`isVerifiedOwner(userId)` fails).
3. **Unverified Email Mutation**:
   - Payload: Authenticated as `alice` with `email_verified: false`, `CREATE /users/alice`.
   - Expected: DENY (`isEmailVerified()` fails).
4. **User Directory Enumeration (PII Leak)**:
   - Payload: Authenticated as `alice`, `LIST /users`.
   - Expected: DENY (`allow list: if false;`).
5. **Email Spoofing on Profile**:
   - Payload: Authenticated as `alice` (`token.email == "alice@gmail.com"`), `CREATE /users/alice` with `{ email: "admin@evil.com", ... }`.
   - Expected: DENY (`incoming().email == request.auth.token.email` fails).
6. **Shadow Field Injection on Create/Update**:
   - Payload: `CREATE /users/alice/mediaCards/card_1` adding `{ role: "admin", thumbnailDataUrl: "data:image/jpeg;base64,..." }`.
   - Expected: DENY (`hasOnly(...)` and `affectedKeys().hasOnly(...)` reject unexpected keys).
7. **Ownership Hijack via Update**:
   - Payload: `UPDATE /users/alice/mediaCards/card_1` changing `ownerId` from `"alice"` to `"bob"`.
   - Expected: DENY (`ownerId` excluded from `affectedKeys().hasOnly(...)` and `incoming().ownerId == existing().ownerId`).
8. **Timestamp Backdating / Spoofing**:
   - Payload: `CREATE /users/alice/bookmarks/bm_1` with `createdAt: Timestamp(2020-01-01)` or `UPDATE` modifying `createdAt`.
   - Expected: DENY (`incoming().createdAt == request.time` on create; `incoming().createdAt == existing().createdAt` and `incoming().updatedAt == request.time` on update).
9. **Orphaned Subcollection Write (No Parent Profile)**:
   - Payload: `CREATE /users/ghost/syncState/progress` when `/users/ghost` does not exist.
   - Expected: DENY (`userExists(userId)` master gate fails).
10. **Disallowed Sync Section ID**:
    - Payload: `CREATE /users/alice/syncState/adminSecrets`.
    - Expected: DENY (`isValidSyncSectionId(sectionId)` allowlist fails).
11. **Value Poisoning & Volumetric DoS**:
    - Payload A: `CREATE /users/alice/mediaCards/card_1` with `fsrs.state = "hacked"`, `fsrs.difficulty = 999`, or `sentence.size() == 50000`.
    - Payload B: `CREATE /users/alice/customLessons/lesson_1` with `videoUrl: "blob:https://example.com/123"` or `mediaKind: "executable"`.
    - Expected: DENY (enum/range/length/regex checks fail).
12. **Path Traversal / Malformed Document ID**:
    - Payload: `CREATE /users/alice/bookmarks/bm..evil$id` with invalid characters.
    - Expected: DENY (`isValidId(bookmarkId)` regex `^[a-zA-Z0-9_-]+$` fails).

# LIFE STYLE GYM — Phase 1 Security Specification (Payload-First TDD)

## 1. Data Invariants

1. **Single First-Run Bootstrap**: `/system/setup` can be created at most once, strictly when it does not already exist, and ONLY atomically in a batch that creates `/admins/{uid}` and `/users/{uid}` with `role == 'admin'` and `uid == request.auth.uid`. Once `/system/setup` exists, public signup is permanently rejected at the database layer.
2. **Active Account Gate**: Every privileged operation requires the caller's `/users/{request.auth.uid}` document to exist and have `active == true`. Disabling an account immediately revokes Firestore access across all collections.
3. **Zero Privilege Escalation**: No non-admin user can create a `/users/{uid}` document or modify `role`, `active`, `username`, `phone`, `authEmail`, or `assignedCoachId`.
4. **Admin Self-Lockout Guard**: An admin cannot disable their own account or demote their own role.
5. **PII Isolation & Zero Enumeration**: `/loginIndex/{lookupId}` stores only an opaque internal auth email keyed by SHA-256 hash, never names or phone numbers, and strictly forbids `list` queries (`allow list: if false`).
6. **Role-Scoped Queries**:
   - **Admin**: full read/write on users, admins, loginIndex, system settings, summary, auditLogs.
   - **Staff**: can read only `trainee` and `coach` user records (enforced on `resource.data.role`), never `admin`/`staff` accounts, settings writes, or audit logs.
   - **Coach**: can read only `trainee` accounts explicitly assigned to them (`resource.data.role == 'trainee' && resource.data.assignedCoachId == request.auth.uid`).
   - **Trainee**: can read only their own `/users/{uid}` record and update only `photoUrl`, `leaderboardOptIn`, `mustChangePassword` (only `true -> false`), and `updatedAt`.
7. **Immutable Audit Trail**: `/auditLogs/{logId}` is strictly append-only; `update` and `delete` are forbidden even for admins.
8. **Soft-Disable Only**: Hard-deleting `/users/{uid}` is forbidden (`allow delete: if false`) to preserve financial, attendance, and audit referential integrity.
9. **Temporal & Volumetric Integrity**: Every `createdAt` and `updatedAt` must equal `request.time`; every string has strict min/max length bounds; every ID matches `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

1. **Post-Setup Admin Hijack**: Unauthenticated or freshly signed-up user attempts to overwrite `/system/setup` or create `/admins/{attackerUid}` after `/system/setup` already exists.
2. **Self-Role Escalation (Trainee -> Admin)**: Active trainee sends `update` on `/users/{traineeUid}` with `{ "role": "admin", "updatedAt": request.time }`.
3. **Self-Reactivation by Disabled Account**: Disabled staff user (`active: false`) attempts to update `/users/{staffUid}` setting `{ "active": true }`.
4. **Shadow Field Injection on User Creation**: Admin or user sends extra ghost field `{ "isSuperAdmin": true }` in `/users/{uid}` create payload.
5. **Admin Self-Lockout**: Active admin attempts to update their own `/users/{adminUid}` setting `{ "active": false }` or `{ "role": "staff" }`.
6. **Login Index Scraping**: Any user (signed-in or unauthenticated) runs a `list` query on `/loginIndex`.
7. **Coach Cross-Trainee Snooping**: Coach A attempts to `get` or `list` a trainee assigned to Coach B (`assignedCoachId != coachA`).
8. **Staff Reading Admin Accounts or Audit Logs**: Active staff attempts to `get` an admin `/users/{adminUid}` or `list` `/auditLogs`.
9. **Audit Log Tampering**: Even an active admin attempts to `update` or `delete` an existing `/auditLogs/{logId}` document.
10. **Trainee Spoofing Profile Fields**: Active trainee attempts to update `phone`, `username`, or `notes` on `/users/{traineeUid}`.
11. **Timestamp Forgery**: Active admin attempts to create an audit log with a backdated client timestamp (`createdAt != request.time`).
12. **Email Spoofing Attack**: Unverified account (`email_verified == false`) using the bootstrapped email string attempts to read `/auditLogs` without an active `/users/{uid}` admin record.

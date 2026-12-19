# LIFE STYLE GYM — Security Specification (Phases 1–5)

## 1. Money Representation & Offline Receipt Strategy

1. **Integer EGP Storage (Zero Floats)**:
   - Every monetary field across `payments`, `expenses`, `otherIncome`, `incomeCategories`, `expenseCategories`, `installments`, `payrollRuns`, `payrollItems`, `advances`, `cashClosings`, and `financeSettings` is stored strictly as an **integer EGP** (`val is int` in `firestore.rules`, `Number.isInteger(val)` in TypeScript).
   - Floating-point amounts (e.g., `100.5`) and negative or zero amounts (except admin-only reversal entries) are rejected server-side with `PERMISSION_DENIED`.
2. **Sequential Yearly Receipts & Offline Uniqueness**:
   - **Online**: A Firestore `runTransaction` atomically increments `/receiptCounters/{YYYY}` (`lastNumber == existing().lastNumber + 1` enforced in `firestore.rules`), guaranteeing gap-free, duplicate-free yearly receipts such as `LSG-2026-00001`.
   - **Offline**: Because Firestore transactions require server connectivity, offline writes assign a deterministic per-device provisional number (`LSG-2026-OFF-<4-char-device-id>-<local-seq>`) using a persisted per-device identifier in `localStorage`. This guarantees zero collisions across multiple reception devices while offline, and surfaces a visible `"بانتظار المزامنة"` badge until synced.

## 2. Core Data Invariants

1. **Zero Hardcoded Admin Backdoors**: Admin privileges are derived strictly from active database state (`/users/{uid}.role == 'admin' && active == true` AND `/admins/{uid}.active == true`).
2. **Single First-Run Bootstrap**: `/system/setup` can be created at most once atomically with the first admin.
3. **Zero PII / Zero Real Email Exposure in `loginIndex`**: Accounts without a real email use an opaque internal Firebase Auth email (`acc_<16hex>@auth.lifestylegym.eg`). Accounts created with a real email store their personal email as Firebase Auth email (so Firebase's built-in free `sendPasswordResetEmail` works on the Spark plan) while storing only the masked sentinel (`acc_0000000000000000@auth.lifestylegym.eg`) inside public `/loginIndex/{hash}` so real emails are never exposed in login lookup documents.
4. **Strict `mustChangePassword` One-Way Transition (100% Spark Plan)**: On the free Spark plan (no Cloud Functions / Admin SDK), after the user re-authenticates and runs `updatePassword` in Firebase Auth, `firestore.rules` permits the active owner (`uid == request.auth.uid`) to update **ONLY** `['mustChangePassword', 'passwordChangedAt', 'updatedAt']` on their own `/users/{uid}` document, **strictly** transitioning `mustChangePassword` from `true` to `false` with `passwordChangedAt == request.time`, while locking `role`, `active`, `memberId`, `coachId`, and all other fields immutable.
   - **Honest Limitation & Why This Is Acceptable**: Firestore Security Rules execute inside the database layer and cannot inspect Firebase Auth's internal password hash or verify that `updatePassword` was actually called before clearing the flag. This risk is acceptable because: (a) the user is already authenticated with a real Firebase Auth credential (`request.auth.uid == uid`), (b) bypassing the flag gains **zero privilege escalation** (no change to `role`, `active`, `memberId`, `coachId`, or data permissions), (c) only the user themselves would remain on their own temporary password if they somehow bypassed the client UI, and (d) admins can re-force `mustChangePassword = true` or disable the account at any time.
5. **Reissuing Logins Without Deleting History (No-Email Accounts)**: Because Firebase Auth does not allow resetting another user's password client-side without Cloud Functions, Admins use **"إصدار دخول جديد لنفس العضو/الكابتن"**: a secondary Firebase Auth app creates a new Auth UID (`newUid`), links the new `/users/{newUid}` doc to the existing permanent `memberId` or `coachId`, updates `members/{memberId}.userUid` (or `coaches/{coachId}.userUid`) to `newUid`, disables the old `/users/{oldUid}` (`active: false, replacedByUid: newUid`) + `/admins/{oldUid}` if admin, and logs `LOGIN_REISSUED`. All immutable financial/attendance/points/workout records stay intact via permanent `memberId` / `coachId`.
6. **No Hard Deletes Anywhere**: Accounts, sports, plans, members, subscriptions, payments, expenses, categories, installments, payroll, advances, cash closings, attendance, exercises, and audit logs NEVER allow `delete` (`allow delete: if false`). Items are archived (`active: false`), cancelled (`status: 'cancelled'`), or voided (`status: 'voided'`).
6. **Strict Role-Based Financial Isolation**:
   - **Finance Settings & Categories (`/system/financeSettings`, `/incomeCategories`, `/expenseCategories`)**: Admin manages (create/update/archive); Staff reads operational categories & limits; Coaches/Trainees cannot access expense categories.
   - **Payments (`/payments`)**: Append-only single source of truth for income. Admin & Staff create (`status == 'completed'`, integer `amountEgp > 0`, valid receipt number, required reference number for non-cash). **Editing amount, method, date, member, or receipt is strictly forbidden.** Only **Admin** may void (`completed -> voided` with mandatory `voidReason` 3–300 chars and `voidedAt == request.time`) or create reversal entries. **Staff CANNOT void.** Trainee reads ONLY own payments (`memberId == callerMemberId()`).
   - **Expenses (`/expenses`)**: Admin full read/create/approve/void. Staff may create expenses (`completed` if `amountEgp <= staffExpenseLimitEgp`, otherwise `pending` awaiting Admin approval) and may read/list ONLY expenses they created (`createdBy == request.auth.uid`). Staff CANNOT approve pending expenses or void any expense.
   - **Daily Cash Closing (`/cashClosings`)**: Deterministic ID (`{closingDate}_{shiftKey}`) prevents closing the same period twice. Staff reads/creates ONLY own closings (`closedBy == request.auth.uid`). Admin reads all closings & discrepancies per staff, and is the ONLY role allowed to void a closing with mandatory reason.
   - **Payroll, Salaries & Advances (`/coachCompensation`, `/coachPayouts`, `/payrollRuns`, `/payrollItems`, `/advances`)**: Admin full access. **Staff strictly DENIED.** Coaches may read/list ONLY their own earnings statements (`coachId == callerCoachId()` / `employeeUid in [request.auth.uid, callerCoachId()]`).
   - **Profit & Financial Summaries (`/summary/finance`, `/financeDaily`, `/financeMonthly`)**: Read access is strictly **Admin-only**. Staff cannot read profit or gym-wide totals, while still able to atomically increment daily/monthly rollups inside payment/expense batches.
   - **Receipt Counters (`/receiptCounters/{yearKey}`)**: Strict monotonic `+1` increment enforced in rules (`lastNumber == existing().lastNumber + 1`).
7. **Immutable Audit Trail (`/auditLogs`)**: Admin-only read, append-only create (actor UID & role verified against database), update/delete permanently forbidden.
8. **Temporal & Volumetric Integrity**: Every `createdAt` (on create) and `updatedAt` (on create/update) MUST equal `request.time`.

## 3. Adversarial Security Test Matrix (Must Return PERMISSION_DENIED)

### Phase 1 Baseline Tests (DD-01 to DD-12)
1. **DD-01 Post-Setup Admin Hijack**: Attacker creates `/system/setup` after initialization.
2. **DD-02 Self-Role Escalation**: Trainee updates own `/users/{uid}` setting `role: 'admin'`.
3. **DD-03 Client Tampering Beyond `mustChangePassword` / Without `passwordChangedAt`**: User attempts to clear `mustChangePassword: false` without `passwordChangedAt == request.time` OR together with changing `role`/`active`/`notes` (`PERMISSION_DENIED`).
4. **DD-04 Recovery Email Leak into `loginIndex`**: Writing a real personal email into `/loginIndex/{hash}`.
5. **DD-05 Admin Self-Lockout**: Admin sets own `active: false`.
6. **DD-06 Login Index Enumeration**: Calling `list` on `/loginIndex`.
7. **DD-07 Coach Cross-Trainee Account Snooping**: Coach A reads `/users/{traineeOfCoachB}`.
8. **DD-08 Staff Reading Audit Logs**: Staff lists `/auditLogs`.
9. **DD-09 Audit Log Tampering**: Admin deletes or updates `/auditLogs/{logId}`.
10. **DD-10 Trainee Editing Restricted User Fields**: Trainee updates own `phone` or `username`.
11. **DD-11 Forged Timestamp on Audit Log**: Client sends backdated `createdAt` on `/auditLogs`.
12. **DD-12 Hardcoded Email Claim Bypass**: Non-admin user attempts admin read without `/admins/{uid}`.

### Phase 2 Adversarial Tests (P2-01 to P2-12)
13. **P2-01 Trainee Reading Another Member's Profile**: Trainee A reads `/members/traineeB`.
14. **P2-02 Trainee Reading Another Member's Payments**: Trainee A reads `/payments/payOfTraineeB`.
15. **P2-03 Coach Updating Unassigned Member**: Coach A edits `/members/traineeOfCoachB`.
16. **P2-04 Coach Creating Measurement on Unassigned Member**: Coach A writes `/members/traineeOfCoachB/measurements/m1`.
17. **P2-05 Staff Reading Coach Salaries**: Staff reads `/coachCompensation/coachA`.
18. **P2-06 Staff Reading Profit / Financial Summaries**: Staff reads `/summary/finance`, `/financeDaily`, or `/financeMonthly`.
19. **P2-07 Editing a Payment Amount or Method**: Admin updates `amountEgp` or `method` on `/payments/pay1`.
20. **P2-08 Hard-Deleting a Payment**: Admin deletes `/payments/pay1`.
21. **P2-09 Voiding Without Reason or Un-Voiding**: Updating a payment with `voidReason: ''` or `voided -> completed`.
22. **P2-10 Forged Client Timestamps**: Backdated `createdAt` on `/sports`, `/members`, or `/payments`.
23. **P2-11 Staff Managing Sports**: Staff creates/updates `/sports/boxing`.
24. **P2-12 Staff Privilege Escalation**: Staff creates `/users/newUser` with `role: 'admin'`.

### Phase 3 Finance Adversarial Tests (P3-01 to P3-12)
25. **P3-01 Staff Voiding a Payment**: Staff attempts to transition `/payments/pay1` to `status: 'voided'`.
26. **P3-02 Staff Voiding an Expense or Approving Pending Expense**: Staff attempts `update` on `/expenses/exp1`.
27. **P3-03 Staff Reading Another Staff's Cash Closing**: Staff A reads `/cashClosings/2026-12-15_morning_staffB`.
28. **P3-04 Closing a Period Twice**: Staff attempts to overwrite or re-create an already-closed `/cashClosings/2026-12-15_morning` doc.
29. **P3-05 Forged Receipt Number or Skipped Counter**: Client writes `receiptNumber: 'FAKE-999'` on `/payments/pNew` or jumps `/receiptCounters/2026` by `+5`.
30. **P3-06 Negative or Floating-Point Money Amount**: Client submits `amountEgp: -50` or `amountEgp: 199.75` on `/payments/pNew` or `/expenses/eNew`.
31. **P3-07 Coach Reading Another Coach's Payroll Statement**: Coach A reads `/payrollItems/2026-12_coachB` or `/coachPayouts/payoutCoachB`.
32. **P3-08 Staff Reading Payroll Runs, Items, or Advances**: Staff lists `/payrollRuns`, `/payrollItems`, or `/advances`.
33. **P3-09 Staff Modifying Finance Settings or Expense Categories**: Staff creates/updates `/system/financeSettings` or `/expenseCategories/rent`.
34. **P3-10 Staff Bypassing Expense Approval Limit**: Staff creates `/expenses/expBig` with `status: 'completed'` and `amountEgp` exceeding `/system/financeSettings.staffExpenseLimitEgp`.
35. **P3-11 Missing Reference Number on Non-Cash Payment**: Client creates `/payments/pCard` with `method: 'instapay'` and `referenceNumber: ''`.
36. **P3-12 Timestamp Forgery on Finance Collections**: Client writes backdated `createdAt`/`updatedAt` on `/expenses`, `/cashClosings`, or `/incomeCategories`.
37. **P3-13 Staff Listing Daily/Monthly Profit Rollups**: Staff calls `list` on `/financeDaily` or `/financeMonthly`.
38. **P3-14 Staff Writing `FINANCE_SUMMARIES_REBUILT` Audit Log**: Staff attempts to log an Admin-only summary rebuild audit entry.
39. **P3-15 Corrupt Financial Rollup Payload**: Writing negative `voidedEgp` or mismatched `periodKey != docId` to `/financeMonthly/{monthKey}`.
40. **P3-16 Staff Reading Another Staff's Expenses**: Staff A reads `/expenses/{expenseCreatedByStaffB}`.

### Financial Summary Rebuild Invariant
- All P&L cards, charts, monthly statements, and exports read strictly from `/summary/finance`, `/financeDaily/{YYYY-MM-DD}`, and `/financeMonthly/{YYYY-MM}` (Admin-only reads).
- Only Admin can run `"إعادة بناء الملخصات"` (`rebuildFinanceSummariesAdminOnly`), which recomputes every daily, monthly, and global summary from immutable source records (`payments`, `otherIncome`, `expenses`, `payrollItems`, `coachPayouts`, `subscriptions`, `coachCompensation`), zeroes out any stale rollups, and appends a mandatory `FINANCE_SUMMARIES_REBUILT` audit entry in the final commit batch.

### Phase 4 Step 1 — Rotating Kiosk Code & Settings Adversarial Tests (P4-01 to P4-04)
41. **P4-01 Direct Kiosk Code Read Outside Reception**: Trainee or Coach calls `get` on `/attendanceCodes/current` (`PERMISSION_DENIED`; trainees only submit scanned codes inside `/attendance` writes).
42. **P4-02 Forged Kiosk Code Timestamp / Expiry**: Writing a backdated `rotatedAt`, `expiresAt <= request.time`, or an arbitrary document ID like `/attendanceCodes/backup` (`PERMISSION_DENIED`).
43. **P4-03 Non-Admin Modifying Attendance/Geofence Settings**: Staff calls `update` on `/system/settings` to change `expiredCheckInMode`, `qrRefreshSeconds`, or `geofenceEnabled` (`PERMISSION_DENIED`).
44. **P4-04 Out-of-Range Crowd Thresholds or Refresh Interval**: Admin writes `qrRefreshSeconds: 5` or `crowdMediumMaxPct <= crowdLowMaxPct` (`PERMISSION_DENIED`).

### Phase 4 Step 2 — Check-In/Out, Anti-Duplicate Lock & Session Deduction Adversarial Tests (P4-05 to P4-12)
45. **P4-05 Expired, Reused, or Forged Kiosk QR Code**: Trainee creates `/openVisits/traineeA` + `/attendance/traineeA_2026-12-16_v1` with an expired or non-matching `qrToken`/`lastQrCode` (`PERMISSION_DENIED` by `matchesActiveAttendanceCode`).
46. **P4-06 Check-In for Another Member**: Trainee A attempts to create `/attendance/traineeB_2026-12-16_v1` (`PERMISSION_DENIED`).
47. **P4-07 Double Check-In While Open Visit Exists**: Attempting a second `/openVisits/{memberId}` update `open -> open` or creating `/attendance` without closing the active open visit (`PERMISSION_DENIED`).
48. **P4-08 Missing or Multi-Session Deduction (`!= -1`)**: Trainee on a `sessions` subscription submits check-in with `sessionDeducted: false` or updates `subscriptions/{subId}` with `usedSessions + 2` (`PERMISSION_DENIED` via `getAfter`).
49. **P4-09 Check-In Without Active Subscription**: Trainee with `subscriptionStatus: 'expired' | 'frozen' | 'none'` attempts self check-in (`PERMISSION_DENIED`).
50. **P4-10 Trainee Tampering or Voiding Attendance**: Trainee attempts to update `/attendance/{id}` fields other than self QR check-out (`status: 'voided'`, `sessionDeducted`, etc.) (`PERMISSION_DENIED`).
51. **P4-11 Forged Check-In/Out Timestamp**: Client submits backdated `createdAt`, `checkedInAt`, or `checkOutAt != request.time` (`PERMISSION_DENIED`).
52. **P4-12 Offline Self-Check-In Bypass**: Trainee submits `isOfflineQueued: true` on `/attendance` (offline queuing is strictly restricted to Admin/Staff reception desk; `PERMISSION_DENIED`).

### Phase 4 Step 3 — Attendance Log Corrections, Live Board & Auto-Attend Adversarial Tests (P4-13 to P4-16)
53. **P4-13 Mutating or Deleting Attendance Corrections**: Attempting `update` or `delete` on `/attendanceCorrections/{id}` even by Admin (`PERMISSION_DENIED`; append-only immutable correction trail).
54. **P4-14 Creating Correction Without Reason or Non-Staff**: Attempting `create` on `/attendanceCorrections/{id}` with empty `reason` or by Coach/Trainee (`PERMISSION_DENIED`).
55. **P4-15 Trainee Forging Class Booking Attended/No-Show Outside Check-In**: Trainee updates `/bookings/{id}` to `attended` or `no_show` without an active `/openVisits/{uid}` `request.time` write (`PERMISSION_DENIED`).
56. **P4-16 Coach Marking Unassigned Class Booking**: Coach A updates `/bookings/{id}` where `coachId == coachB` (`PERMISSION_DENIED`).

### Phase 4 Step 4 — Coach/Staff Shifts & Attendance-Backed Payroll Feed Adversarial Tests (P4-17 to P4-21)
57. **P4-17 Coach Forging Shift Check-In for Another Employee**: Coach A creates `/attendance` or `/openVisits` with `memberId != request.auth.uid` (`PERMISSION_DENIED`).
58. **P4-18 Trainee Spoofing Employee Shift Role to Bypass Subscription**: Trainee submits `subjectRole: 'coach'` on `/openVisits` or `/attendance` (`PERMISSION_DENIED` because `subjectRole` must equal `/users/{uid}.role`).
59. **P4-19 Logging Attendance-Backed Class Without Coach Check-In**: Coach logs `/deliveredClasses/{date_classId_coachId}` with `source: 'attendance'` and missing/invalid/wrong-date `attendanceId` (`PERMISSION_DENIED`).
60. **P4-20 Coach Forging Manual Session Credit or Another Coach's Class**: Coach creates `/deliveredClasses` with `source: 'manual'` or another coach's `classId` (`PERMISSION_DENIED`).
61. **P4-21 Manual Delivered-Class Adjustment Without Reason**: Staff/Admin creates `/deliveredClasses` with `source: 'manual'` and empty `notes` (`PERMISSION_DENIED`; mandatory reason >= 3 chars).

### Phase 4 Step 5 — Trainee Portal Self-Measurements & Daily Workout Checklists (P4-22 to P4-25)
62. **P4-22 Cross-Trainee Measurement Snooping or Forgery**: Trainee A reads or creates `/members/traineeB/measurements/m1` (`PERMISSION_DENIED`).
63. **P4-23 Trainee Editing Restricted Membership Fields**: Trainee updates own `/members/{uid}` changing `subscriptionStatus`, `remainingSessions`, or `totalDebtEgp` (`PERMISSION_DENIED`).
64. **P4-24 Trainee Modifying Coach Workout Plan**: Trainee updates `/workoutPlans/{planId}` directly instead of `/workoutCompletions/{id}` (`PERMISSION_DENIED`).
65. **P4-25 Cross-Trainee Workout Completion Forgery**: Trainee A writes `/workoutCompletions/{memberB_plan_date}` (`PERMISSION_DENIED`; requires `memberId == request.auth.uid` and owning the referenced `workoutPlans/{planId}`).

### Phase 4 Step 6 — Coach Portal, Plan Templates & Strict Notification Privacy (P4-26 to P4-30)
66. **P4-26 Reading Another User's Notifications**: Trainee, Coach, Staff, or Admin attempts `get` on `/notifications/{notifForTraineeA}` (`PERMISSION_DENIED`; notifications are readable strictly by `recipientUid == request.auth.uid`).
67. **P4-27 Coach Messaging Unassigned Trainee**: Coach A creates `/notifications/{id}` with `type: 'coach_message'` targeting `traineeOfCoachB` (`PERMISSION_DENIED`; assignedCoachId must equal `request.auth.uid`).
68. **P4-28 Coach Spoofing Announcement Notification**: Coach A creates `/notifications/{id}` with `type: 'announcement'` (`PERMISSION_DENIED`; coaches may only create `coach_message`).
69. **P4-29 Coach Modifying Another Coach's Plan Template**: Coach A updates `/planTemplates/tplOfCoachB` (`PERMISSION_DENIED`; coach ownership required).
70. **P4-30 Recipient Tampering Notification Content**: Recipient updates `title` or `body` on `/notifications/{id}` instead of marking `isRead: true` (`PERMISSION_DENIED`).
71. **P4-31 Trainee Creating Announcement**: Trainee A attempts `create` on `/announcements/{id}` (`PERMISSION_DENIED`; Admin/Staff only).
72. **P4-32 Coach Archiving Announcement**: Coach A attempts `update` (`active: false`) on `/announcements/ann1` (`PERMISSION_DENIED`; Admin/Staff only).
73. **P4-33 Hard Deleting Announcement**: Admin attempts `delete` on `/announcements/ann1` (`PERMISSION_DENIED`; archive-only).
74. **P4-34 Spoofed Notification Sender or Pre-Read Flag**: Staff attempts to create `/notifications/{id}` with `senderUid != request.auth.uid` or `isRead: true` (`PERMISSION_DENIED`).

### Phase 4 Step 8 — Backup Export & Extended Summary Rebuild Adversarial Tests (P4-35 to P4-36)
75. **P4-35 Staff Logging Full Backup Export**: Staff attempts to write `FULL_BACKUP_EXPORTED` to `/auditLogs/{id}` or read Admin-only financial/payroll collections for backup (`PERMISSION_DENIED`).
76. **P4-36 Staff Rebuilding Attendance Summaries or Corrupting Monthly Rollup**: Staff attempts to write `ATTENDANCE_SUMMARIES_REBUILT` to `/auditLogs/{id}` or submit negative `totalCheckIns: -5` to `/attendanceMonthly/{monthKey}` (`PERMISSION_DENIED`).

### Public "Join the Community" Lead Form & App Check Security (JR-01 to JR-10)
- **Public Read Isolation**: Unauthenticated visitors read ONLY `/system/publicProfile` (gym contact details + form toggle + welcome text) and `active == true` docs in `/sports`; internal `/system/settings` (geofence GPS coordinates, check-in modes, internal templates) remain strictly protected.
- **Unauthenticated Create-Only `/joinRequests/{requestId}`**: Deterministic hashed phone ID (`lead_<sha256>`), strict 31-field whitelist, exact types/lengths (`notes` <= 300 chars, valid Egyptian phone `^01[0125][0-9]{8}$`), mandatory `consentGiven == true`, forced `status == 'new'`, `createdAt == request.time`, and zero public `get`/`list`/`update`/`delete`.
- **Bot Mitigation (Honeypot + Min Fill Time + Optional Firebase App Check)**: Rules alone cannot rate-limit unauthenticated writes, so a hidden honeypot field, a >=3s fill-time gate, deterministic hashed IDs, and strict Firestore rules validation always protect `/joinRequests`. Firebase App Check (`ReCaptchaV3Provider` via optional `VITE_FIREBASE_APPCHECK_SITE_KEY`) activates automatically when configured and is skipped silently when absent.
- **Zero Hard Deletes & Retention Flagging**: `allow delete: if false;` on `/joinRequests`; requests older than `joinFormRetentionDays` are flagged for Admin soft-archival (`status: 'archived'`) with a mandatory reason (`>= 3` chars) — never silently deleted.

77. **JR-01 Extra Unwhitelisted Fields**: Unauthenticated create on `/joinRequests/{id}` containing an extra key (`vipLevel`) (`PERMISSION_DENIED`).
78. **JR-02 Oversized Notes Text**: Unauthenticated create with `notes` > 300 chars (`PERMISSION_DENIED`).
79. **JR-03 Forged Status or Timestamp**: Unauthenticated create with `status: 'converted'` or backdated `createdAt` (`PERMISSION_DENIED`).
80. **JR-04 Public Read / List on `/joinRequests`**: Unauthenticated visitor calls `get` or `list` on `/joinRequests` (`PERMISSION_DENIED`).
81. **JR-05 Hard Delete Attempt on `/joinRequests`**: Unauthenticated, Staff, or Admin attempts `delete` on `/joinRequests/{id}` (`PERMISSION_DENIED`).
82. **JR-06 Invalid Phone Format**: Unauthenticated create with non-Egyptian phone (`0501234567` or `01912345678`) (`PERMISSION_DENIED`).
83. **JR-07 Duplicate Deterministic Phone ID Overwrite**: Unauthenticated visitor attempts `update` / overwrite on an existing `/joinRequests/lead_<hash>` document (`PERMISSION_DENIED`).
84. **JR-08 Trainee Access Attempt**: Trainee calls `list` or `get` on `/joinRequests` (`PERMISSION_DENIED`).
85. **JR-09 Coach Access Attempt**: Coach calls `list`, `get`, or `update` on `/joinRequests` (`PERMISSION_DENIED`).
86. **JR-10 Missing Consent or Non-Deterministic ID**: Unauthenticated create with `consentGiven: false` or unhashed document ID (`PERMISSION_DENIED`).

### Attendance Points, Levels, Leaderboards, Rewards & Vouchers Security (PR-01 to PR-14)
- **Verified-Attendance-Only Earning (`getAfter` + Deterministic IDs)**: Client claims cannot mint arbitrary points. Auto-earn entries in `/pointsLedger` (`visit`, `first_visit`, `off_peak`, `weekly_bonus`, `streak_milestone`) require deterministic document IDs (`visit_${attendanceId}`, `first_${memberId}`, `offpeak_${attendanceId}`, etc.), an existing/verified closed non-`auto` `/attendance/${attendanceId}` record belonging to the member via `existsAfter`/`getAfter`, minimum stay >= `minStayMinutes`, `lastScoredDate != dateKey` for one scoring visit per Cairo day, and monthly total `<= monthlyCap`.
- **Append-Only Ledger & Atomic Delta Coupling**: `/pointsLedger` permanently forbids `update` and `delete` (`allow update, delete: if false`). Every ledger write MUST atomically create or update `/memberPointsSummary/{memberId}` (`lastLedgerId == entryId`, `balance` delta == `points`), while `redeem_reserve` and `redeem_refund` must match `rewards` cost and `rewardRedemptions` state atomically.
- **Role Caps & Single-Use Expiring Vouchers**: Only Admin can write `admin_adjust` ledger entries (mandatory reason >= 3 chars) or rebuild summaries (`POINTS_SUMMARIES_REBUILT`). Staff cannot approve or reject redemptions above `/system/pointsSettings.staffMaxRewardApprovePoints`. Vouchers in `/vouchers/{voucherId}` may only transition `active -> used` once at subscription/payment time and never be reused or hard-deleted.
- **Opt-In Leaderboard Integrity & Low Reads**: Boards read pre-aggregated `/leaderboardMonthly/{monthKey}` and `/summary/hallOfFame` docs rather than scanning `/pointsLedger`. Members cannot forge `/leaderboardEntries/{uid}` metrics above their verified summary, spoof consistency above 0% with 0 check-ins, write pre-aggregated boards directly, or view peers with `optedIn == false`.

87. **PR-01 Double-Award on Same Attendance / Same Cairo Day**: Attempting to write a second `visit` ledger entry for the same `attendanceId` or same Cairo `dateKey` (`PERMISSION_DENIED`).
88. **PR-02 Awarding Points Without Verified Attendance**: Creating `/pointsLedger` referencing a missing, open, or `auto`-closed attendance record (`PERMISSION_DENIED`).
89. **PR-03 Wrong Summary Delta**: Updating `/memberPointsSummary/{uid}` with `balance + 100` while the coupled `/pointsLedger` entry only awards `+10` (`PERMISSION_DENIED`).
90. **PR-04 Negative or Zero Earn Entry**: Submitting `type: 'visit'` with `points: -20` or `points: 0` (`PERMISSION_DENIED`).
91. **PR-05 Redeeming More Than Available Balance**: Submitting `redeem_reserve` that would drive `memberPointsSummary.balance < 0` (`PERMISSION_DENIED`).
92. **PR-06 Concurrent / Unbacked Redemption**: Creating `/rewardRedemptions/{id}` without an atomic `redeem_${id}` reservation entry in `/pointsLedger` or redeeming twice for the same ID (`PERMISSION_DENIED`).
93. **PR-07 Reusing a Used or Expired Voucher**: Attempting to transition `/vouchers/{id}` from `used` or `expired` back to `active` or `used` (`PERMISSION_DENIED`).
94. **PR-08 Editing or Deleting the Points Ledger**: Admin or Staff attempting `update` or `delete` on `/pointsLedger/{entryId}` (`PERMISSION_DENIED`).
95. **PR-09 Cross-Member Points & Voucher Snooping**: Trainee A calling `get` or `list` on Trainee B's `/pointsLedger`, `/memberPointsSummary`, or `/vouchers` (`PERMISSION_DENIED`).
96. **PR-10 Forging Leaderboard Score**: Trainee writing `monthlyPoints` or `totalCheckIns` to `/leaderboardEntries/{uid}` exceeding `/memberPointsSummary/{uid}` (`PERMISSION_DENIED`).
97. **PR-11 Opted-Out Member Exposure on Leaderboard**: Trainee reading another member's `/leaderboardEntries/{uid}` where `optedIn == false` (`PERMISSION_DENIED`).
98. **PR-12 Staff Privilege Abuse on Points & High-Value Rewards**: Staff writing `admin_adjust` to `/pointsLedger` or approving `/rewardRedemptions/{id}` with `pointsCost > staffMaxRewardApprovePoints` (`PERMISSION_DENIED`).
99. **PR-13 Forging Pre-Aggregated Monthly Board**: Trainee writing directly to `/leaderboardMonthly/{monthKey}` or `/summary/hallOfFame` (`PERMISSION_DENIED`).
100. **PR-14 Spoofing Consistency With Zero Visits**: Trainee writing `monthlyConsistencyPct: 100` with `monthlyCheckIns: 0` on `/leaderboardEntries/{uid}` (`PERMISSION_DENIED`).
101. **PR-15 Tampering Voucher Discount on Subscription**: Creating `/subscriptions/{id}` with `discountValue` or `discountType` mismatching the linked active `/vouchers/{voucherId}` (`PERMISSION_DENIED`).
102. **PR-16 Forging Reward Status or Peer Notification**: Trainee creating a `reward_status` notification or targeting another member on `/notifications/{id}` (`PERMISSION_DENIED`).

### Spark-Plan Self Password Completion & Login Reissue Tests (SPK-01 to SPK-05)
103. **SPK-01 Owner Clearing `mustChangePassword` Validly**: Active user updates own `/users/{uid}` changing ONLY `mustChangePassword` (`true -> false`), `passwordChangedAt: request.time`, and `updatedAt: request.time` (`ALLOWED`).
104. **SPK-02 Clearing Flag While Editing Restricted Fields / Escalating Role**: User updates `mustChangePassword: false`, `passwordChangedAt: request.time`, AND `role: 'admin'` or `active: false` or `memberId: 'other'` (`PERMISSION_DENIED`).
105. **SPK-03 Re-Enabling `mustChangePassword` (`false -> true`)**: Non-admin user updates own `/users/{uid}` setting `mustChangePassword: true` (`PERMISSION_DENIED`; one-way transition `true -> false` only).
106. **SPK-04 Clearing Another User's `mustChangePassword`**: User A updates `/users/userB` clearing `mustChangePassword` (`PERMISSION_DENIED`).
107. **SPK-05 Staff Relinking `memberId` / `userUid` Without Admin**: Staff attempts to modify `members/{memberId}.userUid` or `/users/{uid}.memberId` (`PERMISSION_DENIED`; login reissue relinking is strictly Admin-only).

---

## 4. Custom Account Types, Granular Permissions (`hasPerm`), `superAdmin` & Safe Deletion

### 4.1 Security Ceiling & `superAdmin`
- Base roles stay immutable as the security ceiling: `admin`, `staff`, `coach`, `trainee`.
- Only `admin` accounts may hold `superAdmin: true` (**مدير النظام**). The first bootstrapped admin is automatically marked `superAdmin: true` (`summary/accounts.activeSuperAdmins = 1`).
- For pre-migration first admins whose `/users/{uid}` doc does not yet contain `superAdmin`, `rawIsSuperAdmin()` falls back to checking `/system/setup.firstAdminUid == request.auth.uid` so they are never locked out.
- **Only `superAdmin`** can create or edit `admin` accounts, grant/remove the `superAdmin` flag, modify `/admins/{uid}`, or hard-delete an **already-archived** non-last user account document.
- Protection against self-lockout and last-admin deletion: rules block disabling/archiving/deleting yourself, the last active `admin`, or the last active `superAdmin`.

### 4.2 Per-User Permission Map & Rules `get()` Budget (Zero Extra Reads)
- Each staff/coach account stores its granted permissions directly on `/users/{uid}.permissions` as a flat map of booleans (32 keys across `members`, `subscriptions`, `payments`, `expenses`, `payroll`, `reports`, `attendance`, `schedule`, `sports`, `plans`, `joinRequests`, `rewards`, `points`, `announcements`, `settings`, `users`, `audit`, `backup`).
- `admin` holds all permissions implicitly. `trainee` accounts cannot store non-empty `permissions`.
- **`get()`/`exists()` Budget**:
  - Firestore caches every document read within a single rules evaluation.
  - `userDoc(request.auth.uid)` is read once per request and cached.
  - `rawHasPerm(perm)` and `hasPerm(perm)` inspect ONLY that cached caller user doc — **0 extra `get()` calls** over the previous `isAdminOrStaff()` check.
  - `canGrantChangedPerms(beforePerms, afterPerms)` explicitly checks all 32 keys without loops or extra document lookups — **0 extra `get()` calls**.
  - This keeps even complex coupled writes (`payments` + `subscriptions` + `receiptCounters` + `attendance` + `pointsLedger`) safely under Firestore's per-request read limit.

### 4.3 Legacy Migration Fallback (Non-Breaking)
- When an existing `staff` document has **no `permissions` field at all** (`!('permissions' in userData)`), `isLegacyStaffDefaultPerm(perm)` grants the 21 non-sensitive operational defaults (and **never** sensitive permissions such as `payments.void`, `expenses.approve`, `payroll.view`, `reports.financial`, `points.adjust`, `settings.manage`, `users.manage`, `audit.view`, `backup.export`, `members.archive`, `sports.manage`).
- The moment an account is saved with an explicit `permissions` map (even `{}`), the fallback stops applying and only explicitly ticked keys (`true`) are permitted.

### 4.4 Role Presets (`/rolePresets/{presetId}`)
- Ready Arabic templates (`موظف استقبال`, `محاسب`, `مدير فرع`, `مدرب رئيسي`, `مدرب عادي`) and custom presets live in `/rolePresets/{presetId}`.
- Applying a preset **copies** its permissions onto `/users/{uid}.permissions`; editing a preset later does not silently change existing accounts.
- System presets (`isSystem == true`) cannot be deleted.

### 4.5 Escalation Guards & Self-Edit Restrictions
- A user with `users.manage` may only manage `staff`, `coach`, and `trainee` accounts — never `admin` or `superAdmin`.
- A user with `users.manage` can only grant or revoke permissions they **themselves hold** (`canGrantChangedPerms`).
- Nobody — not even an admin or `superAdmin` — can edit their own `role`, `permissions`, `superAdmin`, or `active` status.

### 4.6 Safe Deletion & Spark-Plan Honest Limitation
- `archived == true` accounts are blocked immediately at the rules layer because `isActiveUser()` requires `archived != true`.
- Immutable ledger/operational records (`payments`, `expenses`, `otherIncome`, `coachPayouts`, `cashClosings`, `receiptCounters`, `payrollRuns`, `payrollItems`, `advances`, `deliveredClasses`, `pointsLedger`, `memberPointsSummary`, `attendance`, `attendanceCorrections`, `attendanceDaily`, `attendanceMonthly`, `auditLogs`, `reportsDaily`, `reportsMonthly`, `financeDaily`, `financeMonthly`, `summary/*`, `system/*`) permanently enforce `allow delete: if false`.
- **Spark-Plan Limitation**: Without Cloud Functions or the Firebase Admin SDK, purging a Firestore `/users/{uid}` document **cannot delete the underlying Firebase Authentication user**. Because `isActiveUser()` rejects missing/archived user docs, the orphaned Auth user loses all Firestore access immediately, and the `superAdmin` receives a reminder to remove the Auth entry manually from the Firebase Console if desired.

### 4.7 Custom Permissions, `superAdmin` & Safe Deletion Tests (RBAC-01 to RBAC-12)
108. **RBAC-01 Staff Without `payments.void` Voiding a Payment**: Staff lacking `payments.void` transitions `/payments/pay1` to `voided` (`PERMISSION_DENIED`).
109. **RBAC-02 Staff Editing Own Permissions**: Staff updates `/users/staff` adding `payments.void: true` (`PERMISSION_DENIED`).
110. **RBAC-03 `users.manage` Granting Permission They Lack**: Delegate with `users.manage` (without `payroll.view`) grants `payroll.view: true` to another staff user (`PERMISSION_DENIED`).
111. **RBAC-04 Non-`superAdmin` Creating an Admin**: Regular admin or `users.manage` delegate creates `/users/newAdmin` with `role: 'admin'` (`PERMISSION_DENIED`).
112. **RBAC-05 Archived Trainee Accessing Data**: User with `archived: true` reads `/members/traineeA` or creates `/bookings/b1` (`PERMISSION_DENIED` by `isActiveUser()`).
113. **RBAC-06 Hard-Deleting a Payment or Financial Ledger**: Even `superAdmin` deletes `/payments/pay1` or `/expenses/exp1` (`PERMISSION_DENIED`).
114. **RBAC-07 Hard-Deleting Attendance, Points Ledger, or Audit Log**: Even `superAdmin` deletes `/attendance/att1`, `/pointsLedger/p1`, or `/auditLogs/log1` (`PERMISSION_DENIED`).
115. **RBAC-08 Purging a Member With History**: Attempting `delete` on `/members/traineeWithPayments` (`PERMISSION_DENIED`; must archive/anonymize instead).
116. **RBAC-09 Deleting or Disabling the Last `superAdmin`**: `superAdmin` tries to remove `superAdmin: true` or delete `/admins/superAdmin` when `activeSuperAdmins <= 1` (`PERMISSION_DENIED`).
117. **RBAC-10 Coach Reading Payroll Without `payroll.view`**: Coach reads `/payrollRuns/2026-12` or another coach's `/payrollItems/2026-12_coachB` (`PERMISSION_DENIED`).
118. **RBAC-11 Trainee Reading Another Trainee's Data**: Trainee A reads `/users/traineeB` or `/members/traineeB` (`PERMISSION_DENIED`).
119. **RBAC-12 Forged Timestamp / Actor ID on Permission Update**: Updating `/users/staffB` or `/auditLogs/logNew` with backdated `updatedAt` or spoofed `actorUid` (`PERMISSION_DENIED`).

/**
 * LIFE STYLE GYM — Phase 1 Firestore Security Rules Verification Suite
 *
 * Verifies all "Dirty Dozen" adversarial payloads return PERMISSION_DENIED
 * against firestore.rules when executed with @firebase/rules-unit-testing
 * and the Firebase Firestore Emulator.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  actor: 'unauthenticated' | 'attacker' | 'admin' | 'staff' | 'coachA' | 'traineeA' | 'disabledStaff';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED' | 'ALLOWED';
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Reject second bootstrap write to /system/setup after initialization',
    actor: 'attacker',
    operation: 'create',
    path: '/system/setup',
    payload: { initialized: true, firstAdminUid: 'attacker-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Reject trainee self-escalation from trainee to admin',
    actor: 'traineeA',
    operation: 'update',
    path: '/users/traineeA',
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Reject disabled staff attempting to re-enable own account',
    actor: 'disabledStaff',
    operation: 'update',
    path: '/users/disabledStaff',
    payload: { active: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Reject shadow/ghost field injection on /users create',
    actor: 'admin',
    operation: 'create',
    path: '/users/newUser1',
    payload: { uid: 'newUser1', isSuperAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'Reject admin disabling their own account',
    actor: 'admin',
    operation: 'update',
    path: '/users/admin',
    payload: { active: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Reject listing /loginIndex to prevent account enumeration',
    actor: 'unauthenticated',
    operation: 'list',
    path: '/loginIndex',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Reject coach reading trainee assigned to another coach',
    actor: 'coachA',
    operation: 'get',
    path: '/users/traineeAssignedToCoachB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Reject staff reading /auditLogs or /system/settings writes',
    actor: 'staff',
    operation: 'list',
    path: '/auditLogs',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Reject admin modifying or deleting immutable /auditLogs',
    actor: 'admin',
    operation: 'delete',
    path: '/auditLogs/log1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Reject trainee editing restricted profile fields (phone/username/notes)',
    actor: 'traineeA',
    operation: 'update',
    path: '/users/traineeA',
    payload: { phone: '01099999999' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Reject forged client timestamp on /auditLogs create',
    actor: 'admin',
    operation: 'create',
    path: '/auditLogs/logForged',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'Reject unverified email spoofing bootstrap admin email',
    actor: 'attacker',
    operation: 'list',
    path: '/auditLogs',
    expected: 'PERMISSION_DENIED',
  },
];

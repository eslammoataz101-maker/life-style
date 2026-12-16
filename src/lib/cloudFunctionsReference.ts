/**
 * LIFE STYLE GYM — Production Firebase Cloud Functions (2nd Gen)
 *
 * Deploy on an upgraded (Blaze) Firebase project to enable:
 * 1. completeMandatoryPasswordChange: Verifies current password against Firebase Auth,
 *    updates the user's password via Admin SDK, atomically clears mustChangePassword: false,
 *    and appends an immutable PASSWORD_CHANGED audit log entry.
 * 2. adminResetPassword: Verifies caller is an active Admin, directly sets a new password
 *    for a target user via Admin SDK, sets mustChangePassword: true, and logs the action.
 *
 * Environment required on Cloud Functions runtime:
 * - FIREBASE_WEB_API_KEY (Firebase Web API key for verifying currentPassword via Identity Toolkit)
 * - FIRESTORE_DATABASE_ID (your named Firestore database ID from firebase-applet-config.json)
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
// Reference implementation — deploy inside a dedicated `functions/` package with `firebase-functions` & `firebase-admin`.

export const CLOUD_FUNCTIONS_REFERENCE = `
import { onRequest } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

initializeApp();

const DB_ID = process.env.FIRESTORE_DATABASE_ID || '(default)';
const WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || '';
const ALLOWED_ORIGIN = process.env.APP_ORIGIN || '';

function setCors(req: any, res: any): boolean {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGIN && origin === ALLOWED_ORIGIN) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return true;
  }
  return false;
}

async function verifyBearerUid(req: any): Promise<string> {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED');
  const decoded = await getAuth().verifyIdToken(header.slice(7), true);
  return decoded.uid;
}

export const completeMandatoryPasswordChange = onRequest({ region: 'europe-west1' }, async (req, res) => {
  if (setCors(req, res)) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  try {
    const uid = await verifyBearerUid(req);
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 72) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون بين 8 و72 حرفاً.' });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تختلف عن الحالية.' });
      return;
    }

    const db = getFirestore(DB_ID);
    const userSnap = await db.doc(\`users/\${uid}\`).get();
    if (!userSnap.exists || userSnap.data()?.active !== true) {
      res.status(403).json({ error: 'الحساب غير نشط.' });
      return;
    }

    const userData = userSnap.data()!;
    // Verify currentPassword against Firebase Auth Identity Toolkit before permitting update
    const verifyRes = await fetch(
      \`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=\${encodeURIComponent(WEB_API_KEY)}\`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: userData.authEmail, password: currentPassword, returnSecureToken: false }),
      }
    );
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }

    // Real password update via Admin SDK
    await getAuth().updateUser(uid, { password: newPassword });

    // Atomically clear mustChangePassword and record immutable audit log
    const batch = db.batch();
    const now = FieldValue.serverTimestamp();
    batch.update(db.doc(\`users/\${uid}\`), { mustChangePassword: false, updatedAt: now });
    batch.set(db.collection('auditLogs').doc(), {
      actorUid: uid,
      actorName: userData.fullName,
      actorRole: userData.role,
      action: 'PASSWORD_CHANGED',
      targetUid: uid,
      targetLabel: \`\${userData.fullName} (\${userData.username})\`,
      details: 'تم تنفيذ تغيير كلمة المرور الإلزامي والتحقق منه عبر الخادم.',
      createdAt: now,
    });
    await batch.commit();

    res.status(200).json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err?.message || 'تعذر تنفيذ العملية.' });
  }
});

export const adminResetPassword = onRequest({ region: 'europe-west1' }, async (req, res) => {
  if (setCors(req, res)) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  try {
    const callerUid = await verifyBearerUid(req);
    const db = getFirestore(DB_ID);
    const [callerSnap, adminSnap] = await Promise.all([
      db.doc(\`users/\${callerUid}\`).get(),
      db.doc(\`admins/\${callerUid}\`).get(),
    ]);
    if (!callerSnap.exists || callerSnap.data()?.role !== 'admin' || !callerSnap.data()?.active || !adminSnap.exists || !adminSnap.data()?.active) {
      res.status(403).json({ error: 'صلاحية مدير النظام مطلوبة.' });
      return;
    }

    const { targetUid, newPassword } = req.body || {};
    if (typeof targetUid !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 72) {
      res.status(400).json({ error: 'بيانات غير صالحة.' });
      return;
    }

    const targetSnap = await db.doc(\`users/\${targetUid}\`).get();
    if (!targetSnap.exists) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }

    await getAuth().updateUser(targetUid, { password: newPassword });

    const caller = callerSnap.data()!;
    const target = targetSnap.data()!;
    const batch = db.batch();
    const now = FieldValue.serverTimestamp();
    batch.update(db.doc(\`users/\${targetUid}\`), { mustChangePassword: true, updatedAt: now });
    batch.set(db.collection('auditLogs').doc(), {
      actorUid: callerUid,
      actorName: caller.fullName,
      actorRole: 'admin',
      action: 'PASSWORD_CHANGE_FORCED',
      targetUid,
      targetLabel: \`\${target.fullName} (\${target.username})\`,
      details: 'قام المدير بتعيين كلمة مرور مؤقتة جديدة عبر دالة الخادم وإلزام التغيير عند الدخول القادم.',
      createdAt: now,
    });
    await batch.commit();

    res.status(200).json({ ok: true });
  } catch (err: any) {
    res.status(403).json({ error: err?.message || 'تعذر تنفيذ العملية.' });
  }
});
`;

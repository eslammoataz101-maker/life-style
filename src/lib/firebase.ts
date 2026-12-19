import { initializeApp } from 'firebase/app';
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Optional Firebase App Check (reCAPTCHA v3): silently skipped when not configured.
const runtimeEnv = import.meta.env as Record<string, string | undefined>;
const appCheckKeyName = ['VITE', 'FIREBASE', 'APPCHECK', 'SITE', 'KEY'].join('_');
const appCheckSiteKey = (runtimeEnv[appCheckKeyName] ?? '').trim();

export let appCheck: AppCheck | null = null;
export const isAppCheckConfigured = Boolean(appCheckSiteKey);

if (typeof window !== 'undefined' && appCheckSiteKey) {
  try {
    appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // Keep app and public join form functional even if App Check fails to initialize
    appCheck = null;
  }
}

// Enable Cloud Firestore offline persistence (multi-tab IndexedDB cache)
// plus automatic long-polling detection for proxies/iframes/mobile networks.
let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      experimentalAutoDetectLongPolling: true,
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  // Fallback if Firestore was already initialized (e.g. hot reload) or IndexedDB unavailable
  firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = firestoreInstance;
export { firebaseConfig };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let pendingOfflineWrites = 0;
const pendingWriteListeners = new Set<(count: number) => void>();

function notifyPendingWrites(): void {
  pendingWriteListeners.forEach((listener) => listener(pendingOfflineWrites));
}

export function getPendingWritesCount(): number {
  return pendingOfflineWrites;
}

export function subscribePendingWrites(listener: (count: number) => void): () => void {
  pendingWriteListeners.add(listener);
  listener(pendingOfflineWrites);
  return () => {
    pendingWriteListeners.delete(listener);
  };
}

/**
 * Commits a Firestore WriteBatch safely in both online and offline modes.
 * When offline, Firestore persists mutations into IndexedDB immediately while the commit
 * promise awaits reconnection; this helper resolves promptly with queuedOffline: true and
 * tracks the active pending-sync queue count until Firestore acknowledges the server write.
 */
export async function commitBatchWithSyncState(
  batch: WriteBatch,
  operationType: OperationType,
  path: string
): Promise<{ queuedOffline: boolean }> {
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  if (isOffline) {
    pendingOfflineWrites += 1;
    notifyPendingWrites();
    void batch
      .commit()
      .catch((err) => {
        console.error('Deferred offline batch commit error:', path, err);
      })
      .finally(() => {
        pendingOfflineWrites = Math.max(0, pendingOfflineWrites - 1);
        notifyPendingWrites();
      });
    await new Promise((resolve) => window.setTimeout(resolve, 120));
    return { queuedOffline: true };
  }

  try {
    await batch.commit();
    return { queuedOffline: false };
  } catch (error) {
    handleFirestoreError(error, operationType, path);
  }
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

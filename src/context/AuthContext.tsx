import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { checkSystemInitialized, getSystemSettings } from '../services/authService';
import type { SystemSettings, UserAccount } from '../types/auth';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userProfile: UserAccount | null;
  settings: SystemSettings | null;
  systemInitialized: boolean | null;
  initError: string | null;
  disabledNotice: string | null;
  clearDisabledNotice: () => void;
  logout: () => Promise<void>;
  refreshSystemState: () => Promise<void>;
  refreshSettings: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserAccount | null>(null);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [systemInitialized, setSystemInitialized] = useState<boolean | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [disabledNotice, setDisabledNotice] = useState<string | null>(null);

  const refreshSystemState = useCallback(async () => {
    setInitError(null);
    try {
      const initialized = await checkSystemInitialized();
      setSystemInitialized(initialized);
    } catch {
      setInitError('تعذر التحقق من حالة تهيئة النظام. يرجى التأكد من الاتصال بقاعدة البيانات والمحاولة مرة أخرى.');
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const data = await getSystemSettings();
      setSettings(data);
    } catch {
      // Non-fatal if settings not yet created
    }
  }, []);

  useEffect(() => {
    void refreshSystemState();
  }, [refreshSystemState]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        setSettings(null);
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Real-time listener on own /users/{uid} doc so disabling an account immediately revokes session
  const uid = firebaseUser?.uid ?? null;
  useEffect(() => {
    if (!uid) return;

    const path = `users/${uid}`;
    const unsubscribe = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) {
          // Might be mid-bootstrap; only sign out if system is already initialized
          if (systemInitialized === true) {
            setUserProfile(null);
            setDisabledNotice('لم يتم العثور على ملف الصلاحيات لهذا الحساب. يرجى مراجعة الإدارة.');
            void signOut(auth);
          }
          setAuthReady(true);
          return;
        }

        const profile = snap.data() as UserAccount;
        if (!profile.active) {
          setUserProfile(null);
          setDisabledNotice('تم تعطيل حسابك من قبل إدارة النادي. يرجى التواصل مع الإدارة لإعادة التفعيل.');
          void signOut(auth);
          setAuthReady(true);
          return;
        }

        setUserProfile(profile);
        setSystemInitialized(true);
        setAuthReady(true);
      },
      (error) => {
        setAuthReady(true);
        handleFirestoreError(error, OperationType.GET, path);
      }
    );

    return unsubscribe;
  }, [uid, systemInitialized]);

  // Load gym settings once userProfile is active
  const profileActive = Boolean(userProfile?.active);
  useEffect(() => {
    if (!profileActive) return;
    void refreshSettings();
  }, [profileActive, refreshSettings]);

  const logout = useCallback(async () => {
    setDisabledNotice(null);
    await signOut(auth);
    setUserProfile(null);
    setSettings(null);
  }, []);

  const clearDisabledNotice = useCallback(() => {
    setDisabledNotice(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        firebaseUser,
        userProfile,
        settings,
        systemInitialized,
        initError,
        disabledNotice,
        clearDisabledNotice,
        logout,
        refreshSystemState,
        refreshSettings,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

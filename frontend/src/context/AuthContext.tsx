import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  firebaseAuth,
  googleProvider,
  isFirebaseConfigured,
  isGoogleAuthEnabled,
} from '../config/firebase';
import { configureApiAuth } from '../services/apiClient';

export interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  emailVerified: boolean;
  isConfigured: boolean;
  googleEnabled: boolean;
  sessionExpiredNotice: string | null;
  clearSessionExpiredNotice: () => void;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUser: () => Promise<boolean>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function requireAuthInstance() {
  if (!firebaseAuth || !isFirebaseConfigured) {
    throw new Error(
      'Firebase Authentication is not configured. Populate VITE_FIREBASE_* variables in frontend/.env.'
    );
  }
  return firebaseAuth;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseAuth || !isFirebaseConfigured) {
      setLoading(false);
      return;
    }

    const unsubscribe = onIdTokenChanged(firebaseAuth, (nextUser) => {
      setUser(nextUser);
      setEmailVerified(Boolean(nextUser?.emailVerified));
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const getIdToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    const activeUser = firebaseAuth?.currentUser;
    if (!activeUser) return null;
    try {
      return await activeUser.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  }, []);

  const logout = useCallback(async () => {
    if (!firebaseAuth) return;
    await signOut(firebaseAuth);
  }, []);

  const handleUnauthorized = useCallback(async () => {
    setSessionExpiredNotice('Your session expired or was revoked. Please sign in again.');
    if (firebaseAuth?.currentUser) {
      await signOut(firebaseAuth);
    }
  }, []);

  useEffect(() => {
    configureApiAuth({
      getToken: getIdToken,
      onUnauthorized: handleUnauthorized,
    });
    return () => {
      configureApiAuth({ getToken: null, onUnauthorized: null });
    };
  }, [getIdToken, handleUnauthorized]);

  const clearSessionExpiredNotice = useCallback(() => {
    setSessionExpiredNotice(null);
  }, []);

  const login = useCallback(
    async (email: string, password: string, rememberMe = true) => {
      const auth = requireAuthInstance();
      setSessionExpiredNotice(null);
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
      await signInWithEmailAndPassword(auth, email.trim(), password);
    },
    []
  );

  const register = useCallback(async (name: string, email: string, password: string) => {
    const auth = requireAuthInstance();
    setSessionExpiredNotice(null);
    await setPersistence(auth, browserLocalPersistence);
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const trimmedName = name.trim();
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
    }
    await sendEmailVerification(credential.user);
    setUser(auth.currentUser);
    setEmailVerified(Boolean(auth.currentUser?.emailVerified));
  }, []);

  const loginWithGoogle = useCallback(async () => {
    const auth = requireAuthInstance();
    if (!isGoogleAuthEnabled) {
      throw new Error('Google sign-in is disabled for this workspace.');
    }
    setSessionExpiredNotice(null);
    await setPersistence(auth, browserLocalPersistence);
    await signInWithPopup(auth, googleProvider);
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    const auth = requireAuthInstance();
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    const auth = requireAuthInstance();
    if (!auth.currentUser) {
      throw new Error('Sign in before requesting a verification email.');
    }
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshUser = useCallback(async (): Promise<boolean> => {
    const auth = requireAuthInstance();
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const verified = Boolean(auth.currentUser.emailVerified);
    if (verified) {
      // Force-refresh the ID token so backend JWT claims immediately reflect email_verified=true.
      await auth.currentUser.getIdToken(true);
    }
    setUser(auth.currentUser);
    setEmailVerified(verified);
    return verified;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      emailVerified,
      isConfigured: isFirebaseConfigured,
      googleEnabled: isGoogleAuthEnabled,
      sessionExpiredNotice,
      clearSessionExpiredNotice,
      login,
      register,
      loginWithGoogle,
      logout,
      sendPasswordReset,
      resendVerificationEmail,
      refreshUser,
      getIdToken,
    }),
    [
      clearSessionExpiredNotice,
      emailVerified,
      getIdToken,
      loading,
      login,
      loginWithGoogle,
      logout,
      refreshUser,
      register,
      resendVerificationEmail,
      sendPasswordReset,
      sessionExpiredNotice,
      user,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}

import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
};

function isNonPlaceholderValue(value: string): boolean {
  if (!value) return false;
  return !value.startsWith('your-');
}

export const isFirebaseConfigured = Boolean(
  isNonPlaceholderValue(firebaseConfig.apiKey) &&
    isNonPlaceholderValue(firebaseConfig.authDomain) &&
    isNonPlaceholderValue(firebaseConfig.projectId) &&
    isNonPlaceholderValue(firebaseConfig.appId)
);

/**
 * Google Sign-In is opt-in and defaults to disabled (`false`) whenever
 * `VITE_FIREBASE_ENABLE_GOOGLE_AUTH` is missing, empty, or any value other than `"true"`.
 */
export const isGoogleAuthEnabled =
  isFirebaseConfigured &&
  import.meta.env.VITE_FIREBASE_ENABLE_GOOGLE_AUTH?.trim().toLowerCase() === 'true';

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;

if (isFirebaseConfigured) {
  firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  firebaseAuth = getAuth(firebaseApp);
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export { firebaseApp, firebaseAuth };

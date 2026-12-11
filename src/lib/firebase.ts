import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';

export const cloudConfigured = Boolean(import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID && import.meta.env.VITE_FIREBASE_AUTH_DOMAIN && import.meta.env.VITE_FIREBASE_APP_ID);
const config = cloudConfigured ? {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
} : {apiKey: 'demo-only-not-a-real-key', projectId: 'demo-eduyield', appId: 'demo'};
export const firebaseApp = getApps().length ? getApp() : initializeApp(config);
export const legacyFirestoreFallbackEnabled =
  (typeof __LEGACY_FIRESTORE_FALLBACK__ !== 'undefined' && __LEGACY_FIRESTORE_FALLBACK__ === true) ||
  import.meta.env.VITE_LEGACY_FIRESTORE_FALLBACK === 'true';
export const auth = getAuth(firebaseApp);
export const signInWithGoogle = () => {
  if (!cloudConfigured) throw new Error('Cloud setup required. See README.md.');
  return signInWithPopup(auth, new GoogleAuthProvider());
};
export const logOut = () => signOut(auth);
export enum OperationType { CREATE='create', UPDATE='update', DELETE='delete', LIST='list', GET='get', WRITE='write' }
export function handleFirestoreError(error: unknown, operationType: OperationType, _path: string | null): never {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : 'unknown';
  throw new Error(`Database ${operationType} failed (${code}). Check connection and access permissions.`);
}

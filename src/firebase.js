import { initializeApp } from 'firebase/app'
import {
  getAuth,
  signInAnonymously,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

// These four values are public by design — a Firebase web config ships inside
// every client bundle. Access control lives in firestore.rules and in the
// Authentication > Authorized domains list, never in this file.
const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

const missing = Object.entries(cfg)
  .filter(([, v]) => !v)
  .map(([k]) => k)

if (missing.length && import.meta.env.DEV) {
  // Fail loudly here rather than with an opaque Firebase error at the first write.
  console.error(
    `[tripsplit] Missing env vars: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`
  )
}

const app = initializeApp(cfg)

export const auth = getAuth(app)
export const db = getFirestore(app)

export const getUid = () =>
  auth.currentUser
    ? Promise.resolve(auth.currentUser.uid)
    : signInAnonymously(auth).then((r) => r.user.uid)

export const signInGoogle = () => signInWithPopup(auth, new GoogleAuthProvider())
export const logOut = () => signOut(auth)
export { onAuthStateChanged }
import { initializeApp } from 'firebase/app'
import { getFirestore } from 'firebase/firestore'
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth'

const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
})
export const db = getFirestore(app)
const auth = getAuth(app)

// Resolves with a stable anonymous user id.
export const getUid = () =>
  new Promise((res, rej) => {
    const off = onAuthStateChanged(auth, (u) => {
      if (u) { off(); res(u.uid) }
      else signInAnonymously(auth).catch((e) => { off(); rej(e) })
    })
  })

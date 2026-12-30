// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { FirebaseApp } from 'firebase/app';
import type { Firestore } from 'firebase/firestore';
import type { Auth } from 'firebase/auth';
import { initializeApp, getApps } from 'firebase/app';
import { initializeFirestore, memoryLocalCache, terminate } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { getFunctions } from 'firebase/functions';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

/**
 * Firebase is only initialized when config is present.
 * When env vars are missing, the app operates in local-only mode.
 * The StorageProvider hides the cloud toggle in Settings when Firebase is unavailable.
 */
const isFirebaseConfigured = Boolean(firebaseConfig.apiKey);

const app: FirebaseApp | null = isFirebaseConfigured
  ? (getApps()[0] ?? initializeApp(firebaseConfig))
  : null;

// memoryLocalCache avoids stale security rule decisions that persist in IndexedDB
// and cause "Missing or insufficient permissions" errors after rules change.
// See ARCHITECTURE.md §21.5.
const makeInstance = (a: FirebaseApp): Firestore => initializeFirestore(a, { localCache: memoryLocalCache() });

let currentDb: Firestore | null = app ? makeInstance(app) : null;

/** A new instance at a sign-out, or null (logged) when none can be made: the sign-out goes on either way. */
function newInstance(a: FirebaseApp): Firestore | null {
  try {
    return makeInstance(a);
  } catch (e) {
    console.error('[spert-account] no new Firestore instance could be made; reload the page:', e instanceof Error ? e.message : 'unknown');
    return null;
  }
}

/**
 * The CURRENT Firestore instance (v0.62.0, ACCT26 R4), or null: when Firebase is not configured, and from a sign-out
 * that could not make a new one until the page is reloaded.
 *
 * ⚠️ Read it at the moment of use, every time, and never keep the result: `replaceFirestoreInstance`
 * swaps it at a sign-out and at a change of person, and the old one then refuses every call with
 * `failed-precondition` ("The client has already been terminated", R7 M2). A module-level `db`
 * constant, or a `const database = getDb()` held across an `await`, would keep using it.
 */
export function getDb(): Firestore | null {
  return currentDb;
}

/**
 * Replace the Firestore instance with a new one, then terminate the old (ACCT26 R4, R7 M2/M3).
 *
 * Why: without it, a signed-out person's write still queued in the instance is SENT when they sign
 * in again in the same page (R7 M3: measured on the emulator). A terminated instance never sends it.
 *
 * The swap is synchronous: `terminate()` unregisters the old instance from the app at once (it calls
 * `_removeServiceInstance` before its first await; `@firebase/firestore` 4.14), so the
 * `initializeFirestore` right after it builds a NEW instance rather than returning the old one, and
 * every `getDb()` from here on sees the new one.
 *
 * ⚠️ The old one's shutdown is NOT waited for: it finishes only once a transaction it has sent is
 * answered, which can take as long as the network does. A failure of it is logged.
 *
 * ⚠️ A write promise of the old instance NEVER settles once it is terminated (R7 M3). Nothing may
 * await one after this call: the sign-out's flush runs before it, bounded at 5 s.
 */
export function replaceFirestoreInstance(): void {
  const old = currentDb;
  if (!app || !old) return;
  terminate(old).catch((e: unknown) => {
    console.error('[spert-account] the old Firestore instance did not end cleanly:', e instanceof Error ? e.message : 'unknown');
  });
  currentDb = newInstance(app);
}

export const auth: Auth | null = app ? getAuth(app) : null;

/**
 * Firebase Functions instance (us-central1). May be null when Firebase is
 * not configured. Imported by `lib/callables.ts`, which wraps each callable
 * with a `requireFunctions()` guard (Lesson 61).
 */
export const functionsInstance = app ? getFunctions(app, 'us-central1') : null;

/** True when Firebase SDK is initialized and available. */
export const isFirebaseAvailable = isFirebaseConfigured && app !== null;

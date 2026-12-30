// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { getDb } from './firebase';
import {
  TOS_VERSION,
  TOS_ACCEPTED_VERSION_KEY,
  TOS_APP_ID,
} from './tosConstants';
import { TOS_PENDING_KEY, lsRemove, lsSet, readTosPending } from '../account/keys';
import { sessionGeneration } from '../account/sessionEnd';

const USERS_COLLECTION = 'users';

/** Check if ToS is accepted in localStorage. */
export function isTosAcceptedLocally() {
  return localStorage.getItem(TOS_ACCEPTED_VERSION_KEY) === TOS_VERSION;
}

/** Cache ToS acceptance in localStorage. */
export function cacheTosAcceptance() {
  localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, TOS_VERSION);
}

/** Clear cached ToS acceptance from localStorage. */
export function clearTosAcceptance() {
  localStorage.removeItem(TOS_ACCEPTED_VERSION_KEY);
}

/** What `users/{uid}` says about the current Terms, or 'unknown' when it could not be read. */
export type TosReadResult = 'current' | 'not-current' | 'unknown';

/**
 * Read `users/{uid}` and SURFACE a failure (v0.62.0, ACCT26 §4): 'current' when it holds this
 * TOS_VERSION, 'not-current' when it is missing or holds another version, 'unknown' when the read
 * itself failed (offline, a refused read) or there is no Firestore. The account check lets the person
 * through on 'unknown' with no notice and checks again at the next load (O8); only 'not-current'
 * signs them out.
 */
export async function readTosAcceptance(uid: string): Promise<TosReadResult> {
  const db = getDb();
  if (!db || !uid) return 'unknown';
  try {
    const snap = await getDoc(doc(db, USERS_COLLECTION, uid));
    if (!snap.exists()) return 'not-current';
    return snap.data().tosVersion === TOS_VERSION ? 'current' : 'not-current';
  } catch {
    return 'unknown';
  }
}

/**
 * Write ToS acceptance to Firestore, and THROW when it fails (v0.62.0: the account check shows
 * `spert/setup-failed` and keeps `tosPending` for a retry).
 * - If doc missing: write all fields including appId.
 * - If doc exists but tosVersion differs: write updated fields WITHOUT appId
 *   (preserves the first-acceptance app).
 * - If doc exists and tosVersion matches: skip write, just cache locally.
 * Idempotent. With no uid it writes nothing and resolves; with no Firestore it throws, so that an acceptance still
 * owed stays owed.
 * The acceptance is cached only while the session that started the write is current (review -06): one that resolves
 * after a sign-out removed the acceptance would otherwise store it again for the next person on this browser.
 */
export async function writeTosAcceptanceOrThrow(uid: string, authProvider: string): Promise<void> {
  const gen = sessionGeneration();
  const cacheIfCurrent = () => { if (sessionGeneration() === gen) cacheTosAcceptance(); };
  const db = getDb();
  if (!uid) return;
  if (!db) throw new Error('Cloud storage unavailable.');
  const ref = doc(db, USERS_COLLECTION, uid);
  const snap = await getDoc(ref);
  const exists = snap.exists();

  if (exists && snap.data().tosVersion === TOS_VERSION) {
    // Already current — just cache locally
    cacheIfCurrent();
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ToS document fields vary by acceptance state
  const data: Record<string, any> = {
    acceptedAt: serverTimestamp(),
    tosVersion: TOS_VERSION,
    privacyPolicyVersion: TOS_VERSION,
    authProvider: authProvider || 'unknown',
  };

  if (!exists) {
    // First acceptance — include appId
    data.appId = TOS_APP_ID;
  }
  // If exists but outdated: omit appId to preserve original

  await setDoc(ref, data, { merge: true });
  cacheIfCurrent();
}

/**
 * Write ToS acceptance to Firestore; a failure is logged and swallowed. Idempotent (see
 * `writeTosAcceptanceOrThrow`). Used where nothing depends on the outcome, such as the first
 * settle's one-time verify for boot's `tosPending = '*'`.
 */
export async function writeTosAcceptance(uid: string, authProvider: string): Promise<void> {
  try {
    await writeTosAcceptanceOrThrow(uid, authProvider);
  } catch (e) {
    console.error('Failed to write ToS acceptance:', e instanceof Error ? e.message : 'Unknown error');
  }
}

// ── tosPending (v0.62.0, ACCT26 K6; BUILD-SPEC §1, §4) ────────────────────────────────────────────────────────
//
// `spert_acct:tosPending` holds `{uid, version}` while that person's `users/{uid}` write for that Terms
// version has not landed, or `'*'` (written by the boot phase): verify once at the first signed-in settle.
// ⚠️ `'*'` is NEVER a pass, and a pending write from an older version never passes: only
// `{uid: this uid, version: TOS_VERSION}` lets the check through without reading.

/** Records that `uid`'s acceptance write for the current Terms version is pending. False if storage refused. */
export function setTosPending(uid: string): boolean {
  return lsSet(TOS_PENDING_KEY, JSON.stringify({ uid, version: TOS_VERSION }));
}

/** Removes `tosPending`, whatever it holds. */
export function clearTosPending(): void {
  lsRemove(TOS_PENDING_KEY);
}

/** True only for a pending write `{uid, version: TOS_VERSION}` of exactly this uid. */
export function isPendingCurrentFor(uid: string): boolean {
  const p = readTosPending();
  return p !== null && p !== '*' && p.uid === uid && p.version === TOS_VERSION;
}

/** True when the boot phase asked the first settle to verify once (`'*'`). Never a pass. */
export function isTosPendingVerifyOnce(): boolean {
  return readTosPending() === '*';
}

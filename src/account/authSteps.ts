// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { denormalizeLastFirst } from '../lib/auth-name';
import { sanitizeForFirestore } from '../lib/firestoreUtils';
import { PROFILES_COL } from '../lib/firestoreCollections';
import { flushPendingSaves as flushLocalSaves } from '../lib/storage';
import { endSessionInBackground, retryPendingSessionEnds } from '../lib/aiSessionTeardown';
import { listSessionRecords, removeSessionRecord } from '../lib/aiSessionRecords';
import { isPermissionDenied } from '../lib/firestoreErrors';
import {
  cacheTosAcceptance, clearTosPending, isPendingCurrentFor, isTosAcceptedLocally, isTosPendingVerifyOnce,
  readTosAcceptance, writeTosAcceptance, writeTosAcceptanceOrThrow,
} from '../lib/tosHelpers';
import { browserStoreIds } from './session';
import { sessionGeneration } from './sessionEnd';
import { goHomeAndWait, onProductPage } from './navigation';

/**
 * The account's sign-in steps outside React (ACCT26, BUILD-SPEC §4, §8): the Terms check, the acceptance record, the
 * profile writes and §6.2's "becoming signed in while this page shows this browser's items".
 */

/** How the Terms check passed, for the restore timing line. */
export type TermsPass = 'local' | 'read' | 'pending';

const providerOf = (u: User): string => u.providerData?.[0]?.providerId || 'unknown';

/**
 * The Terms check (§4, §9.1; K6, O8). Passes with no read on a current stored acceptance or a pending write of the
 * current version for this uid; otherwise reads `users/{uid}`: current → cached; unreadable → let through with no
 * notice (checked again next load); missing or outdated → 'not-current' (the caller signs out, §8.2). It never awaits
 * a write. Boot's `tosPending '*'` is consumed here at the first settle: with a current stored acceptance the record
 * is written once, unawaited; it is never a pass. An acceptance read after the session ended is not cached.
 */
export async function termsCheck(u: User, interactive: boolean): Promise<TermsPass | 'not-current'> {
  if (isTosPendingVerifyOnce()) {
    clearTosPending();
    if (isTosAcceptedLocally()) void writeTosAcceptance(u.uid, providerOf(u));
  }
  if (interactive || isTosAcceptedLocally()) return 'local';
  if (isPendingCurrentFor(u.uid)) return 'pending';
  const session = sessionGeneration();
  const read = await readTosAcceptance(u.uid);
  if (read === 'current' && sessionGeneration() === session) cacheTosAcceptance();
  if (read === 'not-current') return 'not-current';
  return 'read';
}

/**
 * The acceptance record after settling, unawaited (§4, §6.3). Success clears this uid's `tosPending`; a failure keeps
 * it (retried after the next settle) and calls `onFailed` (`spert/setup-failed`), unless the session has ended since:
 * the message belongs to the session that wrote it. The person stays signed in.
 */
export function writeAcceptanceRecord(u: User, onFailed: () => void): void {
  const session = sessionGeneration();
  writeTosAcceptanceOrThrow(u.uid, providerOf(u)).then(
    () => {
      if (isPendingCurrentFor(u.uid)) clearTosPending();
    },
    (e: unknown) => {
      // The rules let a person write their own record, so a refusal here is a code fault.
      if (isPermissionDenied(e)) console.error('[spert-account] the acceptance record was refused (permission-denied)');
      console.error('[spert-account] the acceptance record was not written:', e instanceof Error ? e.message : 'unknown');
      if (sessionGeneration() === session) onFailed();
    },
  );
}

/** The two profile documents, after settling, unawaited; a failure is logged only (§6.3). */
export function writeProfiles(u: User): void {
  const payload = sanitizeForFirestore({
    displayName: denormalizeLastFirst(u.displayName || ''),
    email: (u.email || '').toLowerCase(),
    photoURL: u.photoURL ?? null,
  });
  const write = async () => {
    for (const col of [PROFILES_COL, 'spertsuite_profiles']) {
      const db = getDb(); // at the moment of use: replaced at every sign-out
      if (!db) return;
      await setDoc(doc(db, col, u.uid), { ...payload, updatedAt: serverTimestamp() }, { merge: true });
    }
  };
  write().catch(e => console.error('Failed to upsert profile:', e instanceof Error ? e.message : 'Unknown error'));
}

/**
 * §6.2 step 2: every Connect AI session bound to a product of this browser's store ends (in the background), and so
 * does every session this browser let go of but could not end yet (v0.62.2; that list names no product).
 */
export function endBrowserAiSessions(): void {
  void retryPendingSessionEnds();
  const ids = browserStoreIds();
  for (const r of listSessionRecords()) {
    if (!ids.has(r.productId)) continue;
    removeSessionRecord(r.productId, r.sessionId);
    void endSessionInBackground(r.sessionId);
  }
}

/**
 * §6.2, an interactive sign-in or a late settle with no hint: (1) an open browser product's pending save goes to the
 * BROWSER store (I12); (2) a Connect AI session bound to a browser product ends; (3) from a product page, go to the
 * collection screen, where (4) the account's list shows once the driver is the account's.
 */
export async function becomeSignedInFromBrowser(): Promise<void> {
  flushLocalSaves();
  endBrowserAiSessions();
  if (onProductPage()) await goHomeAndWait();
}

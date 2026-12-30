// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { signOut as firebaseSignOut } from 'firebase/auth';
import { auth, replaceFirestoreInstance } from '../lib/firebase';
import { runDriverCleanup } from '../lib/driverCleanupRegistry';
import { endAiSessionForSignOut, endSessionInBackground } from '../lib/aiSessionTeardown';
import { listSessionRecords, removeSessionRecord } from '../lib/aiSessionRecords';
import { clearTosAcceptance, clearTosPending } from '../lib/tosHelpers';
import { PRODUCT_NS } from '../lib/storage';
import type { Product } from '../types';
import { readItem } from './browserItems';
import { HINT_KEY, UNSENT_PREFIX, lsKeys, lsRemove, lsSet } from './keys';
import { holdUnsent, listAllRecords, removeRecord, listUnsent } from './records';
import { holdable, pendingDebounced, reset as resetWriteRegistry, unholdable, type WriteEntry } from './writeRegistry';
import { endSession } from './sessionEnd';
import { forgetTouched } from './touched';

/**
 * The account session's browser-side steps (ACCT26, BUILD-SPEC §7, §8, §9.3), outside React so every sign-out kind
 * runs the same code in the same order. Nothing here deletes a product of this browser (I4).
 */

/** The session-state keys that name a product (`useSessionState`, sessionStorage). */
export const SESSION_STATE_PREFIXES = ['sizing-filter:', 'legend-open:', 'collapsed-releases:'] as const;

const LOCAL_PRODUCT_PREFIX = `rp:${PRODUCT_NS}:product_`;

/** The ids of this browser's own products (`rp:local`), by key, so an index that lost an entry still counts it. */
export function browserStoreIds(): Set<string> {
  return new Set(lsKeys(LOCAL_PRODUCT_PREFIX).map(k => k.slice(LOCAL_PRODUCT_PREFIX.length)));
}

/** True when `id` is a product of this browser's store, of a held store (`rp:{uid}`), or of a held unsent record. */
export function browserOrHoldHas(id: string): boolean {
  if (browserStoreIds().has(id)) return true;
  if (lsKeys('rp:').some(k => k.endsWith(`:product_${id}`) && !k.includes(':unreadable_product_'))) return true;
  const uids = new Set(lsKeys(UNSENT_PREFIX).map(k => k.slice(UNSENT_PREFIX.length).split(':')[0] ?? ''));
  return [...uids].some(uid => listUnsent(uid).some(u => u.rec.sourceId === id));
}

function sessionKeys(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k !== null) out.push(k);
    }
  } catch {
    // unavailable
  }
  return out;
}

/** Step 3a: session-state keys whose product is not in this browser's store (they described an account product). */
export function removeAccountSessionState(keep: ReadonlySet<string> = browserStoreIds()): void {
  for (const k of sessionKeys()) {
    const prefix = SESSION_STATE_PREFIXES.find(p => k.startsWith(p));
    if (!prefix || keep.has(k.slice(prefix.length))) continue;
    try { sessionStorage.removeItem(k); } catch { /* unavailable */ }
  }
}

/** Step 3b: Connect AI records for products not in this browser's store, each ended on the server in the background. */
export function removeAccountAiRecords(keep: ReadonlySet<string> = browserStoreIds()): void {
  for (const r of listSessionRecords()) {
    if (keep.has(r.productId)) continue;
    removeSessionRecord(r.productId, r.sessionId);
    void endSessionInBackground(r.sessionId);
  }
}

/** Step 3: every account cache. */
export function clearAccountCaches(): void {
  const keep = browserStoreIds();
  removeAccountSessionState(keep);
  removeAccountAiRecords(keep);
}

export function writeHint(): void {
  lsSet(HINT_KEY, '1');
}

/** Step 4: the hint and the stored acceptance; `tosPending` too only at a sign-out by choice (and §9.3). */
export function removeHintAndAcceptance(withTosPending: boolean): void {
  lsRemove(HINT_KEY);
  clearTosAcceptance();
  if (withTosPending) clearTosPending();
}

/** `kept` records whose browser copy is gone (L-20, P5), of every account. */
export function dropOrphanKeptRecords(): void {
  for (const r of listAllRecords()) {
    if (r.rec.state === 'kept' && !readItem(r.uid, r.src, r.id)) removeRecord(r.uid, r.src, r.id);
  }
}

/** §9.3: a load that settles signed out removes what a session that ended while the page was closed left behind. */
export function cleanUpSignedOutLoad(): void {
  removeHintAndAcceptance(true);
  clearAccountCaches();
  dropOrphanKeptRecords();
}

export interface HoldOutcome {
  /** How many products were held for the account. */
  held: number;
  /** Something unsettled could not be held (a delete, a settings or member write, a refused store). */
  lost: boolean;
}

/**
 * Holds `entries`' products (each one's latest payload) and the product save still waiting out its debounce, for
 * `uid` (K5, K8, I3): `spert_acct:unsent:{uid}:*`, stripped, `shared` read before the strip.
 */
export function holdForAccount(uid: string, entries: readonly WriteEntry[], now: number = Date.now()): HoldOutcome {
  const products = new Map<string, Product>();
  for (const e of holdable(entries)) if (e.payload && e.productId) products.set(e.productId, e.payload);
  const waiting = pendingDebounced();
  if (waiting) products.set(waiting.id, waiting);
  let held = 0;
  let lost = unholdable(entries).length > 0;
  for (const p of products.values()) {
    if (holdUnsent(uid, p, now) !== null) held++;
    else lost = true;
  }
  return { held, lost };
}

export interface SharedStepOptions {
  /** Step 5: call Firebase `signOut` (never at a change of person). */
  signOut: boolean;
  /** Step 4 (never at a change of person: the hint and acceptance are the next person's). */
  removeHint: boolean;
  /** Step 4 removes `tosPending` too: a sign-out by choice only. */
  byChoice: boolean;
}

/**
 * The shared steps (BUILD-SPEC §7; ACCOUNT-CONTRACT §8), in order. First the session ends (`sessionEnd.ts`): every
 * locked step waiting on the network gives up and releases the account's lock (review -02), a late acceptance write
 * caches nothing (-06), and the page forgets what it saw touched while signed out (§7.2, -01). Then: (1) listeners and
 * sync; (2) every Connect AI session, while Firestore still works; then, after any hold (the caller holds first), the
 * write registry is forgotten and the Firestore instance replaced (R4, R7 M3), so a write still queued for this
 * person is never sent if they sign in again in this page, and BEFORE steps 3-5 (-06), none of which needs the old
 * instance or waits for it to close; (3) account caches; (4) hint and acceptance; (5) `signOut`. The caller goes to '/' (step 6).
 */
export async function runSharedSteps(opts: SharedStepOptions): Promise<void> {
  endSession();
  forgetTouched();
  await runDriverCleanup();
  await endAiSessionForSignOut();
  resetWriteRegistry();
  replaceFirestoreInstance();
  clearAccountCaches();
  if (opts.removeHint) removeHintAndAcceptance(opts.byChoice);
  if (opts.signOut && auth) {
    try {
      await firebaseSignOut(auth);
    } catch (e) {
      console.error('[spert-account] sign-out failed:', e instanceof Error ? e.message : 'unknown');
    }
  }
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T3, I8 (ACCOUNT-CONTRACT §14): no account cache stays in the browser after a session ends, at every sign-out
 * kind and at a cold load that settles signed out (§9.3). After an account load, the account's caches are planted as
 * the app writes them (session-state keys `sizing-filter:` / `legend-open:` / `collapsed-releases:` and Connect AI
 * records, both keyed by an ACCOUNT product id); then the session ends; then the ENUMERATOR walks every key and value
 * of localStorage AND sessionStorage and reports each account id found outside I8's named exceptions:
 *  - upload records (`pending`; `kept`/`moved` only while their browser item is there: an orphaned `kept` is not an
 *    exception, L-20, P5), held unsent records, dismissals;
 *  - this browser's own items whose own id equals an account id (Step 1 §2.5: SM's same-id copies) and their index
 *    entries.
 * The hint and the stored acceptance must be gone too, and `tosPending` at a sign-out by choice.
 * Positive control: an account id planted in `zz:x` (localStorage) and in sessionStorage is named.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  HINT_KEY, TOS_KEY, TOS_PENDING_KEY, chipName, freshBrowser, loadPage, makeUser, pressSignOut, report,
  seedAcceptanceRecord, seedAccountProduct, seedAdopted, seedBrowserProduct, seedSession, sessionHeldBy, signInInteractive, tileNames,
} from './harness';

const U = makeUser('uid-U');
const V = makeUser('uid-V');
const ACCOUNT_IDS = ['acct-1', 'acct-2', 'acct-3'];

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const parse = (s: string): unknown => { try { return JSON.parse(s); } catch { return null; } };

/** A browser item still present, for an upload record's exception (`{src}:{id}` after the uid). */
function itemPresent(uid: string, src: string, id: string): boolean {
  if (src === 'local') return localStorage.getItem(`rp:local:product_${id}`) !== null;
  if (src === 'held') return localStorage.getItem(`rp:${uid}:product_${id}`) !== null;
  return localStorage.getItem(`spert_acct:unsent:${uid}:${id}`) !== null;
}

/** I8's named exceptions (not caches). */
function excepted(store: 'local' | 'session', key: string, value: string): boolean {
  if (store !== 'local') return false;
  if (key.startsWith('spert_acct:unsent:') || key.startsWith('spert_acct:dismissed:')) return true;
  if (key.startsWith('spert_acct:upload:')) {
    const [uid, src, ...rest] = key.slice('spert_acct:upload:'.length).split(':');
    const rec = parse(value);
    if (!isObj(rec)) return false;
    return rec.state === 'pending' || itemPresent(uid ?? '', src ?? '', rest.join(':'));
  }
  // A browser item whose OWN id equals an account id (a same-id copy) and its index entry.
  if (key.startsWith('rp:local:product_')) return ACCOUNT_IDS.includes(key.slice('rp:local:product_'.length));
  if (key === 'rp:local:products_index') {
    const idx = parse(value);
    return Array.isArray(idx) && idx.every(e => isObj(e) && localStorage.getItem(`rp:local:product_${String(e.id)}`) !== null);
  }
  return false;
}

/** Every `store:key` in which an account id appears (in the key or the value) outside the exceptions. */
function enumerate(ids: readonly string[] = ACCOUNT_IDS): string[] {
  const found: string[] = [];
  for (const [tag, store] of [['local', localStorage], ['session', sessionStorage]] as const) {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i) ?? '';
      const value = store.getItem(key) ?? '';
      if (!ids.some(id => key.includes(id) || value.includes(id))) continue;
      if (!excepted(tag, key, value)) found.push(`${tag}:${key}`);
    }
  }
  return found.sort();
}

/** The caches a signed-in session writes for account products (as useSessionState and Connect AI write them). */
function plantAccountCaches(): void {
  sessionStorage.setItem('sizing-filter:acct-1', JSON.stringify({ themeIds: [], releaseIds: [], hideLocked: false }));
  sessionStorage.setItem('legend-open:acct-1', 'false');
  sessionStorage.setItem('collapsed-releases:acct-2', '["r1"]');
  localStorage.setItem('spert_ai_session:acct-1', JSON.stringify({ sessionId: 's-acct-1', productName: 'A1', startedAt: 1 }));
  // The browser's own product's caches stay.
  sessionStorage.setItem('legend-open:b1', 'true');
}

async function signedInPage(uid = U): Promise<void> {
  seedAdopted();
  seedBrowserProduct('b1', 'B1 browser');
  seedAccountProduct(h, 'acct-1', 'A1', U.uid);
  seedAccountProduct(h, 'acct-2', 'A2', U.uid);
  seedAccountProduct(h, 'acct-3', 'A3', V.uid);
  await seedAcceptanceRecord(h, U.uid);
  await seedAcceptanceRecord(h, V.uid);
  await loadPage(h);
  await signInInteractive(h, uid);
  expect(tileNames().length).toBeGreaterThan(0); // an account load happened
  plantAccountCaches();
}

function expectSessionGone(): void {
  expect(localStorage.getItem(HINT_KEY)).toBeNull();
  expect(localStorage.getItem(TOS_KEY)).toBeNull();
  expect(sessionStorage.getItem('legend-open:b1')).toBe('true');
  expect(localStorage.getItem('rp:local:product_b1')).not.toBeNull();
}

describe('T3 (I8): the enumerator', () => {
  it('positive control: an account id planted outside every exception, in either store, is named', () => {
    localStorage.setItem('zz:x', 'note about acct-2');
    sessionStorage.setItem('zz:y', JSON.stringify({ last: 'acct-2' }));
    localStorage.setItem('spert_acct:upload:uid-U:local:p1', JSON.stringify({ accountId: 'acct-2', at: 1, fp: 'x', state: 'pending', name: 'P' }));
    expect(enumerate()).toEqual(['local:zz:x', 'session:zz:y']);
  });
});

describe('T3 (I8): no account cache after each kind of sign-out', () => {
  it('by choice: caches, hint, acceptance and tosPending gone', async () => {
    await signedInPage();
    // An acceptance write still pending for this person (it landed here, so plant the marker it leaves when it has not).
    localStorage.setItem(TOS_PENDING_KEY, JSON.stringify({ uid: U.uid, version: localStorage.getItem(TOS_KEY) }));
    expect(enumerate().length).toBeGreaterThan(0); // control: the planted caches are found before the sign-out
    await pressSignOut(h);
    expect(chipName()).toBe('Sign in');
    expect(enumerate()).toEqual([]);
    expectSessionGone();
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
  });

  it('started by the app (§8.2, a changed Terms record at a restore): caches, hint and acceptance gone', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'acct-1', 'A1', U.uid);
    await seedAcceptanceRecord(h, U.uid, '01-01-2020');
    await seedSession();
    localStorage.setItem(TOS_KEY, '01-01-2020'); // an older acceptance: the check reads the record
    plantAccountCaches();
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Sign in');
    expect(enumerate()).toEqual([]);
    expectSessionGone();
  });

  it('not started by this page (§8.3): caches, hint and acceptance gone', async () => {
    await signedInPage();
    await report(h, null);
    expect(chipName()).toBe('Sign in');
    expect(enumerate()).toEqual([]);
    expectSessionGone();
  });

  it("a change of person (§6.2): the first person's caches gone; the second's session stays", async () => {
    await signedInPage();
    await report(h, V);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(enumerate(['acct-1', 'acct-2'])).toEqual([]);
    expect(localStorage.getItem(HINT_KEY)).toBe('1');
  });

  it('a cold load that settles signed out (§9.3): caches, hint, acceptance, tosPending and orphaned kept records gone', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedBrowserProduct('b2', 'B2 kept copy');
    await seedSession();
    localStorage.setItem(TOS_PENDING_KEY, JSON.stringify({ uid: U.uid, version: localStorage.getItem(TOS_KEY) }));
    plantAccountCaches();
    // A kept copy that is still here (an exception) and one whose browser item is gone (not an exception, L-20).
    localStorage.setItem('spert_acct:upload:uid-U:local:b2', JSON.stringify({ accountId: 'acct-2', at: 1, fp: 'f', state: 'kept', name: 'B2' }));
    localStorage.setItem('spert_acct:upload:uid-U:local:gone', JSON.stringify({ accountId: 'acct-1', at: 1, fp: 'f', state: 'kept', name: 'Gone' }));
    await loadPage(h); // Firebase reports nobody
    expect(chipName()).toBe('Sign in');
    expect(enumerate()).toEqual([]);
    expectSessionGone();
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:b2')).not.toBeNull();
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:gone')).toBeNull();
  });
});

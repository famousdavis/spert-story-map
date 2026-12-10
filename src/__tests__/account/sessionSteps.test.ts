// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * The account's sign-out steps (v0.62.0, BUILD-SPEC §7, §9.3; account/session.ts), through the real
 * aiSessionTeardown, driver-cleanup registry, write registry and storage modules; only Firebase is stood in for.
 * Replaces signOutCleanup.test.ts and signOutEndsAiSession.test.ts: what they protected that survives (driver
 * cleanup before signOut, the Connect AI session ended before the credential goes, its failure parked, no product
 * removed, the Terms acceptance cleared, the workspace token kept) is held here, in the new order.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  signOut: vi.fn(),
  callable: vi.fn(),
  replace: vi.fn(),
  currentUser: { uid: 'u1' } as { uid: string } | null,
}));

vi.mock('firebase/auth', () => ({ signOut: h.signOut }));
vi.mock('../../lib/firebase', () => ({
  auth: { get currentUser() { return h.currentUser; } },
  getDb: (() => { const d = { __fake: 'db' }; return () => d; })(),
  replaceFirestoreInstance: h.replace,
  isFirebaseAvailable: true,
  functionsInstance: { __fake: 'functions' },
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
  deleteDoc: vi.fn(() => Promise.resolve()),
}));
vi.mock('firebase/functions', () => ({ httpsCallable: () => h.callable }));

import {
  browserOrHoldHas, cleanUpSignedOutLoad, clearAccountCaches, holdForAccount, runSharedSteps,
} from '../../account/session';
import { registerDriverCleanup, clearDriverCleanup } from '../../lib/driverCleanupRegistry';
import { trackWrite, outstanding, setPendingPeek, reset as resetRegistry } from '../../account/writeRegistry';
import { getRecord, holdUnsent, listUnsent, putRecord } from '../../account/records';
import { HINT_KEY, TOS_PENDING_KEY } from '../../account/keys';
import { createNewProduct, saveProductImmediate, setStorageNamespace } from '../../lib/storage';
import { AI_SESSION_ID_KEY, AI_SESSION_KEY_PREFIX, AI_TEARDOWN_PENDING_KEY } from '../../lib/aiConstants';
import { TOS_ACCEPTED_VERSION_KEY, TOS_VERSION } from '../../lib/tosConstants';
import type { Product } from '../../types';

const SID = '123e4567-e89b-42d3-a456-426614174000';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setStorageNamespace('local');
  resetRegistry();
  clearDriverCleanup();
  h.order = [];
  h.currentUser = { uid: 'u1' };
  h.signOut.mockReset().mockImplementation(async () => { h.order.push('signOut'); });
  h.callable.mockReset().mockImplementation(async () => { h.order.push('teardownAiSession'); return { data: {} }; });
  h.replace.mockReset().mockImplementation(async () => { h.order.push('replaceInstance'); });
  registerDriverCleanup(async () => { h.order.push('driverCleanup'); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const byChoice = { signOut: true, removeHint: true, byChoice: true };

describe('the shared steps, in order (BUILD-SPEC §7)', () => {
  it('listeners and sync, then Connect AI, then the write registry and a new Firestore instance, then signOut', async () => {
    localStorage.setItem(AI_SESSION_ID_KEY, SID);
    trackWrite({ kind: 'settings' }, new Promise(() => {}));
    let atReplace = -1;
    h.replace.mockImplementation(async () => { h.order.push('replaceInstance'); atReplace = outstanding().length; });
    await runSharedSteps(byChoice);
    expect(h.order).toEqual(['driverCleanup', 'teardownAiSession', 'replaceInstance', 'signOut']);
    expect(h.callable).toHaveBeenCalledWith({ sessionId: SID });
    // The registry is forgotten BEFORE the instance is replaced: a write of the old instance never settles (R7 M3).
    expect(atReplace).toBe(0);
  });

  it('the instance is replaced BEFORE steps 3-5: the acceptance and the hint are still stored when it is (review -06)', async () => {
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, TOS_VERSION);
    let atReplace: (string | null)[] = [];
    h.replace.mockImplementation(async () => {
      atReplace = [localStorage.getItem(TOS_ACCEPTED_VERSION_KEY), localStorage.getItem(HINT_KEY)];
    });
    await runSharedSteps(byChoice);
    expect(atReplace).toEqual([TOS_VERSION, '1']);
    // ...and steps 3-5 still ran after it.
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
  });

  it('a failed Connect AI teardown is parked for the banner, and the sign-out still completes', async () => {
    localStorage.setItem(AI_SESSION_ID_KEY, SID);
    h.callable.mockRejectedValue(new Error('offline'));
    await runSharedSteps(byChoice);
    expect(localStorage.getItem(AI_TEARDOWN_PENDING_KEY)).toBe(SID);
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });

  it('step 4: the hint and the acceptance always; tosPending only at a sign-out by choice', async () => {
    for (const choice of [true, false]) {
      localStorage.setItem(HINT_KEY, '1');
      localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, TOS_VERSION);
      localStorage.setItem(TOS_PENDING_KEY, JSON.stringify({ uid: 'u1', version: TOS_VERSION }));
      await runSharedSteps({ signOut: true, removeHint: true, byChoice: choice });
      expect(localStorage.getItem(HINT_KEY)).toBeNull();
      expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
      expect(localStorage.getItem(TOS_PENDING_KEY) === null, `byChoice=${choice}`).toBe(choice);
    }
  });

  it('a change of person: no signOut and the hint and acceptance stay (they are the next person\'s)', async () => {
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, TOS_VERSION);
    await runSharedSteps({ signOut: false, removeHint: false, byChoice: false });
    expect(h.signOut).not.toHaveBeenCalled();
    expect(h.order).toEqual(['driverCleanup', 'replaceInstance']);
    expect(localStorage.getItem(HINT_KEY)).toBe('1');
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(TOS_VERSION);
  });

  it('removes no product, no setting of this browser, and keeps the workspace token, the theme and the mode key (I4, R6)', async () => {
    const p = createNewProduct('Mine');
    saveProductImmediate(p);
    localStorage.setItem('rp:u1:product_held', JSON.stringify(createNewProduct('Held')));
    localStorage.setItem('rp:local:preferences', JSON.stringify({ exportName: 'Ana', exportId: 'A-1' }));
    localStorage.setItem('rp:u1:preferences', JSON.stringify({ exportName: 'Ana U', exportId: 'U-1' }));
    localStorage.setItem('rp_workspace_id', 'ws-1');
    localStorage.setItem('spert-theme', 'dark');
    localStorage.setItem('spert-storage-mode', 'cloud');
    const before = { ...localStorage };
    await runSharedSteps(byChoice);
    for (const k of [`rp:local:product_${p.id}`, 'rp:local:products_index', 'rp:u1:product_held', 'rp:local:preferences',
      'rp:u1:preferences', 'rp_workspace_id', 'spert-theme', 'spert-storage-mode']) {
      expect(localStorage.getItem(k), k).toBe(before[k]);
    }
  });

  it('a signOut that throws is logged and the steps after it still run', async () => {
    h.signOut.mockRejectedValue(new Error('network'));
    await runSharedSteps(byChoice);
    expect(h.replace).toHaveBeenCalledTimes(1);
  });
});

describe('step 3: account caches (§8 step 3, I8)', () => {
  it('session-state keys and Connect AI records for products not in this browser go; this browser\'s stay', async () => {
    const mine = createNewProduct('Mine');
    saveProductImmediate(mine);
    sessionStorage.setItem(`sizing-filter:${mine.id}`, '{}');
    sessionStorage.setItem('legend-open:acct-1', 'true');
    sessionStorage.setItem('collapsed-releases:acct-1', '[]');
    sessionStorage.setItem('unrelated', 'x');
    localStorage.setItem(`${AI_SESSION_KEY_PREFIX}${mine.id}`, JSON.stringify({ sessionId: 's-mine', productName: 'Mine', startedAt: 1 }));
    localStorage.setItem(`${AI_SESSION_KEY_PREFIX}acct-1`, JSON.stringify({ sessionId: 's-acct', productName: 'A', startedAt: 1 }));
    clearAccountCaches();
    expect(sessionStorage.getItem(`sizing-filter:${mine.id}`)).toBe('{}');
    expect(sessionStorage.getItem('legend-open:acct-1')).toBeNull();
    expect(sessionStorage.getItem('collapsed-releases:acct-1')).toBeNull();
    expect(sessionStorage.getItem('unrelated')).toBe('x');
    expect(localStorage.getItem(`${AI_SESSION_KEY_PREFIX}${mine.id}`)).not.toBeNull();
    expect(localStorage.getItem(`${AI_SESSION_KEY_PREFIX}acct-1`)).toBeNull();
    await Promise.resolve();
    expect(h.callable).toHaveBeenCalledWith({ sessionId: 's-acct' }); // ended in the background
  });
});

describe('§9.3, a load that settles signed out', () => {
  it('removes the hint, the acceptance, tosPending and kept records whose item is gone; keeps a kept copy that is there', () => {
    const kept = createNewProduct('Kept copy');
    saveProductImmediate(kept);
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, TOS_VERSION);
    localStorage.setItem(TOS_PENDING_KEY, '*');
    putRecord('u1', 'local', kept.id, { accountId: 'a1', at: 1, fp: 'x', state: 'kept', name: 'Kept copy' });
    putRecord('u2', 'local', 'gone', { accountId: 'a2', at: 1, fp: 'x', state: 'kept', name: 'Gone' });
    putRecord('u2', 'local', 'pending-gone', { accountId: 'a3', at: 1, fp: 'x', state: 'pending', name: 'P' });
    cleanUpSignedOutLoad();
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
    expect(getRecord('u1', 'local', kept.id)?.state).toBe('kept');
    expect(getRecord('u2', 'local', 'gone')).toBeNull();
    expect(getRecord('u2', 'local', 'pending-gone')?.state).toBe('pending'); // a pending record is never dropped here
  });
});

describe('holding for the account (K8)', () => {
  const product = (name: string, owner: string): Product => ({ ...createNewProduct(name), _owner: owner } as Product);

  it('holds each product\'s latest unsettled payload and the debounced save; a delete is "lost"', () => {
    const a1 = product('A, first', 'u1');
    const a2 = { ...a1, name: 'A, latest' };
    const b = product('B', 'someone-else');
    trackWrite({ kind: 'product', productId: a1.id, payload: a1 }, new Promise(() => {}));
    trackWrite({ kind: 'product', productId: a1.id, payload: a2 }, new Promise(() => {}));
    trackWrite({ kind: 'delete', productId: 'x' }, new Promise(() => {}));
    setPendingPeek(() => b);
    const out = holdForAccount('u1', outstanding());
    expect(out).toEqual({ held: 2, lost: true });
    const held = listUnsent('u1').map(u => [u.rec.name, u.rec.shared]).sort();
    expect(held).toEqual([['A, latest', false], ['B', true]]);
    expect(listUnsent('u2')).toEqual([]);
  });

  it('nothing unsettled: nothing held, nothing lost', () => {
    expect(holdForAccount('u1', [])).toEqual({ held: 0, lost: false });
  });
});

describe('browserOrHoldHas (§6.2: a refused id this browser or a hold contains)', () => {
  it('true for an rp:local product, a held rp:{uid} product and a held unsent record\'s source; false otherwise', () => {
    const p = createNewProduct('Mine');
    saveProductImmediate(p);
    localStorage.setItem('rp:u9:product_held-1', '{}');
    holdUnsent('u9', { ...createNewProduct('Shared'), id: 'acct-src' } as Product);
    expect(browserOrHoldHas(p.id)).toBe(true);
    expect(browserOrHoldHas('held-1')).toBe(true);
    expect(browserOrHoldHas('acct-src')).toBe(true);
    expect(browserOrHoldHas('someone-elses')).toBe(false);
  });
});

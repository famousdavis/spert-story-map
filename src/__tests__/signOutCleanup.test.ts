// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock firebase/auth so we can spy on signOut.
// vi.hoisted is required because vi.mock is hoisted above top-level statements.
const { firebaseSignOutMock } = vi.hoisted(() => ({
  firebaseSignOutMock: vi.fn(() => Promise.resolve()),
}));
vi.mock('firebase/auth', () => ({
  signOut: firebaseSignOutMock,
}));

// Mock firebase module — auth must be non-null for firebaseSignOut to fire.
vi.mock('../lib/firebase', () => ({
  auth: { currentUser: { uid: 'test-user' } },
  getDb: (() => { const d = null; return () => d; })(),
  isFirebaseAvailable: true,
  functionsInstance: null,
}));

// Mock callables.ts (Lesson 61: centralized requireFunctions wrappers)
vi.mock('../lib/callables', () => ({
  callSendInvitationEmail: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
  callClaimPendingInvitations: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
  callRevokeInvite: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
  callResendInvite: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
}));

import { signOutCleanup } from '../lib/signOutCleanup';
import {
  cancelPendingSaves,
  createNewProduct,
  saveProduct,
  setStorageNamespace,
} from '../lib/storage';
import {
  registerDriverCleanup,
  clearDriverCleanup,
} from '../lib/driverCleanupRegistry';
import { TOS_ACCEPTED_VERSION_KEY, TOS_VERSION } from '../lib/tosConstants';

// Mock localStorage for node environment.
const store: Record<string, string> = {};
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store[key] ?? null,
  setItem: (key: string, value: string) => { store[key] = String(value); },
  removeItem: (key: string) => { delete store[key]; },
  clear: () => { for (const key of Object.keys(store)) delete store[key]; },
  get length() { return Object.keys(store).length; },
  key: (i: number) => Object.keys(store)[i] ?? null,
});

beforeEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  firebaseSignOutMock.mockClear();
  clearDriverCleanup();
  // Default: anonymous namespace. Cloud-user tests will override.
  setStorageNamespace('local');
});

/**
 * Register a fake driver teardown so signOutCleanup → runDriverCleanup
 * exercises the cancel/tearDown ordering. Returns the spy handles plus
 * the unsubscribe lambda (cleanup runs once on signOut, then auto-clears).
 */
function registerFakeDriver() {
  const cancelPendingSaves = vi.fn();
  const tearDownListeners = vi.fn();
  registerDriverCleanup(async () => {
    cancelPendingSaves();
    tearDownListeners();
  });
  return { cancelPendingSaves, tearDownListeners };
}

describe('signOutCleanup', () => {
  it('runs registered driver cleanup before firebaseSignOut', async () => {
    const callOrder: string[] = [];
    registerDriverCleanup(async () => {
      callOrder.push('driverCleanup');
    });
    firebaseSignOutMock.mockImplementation(() => {
      callOrder.push('firebaseSignOut');
      return Promise.resolve();
    });

    await signOutCleanup();

    expect(callOrder).toEqual(['driverCleanup', 'firebaseSignOut']);
  });

  it('driver cleanup cancels pending saves AND detaches listeners (audit L3)', async () => {
    const { cancelPendingSaves, tearDownListeners } = registerFakeDriver();

    await signOutCleanup();

    expect(cancelPendingSaves).toHaveBeenCalledTimes(1);
    expect(tearDownListeners).toHaveBeenCalledTimes(1);
  });

  it('at a uid (the Sign out button) removes no product key in any namespace (v0.56.1, R71 R-2)', async () => {
    setStorageNamespace('test-user-uid');
    localStorage.setItem('rp:test-user-uid:products_index', JSON.stringify([{ id: 'aaa', name: 'A' }]));
    localStorage.setItem('rp:test-user-uid:product_aaa', '{}');
    localStorage.setItem('rp:local:products_index', JSON.stringify([{ id: 'zzz', name: 'Z' }]));
    localStorage.setItem('rp:local:product_zzz', '{}');
    localStorage.setItem('rp_workspace_id', 'ws-123');
    localStorage.setItem('spert-theme', 'dark');

    await signOutCleanup();

    expect(localStorage.getItem('rp:test-user-uid:product_aaa')).toBe('{}');
    expect(localStorage.getItem('rp:test-user-uid:products_index')).toBe(JSON.stringify([{ id: 'aaa', name: 'A' }]));
    expect(localStorage.getItem('rp:local:product_zzz')).toBe('{}');
    expect(localStorage.getItem('rp:local:products_index')).toBe(JSON.stringify([{ id: 'zzz', name: 'Z' }]));
    expect(localStorage.getItem('rp_workspace_id')).toBe('ws-123');
    expect(localStorage.getItem('spert-theme')).toBe('dark');
  });

  it('at a uid removes only the export name and identifier from that person\'s settings, and keeps the rest (R91)', async () => {
    setStorageNamespace('test-user-uid');
    localStorage.setItem('rp:test-user-uid:preferences', '{"exportName":"Alice","exportId":"UF001","projectOrder":["a"],"suppressLocalStorageWarning":true}');
    localStorage.setItem('rp:local:preferences', '{"exportName":"Signed out","exportId":"L-1"}');

    await signOutCleanup();

    expect(JSON.parse(localStorage.getItem('rp:test-user-uid:preferences') ?? 'null')).toEqual({ projectOrder: ['a'], suppressLocalStorageWarning: true });
    expect(localStorage.getItem('rp:local:preferences')).toBe('{"exportName":"Signed out","exportId":"L-1"}');
  });

  it('preserves the academic integrity token and UI preferences', async () => {
    setStorageNamespace('test-user-uid');
    localStorage.setItem('rp_workspace_id', 'ws-persistent');
    localStorage.setItem('spert-theme', 'dark');
    localStorage.setItem('spert_firstRun_seen', 'true');
    localStorage.setItem('spert_map_hint_dismissed', '1');

    await signOutCleanup();

    expect(localStorage.getItem('rp_workspace_id')).toBe('ws-persistent');
    expect(localStorage.getItem('spert-theme')).toBe('dark');
    expect(localStorage.getItem('spert_firstRun_seen')).toBe('true');
    expect(localStorage.getItem('spert_map_hint_dismissed')).toBe('1');
  });

  it('at a uid writes a pending save before the driver cleanup can cancel it (v0.56.1: products live in rp:local)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setStorageNamespace('test-user-uid');
    const product = { ...createNewProduct('Pending'), name: 'Pending (edited)' };
    saveProduct(product);
    registerDriverCleanup(async () => { cancelPendingSaves(); });

    await signOutCleanup();

    expect(JSON.parse(localStorage.getItem(`rp:local:product_${product.id}`) ?? '{}').name).toBe('Pending (edited)');
    vi.useRealTimers();
  });

  it("at 'local' (a Terms sign-out) removes no product, index or preferences (v0.55.16)", async () => {
    localStorage.setItem('rp:local:products_index', JSON.stringify([{ id: 'aaa', name: 'A' }]));
    localStorage.setItem('rp:local:product_aaa', '{"id":"aaa"}');
    localStorage.setItem('rp:local:preferences', '{"exportName":"Alice","exportId":"UF001"}');
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, 'old');

    await signOutCleanup();

    expect(localStorage.getItem('rp:local:products_index')).toBe(JSON.stringify([{ id: 'aaa', name: 'A' }]));
    expect(localStorage.getItem('rp:local:product_aaa')).toBe('{"id":"aaa"}');
    expect(localStorage.getItem('rp:local:preferences')).toBe('{"exportName":"Alice","exportId":"UF001"}');
    // Still cleared on every sign-out (B-10), and the session still ends.
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
    expect(firebaseSignOutMock).toHaveBeenCalledTimes(1);
  });

  it("at 'local' writes a pending save before the driver cleanup can cancel it (v0.55.16)", async () => {
    // Hold the 200 ms save timer, so only the cleanup can write the edit.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const product = { ...createNewProduct('Pending'), name: 'Pending (edited)' };
    saveProduct(product);
    const storedBefore = localStorage.getItem(`rp:local:product_${product.id}`);
    let storedWhenCancelled: string | null = null;
    registerDriverCleanup(async () => {
      storedWhenCancelled = localStorage.getItem(`rp:local:product_${product.id}`);
      cancelPendingSaves();
    });

    await signOutCleanup();

    expect(storedBefore).toBeNull();
    expect(storedWhenCancelled).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(`rp:local:product_${product.id}`) ?? '{}').name).toBe('Pending (edited)');
    vi.useRealTimers();
  });

  it('clears the Terms-acceptance flag so the next user is re-prompted (B-10)', async () => {
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, TOS_VERSION);
    // Control: the signed-in user's acceptance is present before sign-out.
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(TOS_VERSION);

    await signOutCleanup();

    // Cleared, so the sign-in gate (useSignInWithTosGate) re-prompts the next
    // person for the Terms instead of writing an acceptance record for them.
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
  });

  it('calls switchMode when provided and does not touch spert-storage-mode directly', async () => {
    localStorage.setItem('spert-storage-mode', 'cloud');
    const switchMode = vi.fn();

    await signOutCleanup(switchMode);

    expect(switchMode).toHaveBeenCalledWith('local');
    // localStorage still has 'cloud' because the helper delegated to switchMode
    // rather than writing directly.
    expect(localStorage.getItem('spert-storage-mode')).toBe('cloud');
  });

  it('writes spert-storage-mode=local directly when switchMode is omitted', async () => {
    localStorage.setItem('spert-storage-mode', 'cloud');

    await signOutCleanup();

    expect(localStorage.getItem('spert-storage-mode')).toBe('local');
  });

  it('invokes firebaseSignOut exactly once', async () => {
    await signOutCleanup();
    expect(firebaseSignOutMock).toHaveBeenCalledTimes(1);
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * v0.55.14 R-8 (review -06): a driver swap still CANCELS pending settings writes (sign-out must not
 * write after revocation), while leaving the page flushes them. Driven through the real
 * StorageProvider: v0.62.0 has no stored mode, so the swap is the account state's (signed in →
 * signed out): a setting typed on the account's driver is not written after the session ends.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({
  fs: null as unknown as ReturnType<typeof import('./fixtures/mergeFieldsFirestore').createMergeFieldsFirestore>,
}));
vi.mock('../lib/firebase', () => ({ getDb: (() => { const d = {}; return () => d; })(), auth: null, functionsInstance: null, isFirebaseAvailable: true }));
const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock('../lib/AuthProvider', () => ({
  useAuth: () => ({ user: auth.signedIn ? { uid: 'u' } : null, status: auth.signedIn ? 'signedIn' : 'signedOut', firebaseAvailable: true }),
}));
vi.mock('firebase/firestore', async () => {
  const { createMergeFieldsFirestore } = await import('./fixtures/mergeFieldsFirestore');
  h.fs ??= createMergeFieldsFirestore();
  const f = h.fs;
  return {
    doc: f.doc, getDoc: f.getDoc, setDoc: f.setDoc, deleteField: f.deleteField, FieldPath: f.FieldPath,
    getDocs: f.getDocs, collection: f.collection, query: f.query, where: f.where, onSnapshot: () => () => {},
  };
});

import { StorageProvider, useStorage } from '../lib/StorageProvider';

function Controls() {
  const { driver, mode } = useStorage();
  return (
    <>
      <span data-testid="mode">{mode}</span>
      <button onClick={() => driver?.writePreferences([{ path: ['exportName'], value: 'typed' }])}>write</button>
    </>
  );
}
const wait = (ms: number) => act(() => new Promise(r => setTimeout(r, ms)));

afterEach(() => { cleanup(); localStorage.clear(); h.fs?.reset(); auth.signedIn = true; });

describe('a driver swap cancels pending settings writes', () => {
  it.each([true, false])('a setting typed on the account just before a sign-out is not written after it (swap=%s; without the swap it lands)', async swap => {
    const view = render(<StorageProvider><Controls /></StorageProvider>);
    await wait(0);
    expect(view.getByTestId('mode').textContent).toBe('cloud');
    await act(async () => { view.getByText('write').click(); });
    expect(h.fs.writes).toHaveLength(0); // still inside the debounce
    if (swap) {
      auth.signedIn = false;
      view.rerender(<StorageProvider><Controls /></StorageProvider>);
      await wait(0);
      expect(view.getByTestId('mode').textContent).toBe('local');
    }
    await wait(300);
    expect(h.fs.writes).toHaveLength(swap ? 0 : 1);
    // Nothing of the account's reaches this browser's own settings either way (I12, §3.1).
    expect(localStorage.getItem('rp:local:preferences')).toBeNull();
  });
});

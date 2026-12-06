// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, R4, R7 M2/M3): `replaceFirestoreInstance()` swaps to a new Firestore instance and terminates the
 * old one, and no module keeps using the old one. A terminated instance refuses every call (`failed-precondition`),
 * as the SDK's does, so a module still holding it fails here. Each path runs through its REAL module, with a driver
 * created BEFORE the replace: the list, a product save, a settings write, a member read (the driver's role change),
 * the Terms read and write, and Connect AI's browser write (the session snapshot delete at sign-out).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

interface Instance { id: number; terminated: boolean }
const h = vi.hoisted(() => {
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); // so firebase.ts builds an app (blank in every other test)
  return {
    fs: null as unknown as import('../fakes/rulesFirestore').RulesFirestore,
    instances: [] as Instance[],
    used: [] as Instance[],
    callables: [] as string[],
  };
});

vi.mock('firebase/app', () => ({ initializeApp: () => ({ name: 'app' }), getApps: () => [] }));
vi.mock('firebase/auth', () => ({ getAuth: () => ({ fake: 'auth' }) }));
vi.mock('firebase/functions', () => ({
  getFunctions: () => ({ fake: 'functions' }),
  httpsCallable: (_f: unknown, name: string) => async () => { h.callables.push(name); return { data: {} }; },
}));
vi.mock('firebase/firestore', async () => {
  const { createRulesFirestore } = await import('../fakes/rulesFirestore');
  h.fs ??= createRulesFirestore();
  const m = h.fs.module;
  /** Every call that takes an instance records it, and a terminated one refuses, as the SDK's does (R7 M2). */
  const record = (db: unknown) => {
    const i = db as Instance;
    h.used.push(i);
    if (i.terminated) throw Object.assign(new Error('The client has already been terminated.'), { code: 'failed-precondition' });
  };
  return {
    ...m,
    initializeFirestore: () => { const i = { id: h.instances.length + 1, terminated: false }; h.instances.push(i); return i; },
    // The SDK unregisters the instance synchronously, then shuts it down.
    terminate: async (db: Instance) => { db.terminated = true; },
    doc: (db: unknown, ...segs: string[]) => { record(db); return m.doc(db, ...segs); },
    collection: (db: unknown, ...segs: string[]) => { record(db); return m.collection(db, ...segs); },
    runTransaction: <T>(db: unknown, fn: (tx: unknown) => Promise<T>) => { record(db); return m.runTransaction(db, fn); },
  };
});

import { getDb, replaceFirestoreInstance } from '../../lib/firebase';
import { createFirestoreDriver } from '../../lib/firestoreDriver';
import { readTosAcceptance, writeTosAcceptanceOrThrow } from '../../lib/tosHelpers';
import { endAiSessionForSignOut } from '../../lib/aiSessionTeardown';
import { writeSessionRecord } from '../../lib/aiSessionRecords';
import { flush, reset } from '../../account/writeRegistry';
import type { Product } from '../../types';

const A = 'uA';
const B = 'uB';
/** A product as a document stores it: no `id` field (the id is the path). */
const stored = (id: string) => { const { id: _id, ...rest } = product(id); return rest; };
const product = (id: string): Product => ({
  id, name: 'Mine', description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 2, sizeMapping: [], releases: [], sprints: [], themes: [], _originRef: 'o', _changeLog: [],
});

beforeEach(() => {
  reset();
  localStorage.clear();
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe('replaceFirestoreInstance', () => {
  it('swaps to a new instance before the old one is terminated, and the old one then refuses', async () => {
    const old = getDb() as unknown as Instance;
    expect(old).toEqual({ id: 1, terminated: false });
    const replacing = replaceFirestoreInstance();
    // Synchronous swap: the new instance is current before anything is awaited.
    expect(getDb()).not.toBe(old);
    expect((getDb() as unknown as Instance).id).toBe(2);
    await replacing;
    expect(old.terminated).toBe(true);
    expect(h.instances.map(i => i.terminated)).toEqual([true, false]);
  });

  it('after a replace, every path uses the NEW instance, even through a driver made before it', async () => {
    h.fs.reset();
    h.fs.setAuth(A);
    h.fs.seed('spertstorymap_projects/shared', {
      ...stored('shared'), owner: A, members: { [A]: 'owner', [B]: 'editor' },
    });
    const driver = createFirestoreDriver(A); // made BEFORE the replace, as the page's driver is
    await driver.createProduct(product('p1'), { throwOnError: true });
    writeSessionRecord('p1', { sessionId: 's1', productName: 'Mine', startedAt: 1 });

    const before = getDb() as unknown as Instance;
    await replaceFirestoreInstance();
    const current = getDb() as unknown as Instance;
    expect(before.terminated).toBe(true);
    h.used.length = 0;

    expect((await driver.loadProductIndex()).map(p => p.id).sort()).toEqual(['p1', 'shared']);
    await driver.saveProductImmediate({ ...product('p1'), name: 'Saved after the replace' });
    await driver.writePreferences([{ path: ['exportName'], value: 'N' }]);
    const settled = await flush(1_000);
    expect(await driver.changeCollaboratorRole('shared', B, 'viewer')).toEqual({ [A]: 'owner', [B]: 'viewer' });
    expect(await readTosAcceptance(A)).toBe('not-current');
    await writeTosAcceptanceOrThrow(A, 'google.com');
    expect(await readTosAcceptance(A)).toBe('current');
    expect(await endAiSessionForSignOut()).toEqual({ attempted: true, serverOk: true });

    // Each path reached the store, and only through the new instance.
    expect(h.fs.docs.get('spertstorymap_projects/p1')?.name).toBe('Saved after the replace');
    expect(settled.failed).toEqual([]);
    expect(h.fs.docs.get(`spertstorymap_settings/${A}`)?.exportName).toBe('N');
    expect(h.fs.writesTo('anonymous_sessions/s1/snapshot/current').map(w => [w.kind, w.outcome])).toEqual([['delete', 'ok']]);
    expect(h.callables).toEqual(['teardownAiSession']);
    expect(h.used.length).toBeGreaterThan(8);
    expect(new Set(h.used)).toEqual(new Set([current]));
  });

  it('control: a module holding the old instance fails here (the fake refuses it as the SDK does)', async () => {
    const held = getDb();
    await replaceFirestoreInstance();
    const { doc } = await import('firebase/firestore');
    expect(() => doc(held as never, 'spertstorymap_projects', 'x')).toThrow('already been terminated');
  });
});

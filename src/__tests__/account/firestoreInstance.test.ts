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
 *
 * Then, through the real app (the account harness): after a sign-out and a sign-in in the SAME page, the list, a
 * save, a settings write and Connect AI's browser writes (a session's create, its permission change, its snapshot
 * delete, its teardown) all reach the store on the current instance; and at a change of person (A → B, no null) the
 * instance is replaced BEFORE B's first read or write: nothing of B's runs on the instance A used.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import type { AccountHoisted, Instance } from '../fakes/accountFirebase';

// The account tests' SDK stand-ins (fakes/accountFirebase.ts): every `initializeFirestore` makes a new instance,
// `terminate` marks it, and a terminated one refuses `doc`/`collection`/`runTransaction` as the SDK does (R7 M2).
const h = vi.hoisted(() => {
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); // so firebase.ts builds an app (blank in every other test)
  return {} as AccountHoisted;
});
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

/** The instances every Firestore call since the last reset used. */
const used = () => h.uses.map(u => u.instance);

import { getDb, replaceFirestoreInstance } from '../../lib/firebase';
import { createFirestoreDriver } from '../../lib/firestoreDriver';
import { readTosAcceptance, writeTosAcceptanceOrThrow } from '../../lib/tosHelpers';
import { endAiSessionForSignOut } from '../../lib/aiSessionTeardown';
import { writeSessionRecord } from '../../lib/aiSessionRecords';
import { flush, reset } from '../../account/writeRegistry';
// Loaded with the file, BEFORE any replace: a module that kept the instance it saw at load would use a terminated one.
import { useAiConnectivity } from '../../hooks/useAiConnectivity';
import type { Product } from '../../types';
import {
  freshBrowser, loadPage, makeUser, pressSignOut, renameOpenProduct, report, seedAcceptanceRecord, seedAccountProduct,
  seedAdopted, signInInteractive, tileNames,
} from './harness';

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
    expect(old.terminated).toBe(false);
    const firstId = old.id;
    const replacing = replaceFirestoreInstance();
    // Synchronous swap: the new instance is current before anything is awaited.
    expect(getDb()).not.toBe(old);
    expect((getDb() as unknown as Instance).id).toBe(firstId + 1);
    await replacing;
    expect(old.terminated).toBe(true);
    expect(h.instances.filter(i => i.id >= firstId).map(i => i.terminated)).toEqual([true, false]);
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
    h.uses.length = 0;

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
    expect(h.callables.filter(c => c === 'teardownAiSession')).toEqual(['teardownAiSession']);
    expect(used().length).toBeGreaterThan(8);
    expect(new Set(used())).toEqual(new Set([current]));
  });

  it('control: a module holding the old instance fails here (the fake refuses it as the SDK does)', async () => {
    const held = getDb();
    await replaceFirestoreInstance();
    const { doc } = await import('firebase/firestore');
    expect(() => doc(held as never, 'spertstorymap_projects', 'x')).toThrow('already been terminated');
  });
});

describe("Connect AI's browser writes after a replace (R4)", () => {
  it('a session created, its permission changed, its snapshot deleted and its teardown, all on the new instance', async () => {
    h.fs.reset();
    h.fs.setAuth(A);
    await replaceFirestoreInstance(); // a sign-out happened earlier in this page
    const current = getDb() as unknown as Instance;
    h.uses.length = 0;
    h.callables.length = 0;
    const p = product('p-ai');
    const { result, unmount } = renderHook(() => useAiConnectivity(p, () => {}));
    let ok = false;
    await act(async () => { ok = await result.current.startSession(true); });
    expect(ok).toBe(true);
    const sid = result.current.sessionState.sessionId ?? '';
    expect(h.fs.writesTo(`anonymous_sessions/${sid}`).map(w => [w.kind, w.outcome])[0]).toEqual(['create', 'ok']);
    await act(async () => { expect(await result.current.changePermissions(false)).toBe(true); });
    await act(async () => { await result.current.stopSession(); });
    expect(h.fs.writesTo(`anonymous_sessions/${sid}`).every(w => w.outcome === 'ok')).toBe(true);
    expect(h.fs.writesTo(`anonymous_sessions/${sid}/snapshot/current`).map(w => [w.kind, w.outcome])).toContainEqual(['delete', 'ok']);
    expect(h.callables).toContain('teardownAiSession');
    expect(used().length).toBeGreaterThan(2);
    expect(new Set(used())).toEqual(new Set([current]));
    unmount();
  });
});

describe('through the app: the instance across a session boundary (R4)', () => {
  const UA = makeUser('uid-A');
  const UB = makeUser('uid-B');
  beforeEach(() => freshBrowser(h));
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('after a sign-out and a sign-in in the same page: the list, a save and a settings write work, on the current instance', async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-a', 'Ana product', UA.uid);
    await seedAcceptanceRecord(h, UA.uid);
    await loadPage(h);
    await signInInteractive(h, UA);
    const before = getDb();
    await pressSignOut(h);
    await signInInteractive(h, UA);
    expect(tileNames()).toEqual(['Ana product']);
    await report(h, UA);
    const { getDb: pageDb } = await import('../../lib/firebase');
    const now = pageDb() as unknown as Instance;
    expect(now).not.toBe(before);
    expect(h.instances.filter(i => i !== now).every(i => i.terminated)).toBe(true);
    h.uses.length = 0;
    h.fs.writeLog.length = 0;
    await loadPage(h, '/product/acct-a/settings');
    await report(h, UA);
    await renameOpenProduct(h, 'Ana product, renamed');
    await act(async () => { await new Promise(r => setTimeout(r, 250)); });
    expect(h.fs.writesTo('spertstorymap_projects/acct-a').map(w => w.outcome)).toContain('ok');
    expect(h.fs.docs.get('spertstorymap_projects/acct-a')?.name).toBe('Ana product, renamed');
    expect(h.uses.every(u => !u.instance.terminated)).toBe(true);
  });

  it('a change of person: the instance is replaced BEFORE B’s first read or write', async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-a', 'Ana product', UA.uid);
    seedAccountProduct(h, 'acct-b', 'Ben product', UB.uid);
    await seedAcceptanceRecord(h, UA.uid);
    await seedAcceptanceRecord(h, UB.uid);
    await loadPage(h);
    await signInInteractive(h, UA);
    const usedByA = h.uses[h.uses.length - 1]?.instance as Instance;
    expect(usedByA.terminated).toBe(false);
    // B's stored acceptance is older, so B's settle must READ users/uid-B: a read that is B's alone.
    localStorage.setItem('spert_tos_accepted_version', '01-01-2020');
    const from = h.uses.length;
    await report(h, UB);
    expect(tileNames()).toEqual(['Ben product']);
    const bUses = h.uses.slice(from).filter(u => u.path.includes(UB.uid) || u.call === 'collection');
    expect(bUses.length).toBeGreaterThan(0);
    expect(bUses.some(u => u.path === `users/${UB.uid}`)).toBe(true);
    expect(bUses.filter(u => u.instance === usedByA)).toEqual([]);
    expect(usedByA.terminated).toBe(true);
  });
});

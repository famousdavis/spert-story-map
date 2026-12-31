// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * An interrupted move, taken up again at a sign-in, waits while another tab holds the account's lock. When the account
 * session ends during that wait, the move is not tried and its record stays; the person's next sign-in completes it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));

import {
  PROJECTS, chipName, emitAuth, loadPage, seedAcceptanceRecord, seedAccountProduct, seedAdopted, seedBrowserProduct, settle, signInInteractive,
} from './harness';
import { ANA, BEN, freshScene, wait, writesSince } from './sessionScene';

vi.setConfig({ testTimeout: 15_000 }); // each test loads the whole app
beforeEach(() => freshScene(h, s));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const RECORD = `spert_acct:upload:${ANA.uid}:local:p1`;
const LOCK = `spert_acct:lockfallback:${ANA.uid}`;
const COPY = 'the-account-copy';
const state = () => (JSON.parse(localStorage.getItem(RECORD) ?? 'null') as { state: string } | null)?.state ?? 'no record';
const copy = () => h.fs.docs.get(`${PROJECTS}/${COPY}`);

/** Ana signs in with a move left `pending`, and waits: another tab holds her account's lock. */
async function waiting(): Promise<void> {
  seedAdopted();
  seedAccountProduct(h, 'own-a', 'Ana product', ANA.uid);
  await seedAcceptanceRecord(h, ANA.uid);
  await seedAcceptanceRecord(h, BEN.uid);
  seedBrowserProduct('p1', 'Interrupted');
  await loadPage(h);
  const { readItem } = await import('../../account/browserItems');
  const fp = readItem(ANA.uid, 'local', 'p1')?.fp;
  expect(fp).toBeTruthy();
  localStorage.setItem(RECORD, JSON.stringify({ accountId: COPY, at: 1, fp, state: 'pending', name: 'Interrupted' }));
  localStorage.setItem(LOCK, JSON.stringify({ ts: Date.now() }));
  await signInInteractive(h, ANA);
  await wait(50);
  expect(chipName()).toBe('Signed in as Ana. Open account.');
  expect(state()).toBe('pending');
}
/** The products made since `from`. */
const creates = (from: number) => writesSince(h, from).filter(w => w.startsWith('create') && !w.startsWith(`create ${ANA.uid} `));
const lockIsFree = async () => {
  localStorage.removeItem(LOCK);
  await wait(600); // past the waiter's next look
  await settle(h);
};

for (const [then, next] of [['no sign-in following', null], ['a sign-in following', BEN]] as const) {
  it(`the session ends during the wait, ${then}: nothing is sent and the record stays`, async () => {
    await waiting();
    await act(async () => { emitAuth(h, next); });
    await wait(100);
    await settle(h);
    const from = h.fs.writeLog.length;
    await lockIsFree();
    expect(writesSince(h, from)).toEqual([]);
    expect(state()).toBe('pending');
    expect(copy()).toBeUndefined();
  });
}

it('the next sign-in completes it, with one copy', async () => {
  await waiting();
  await act(async () => { emitAuth(h, null); });
  await wait(100);
  await settle(h);
  await lockIsFree();
  const from = h.fs.writeLog.length;
  await signInInteractive(h, ANA);
  await wait(300);
  await settle(h);
  expect(copy()).toMatchObject({ name: 'Interrupted', owner: ANA.uid });
  expect(creates(from)).toEqual([`create ${COPY} as ${ANA.uid}: ok`]);
});

it('control: in a session that lasts, it is completed once the lock is free', async () => {
  await waiting();
  const from = h.fs.writeLog.length;
  await lockIsFree();
  expect(creates(from)).toEqual([`create ${COPY} as ${ANA.uid}: ok`]);
  expect(state()).not.toBe('pending');
});

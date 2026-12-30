// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * When no new Firestore instance can be made at a sign-out, the sign-out still finishes and the error is logged. The
 * page then has no instance until it is reloaded: a later sign-in shows that the account cannot be reached, and a
 * Terms acceptance still owed to the account is kept, not forgotten.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));

import { TOS_PENDING_KEY, chipName, pressSignOut, signInInteractive, unreachableBody } from './harness';
import { ANA, freshScene, setUp } from './sessionScene';

vi.setConfig({ testTimeout: 15_000 }); // each test loads the whole app
beforeEach(() => freshScene(h, s));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const logged = () => vi.mocked(console.error).mock.calls.map(c => String(c[0]));
const instance = async () => (await import('../../lib/firebase')).getDb();

it('the sign-out finishes, the error is logged, and there is no instance', async () => {
  await setUp(h);
  s.failInit = true;
  await pressSignOut(h);
  expect(chipName()).toBe('Sign in');
  expect(h.auth.signOuts).toBe(1);
  expect(await instance()).toBeNull();
  expect(logged()).toContain('[spert-account] no new Firestore instance could be made; reload the page:');
});

it('a sign-in on that page says the account cannot be reached, and keeps the acceptance it could not record', async () => {
  await setUp(h);
  s.failInit = true;
  await pressSignOut(h);
  await signInInteractive(h, ANA);
  expect(chipName()).toBe('Signed in as Ana. Open account.');
  expect(unreachableBody()).not.toBeNull();
  expect(JSON.parse(localStorage.getItem(TOS_PENDING_KEY) ?? 'null')).toMatchObject({ uid: ANA.uid });
});

it('control: with a new instance, the same steps reach the account and the acceptance is recorded', async () => {
  await setUp(h);
  await pressSignOut(h);
  await signInInteractive(h, ANA);
  expect(await instance()).not.toBeNull();
  expect(unreachableBody()).toBeNull();
  expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
});

it('writeTosAcceptanceOrThrow throws without an instance', async () => {
  await setUp(h);
  s.failInit = true;
  await pressSignOut(h);
  const { writeTosAcceptanceOrThrow } = await import('../../lib/tosHelpers');
  await expect(writeTosAcceptanceOrThrow(ANA.uid, 'google.com')).rejects.toThrow('Cloud storage unavailable');
  await expect(writeTosAcceptanceOrThrow('', 'google.com')).resolves.toBeUndefined();
});

it('listening to a product without an instance does nothing, and returns a function to stop', async () => {
  await setUp(h);
  s.failInit = true;
  await pressSignOut(h);
  const { createFirestoreDriver } = await import('../../lib/firestoreDriver');
  const stop = createFirestoreDriver(ANA.uid).onProductChange('own-a', () => {});
  expect(stop()).toBeUndefined();
});

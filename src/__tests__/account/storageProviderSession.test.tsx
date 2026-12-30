// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * `StorageProvider` makes the account driver for the session the account state names, not for the one current when
 * the driver happens to be made: if that session has already ended, the driver is stopped from the start.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));
vi.mock('../../lib/AuthProvider', () => ({ useAuth: () => auth.value }));

import { StorageProvider, useStorage } from '../../lib/StorageProvider';
import { endSession, sessionGeneration } from '../../account/sessionEnd';
import { resetFirebase } from '../fakes/accountFirebase';
import type { StorageDriver } from '../../types';

let driver: StorageDriver | null = null;
function Holder() {
  const { driver: d } = useStorage();
  return <button ref={() => { driver = d; }} />;
}
const at = (session: number) => {
  auth.value = { status: 'signedIn', user: { uid: 'uid-A' }, session };
  return <StorageProvider><Holder /></StorageProvider>;
};
beforeEach(() => { resetFirebase(h); h.fs.setAuth('uid-A'); localStorage.clear(); driver = null; });
afterEach(cleanup);
const answers = async () => {
  let said = false;
  void driver?.loadProductIndex().then(() => { said = true; });
  await act(async () => { await new Promise(r => setTimeout(r, 10)); });
  return said;
};

it('a session that has already ended: the driver gives no answer', async () => {
  const session = sessionGeneration();
  endSession();
  render(at(session));
  expect(await answers()).toBe(false);
});

it('control: the current session: it answers', async () => {
  render(at(sessionGeneration()));
  expect(await answers()).toBe(true);
});

it('the same person in a new session gets a new driver', () => {
  const page = render(at(sessionGeneration()));
  const first = driver;
  endSession();
  page.rerender(at(sessionGeneration()));
  expect(driver).not.toBe(first);
});

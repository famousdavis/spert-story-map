// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T9 (ACCOUNT-CONTRACT §14, MSB precedent): no account flow reloads the page. `window.location` is REPLACED
 * by an object whose `reload`, `assign` and `replace` are spies; every flow then runs (an interactive sign-in, a
 * sign-out by choice, a sign-out elsewhere, a Terms sign-out at a restore, a change of person, the restore timeout's
 * Continue without signing in, an unreachable account's retry), and none of them is ever called.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  HINT_KEY, TOS_KEY, chipName, freshBrowser, loadPage, makeUser, pressSignOut, report, seedAcceptanceRecord,
  seedAccountProduct, seedAdopted, seedBrowserProduct, sessionHeldBy, settle, signInInteractive, unreachableBody,
} from './harness';
import { holdReads } from '../fakes/accountFirebase';

const U = makeUser('uid-U');
const V = makeUser('uid-V');

const real = window.location;
const spies = { reload: vi.fn(), assign: vi.fn(), replace: vi.fn() };

beforeEach(() => {
  freshBrowser(h);
  spies.reload.mockReset(); spies.assign.mockReset(); spies.replace.mockReset();
  const fake = {
    ...spies,
    get href() { return real.href; }, get origin() { return real.origin; }, get pathname() { return real.pathname; },
    get search() { return real.search; }, get hash() { return real.hash; }, get host() { return real.host; },
    get hostname() { return real.hostname; }, get protocol() { return real.protocol; }, toString: () => real.href,
  };
  Object.defineProperty(window, 'location', { configurable: true, value: fake });
});
afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: real });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const expectNoReload = () => {
  expect(window.location.reload).toBe(spies.reload); // control: the replaced object is the one the app sees
  expect(spies.reload).not.toHaveBeenCalled();
  expect(spies.assign).not.toHaveBeenCalled();
  expect(spies.replace).not.toHaveBeenCalled();
};

describe('T9: no reload, in any account flow', () => {
  it('sign in, sign out by choice, sign in, a change of person, a sign-out elsewhere', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'acct-1', 'A1', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await seedAcceptanceRecord(h, V.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    await pressSignOut(h);
    expect(chipName()).toBe('Sign in');
    await signInInteractive(h, U);
    await report(h, V);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    await report(h, null);
    expect(chipName()).toBe('Sign in');
    expectNoReload();
  });

  it('a Terms sign-out at a restore', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid, '01-01-2020');
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_KEY, '01-01-2020');
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Sign in');
    expectNoReload();
  });

  it("the restore timeout's Continue without signing in, and an unreachable account's retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_KEY, '01-01-2020');
    sessionHeldBy(h, U);
    const release = holdReads(h, path => path === `users/${U.uid}`);
    await loadPage(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    release();
    await settle(h);
    expect(chipName()).toBe('Sign in');

    h.fs.setOffline(true);
    await signInInteractive(h, U);
    expect(unreachableBody()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await settle(h);
    expectNoReload();
  });
});

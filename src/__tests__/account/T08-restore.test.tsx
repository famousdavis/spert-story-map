// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T8, I10 (ACCOUNT-CONTRACT §9.1, §14; L-22): the wrong list is never shown first.
 *  - With the hint and an ASYNCHRONOUS Terms check (the `users/{uid}` read is held): no browser tile renders before
 *    the account settles; the frame is drawn, the body shows the page's loading words, the chip says Restoring. Then
 *    the account's list.
 *  - The wait is bounded: at 8 s "Couldn't check your sign-in." with Try again and Continue without signing in (a
 *    sign-out by choice that keeps the invite token; a restore that completes afterwards is ended, not shown).
 *  - Without the hint: the browser's products at once; a LATE settle then runs §6.2's steps (the open browser
 *    product's pending edit goes to the browser store, the page goes to Products, the account's list shows).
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
  HINT_KEY, INVITE_KEY, TOS_KEY, chipName, freshBrowser, loadPage, makeUser, renameOpenProduct, report,
  seedAcceptanceRecord, seedAccountProduct, seedAdopted, seedBrowserProduct, sessionHeldBy, settle, tileNames,
} from './harness';
import { holdReads } from '../fakes/accountFirebase';

const U = makeUser('uid-U');

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A hinted restore whose Terms check must READ `users/{uid}` (the stored acceptance is an older version). */
async function hintedRestore(): Promise<() => void> {
  seedAdopted();
  seedBrowserProduct('b1', 'B1 browser');
  seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
  await seedAcceptanceRecord(h, U.uid);
  localStorage.setItem(HINT_KEY, '1');
  localStorage.setItem(TOS_KEY, '01-01-2020');
  sessionHeldBy(h, U);
  return holdReads(h, path => path === `users/${U.uid}`);
}

describe('T8: with the hint, nothing of the browser before the account settles', () => {
  it('an asynchronous Terms check: the frame and the loading words, chip Restoring, no browser tile; then the account', async () => {
    const release = await hintedRestore();
    await loadPage(h);
    expect(document.querySelector('[data-sf="app"]')).not.toBeNull();
    expect(document.querySelector('[data-sf="headrow"]')?.textContent).toContain('Products');
    expect(chipName()).toBe('Account, checking sign-in');
    expect(tileNames()).toEqual([]);
    expect(screen.queryByText('B1 browser')).toBeNull();
    expect(document.querySelector('main')?.textContent).toContain('Loading products...');
    await act(async () => { release(); });
    await settle(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(tileNames()).toEqual(['A1 account']);
  });

  it('bounded at 8 s: "Couldn\'t check your sign-in." with Try again (Restoring again) and Continue without signing in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await hintedRestore();
    sessionStorage.setItem(INVITE_KEY, 'tok-1');
    await loadPage(h);
    expect(chipName()).toBe('Account, checking sign-in');
    await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
    const body = document.querySelector('[data-account-body="timeout"]') as HTMLElement;
    expect(body.textContent).toContain("Couldn't check your sign-in.");
    expect(tileNames()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(document.querySelector('[data-account-body="timeout"]')).toBeNull();
    expect(chipName()).toBe('Account, checking sign-in');
    await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await settle(h);
    expect(chipName()).toBe('Sign in');
    expect(tileNames()).toEqual(['B1 browser']);
    expect(sessionStorage.getItem(INVITE_KEY)).toBe('tok-1');
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
  });
});

describe('T8: without the hint', () => {
  it("the browser's products at once; a late settle runs §6.2 (edit to the browser store, Products, the account's list)", async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    localStorage.setItem(TOS_KEY, '01-01-2020');
    h.auth.deliverOnSubscribe = false; // Firebase has not reported yet
    const page = await loadPage(h, '/product/b1/settings');
    expect(chipName()).toBe('Sign in');
    expect(document.querySelector('input[name="projectName"]')).not.toBeNull(); // the browser product at once
    await renameOpenProduct(h, 'B1 renamed before the late settle', false);
    await report(h, U);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(JSON.parse(localStorage.getItem('rp:local:product_b1') ?? '{}').name).toBe('B1 renamed before the late settle');
    expect(page.path()).toBe('/');
    expect(tileNames()).toEqual(['A1 account']);
    // §6.2 left the browser product BEFORE the account's driver arrived: the account was never asked for it.
    expect(h.uses.filter(u => u.path === 'spertstorymap_projects/b1')).toEqual([]);
  });
});

/**
 * v0.62.1 (contract §9.1 C1; AHP design review -12): "Continue without signing in" while the restore's Terms read is
 * in flight. The shared steps end the session and `terminate()` rejects the read ('aborted', the fake as measured); the
 * handler must stop there: no settle, no notice. (The case above, "bounded at 8 s", is red too without the fix: the
 * late settle loses the invite token it keeps.)
 */
describe('T8: a restore the person ends never settles afterwards (C1)', () => {
  it('the Terms read rejects at the end: no "You were signed out" notice, no settle', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await hintedRestore(); // held, never released: terminate() rejects it
    await loadPage(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await settle(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await settle(h);
    expect(chipName()).toBe('Sign in');
    expect(tileNames()).toEqual(['B1 browser']);
    expect(screen.queryByText(/You were signed out\. Sign in again/)).toBeNull();
    expect(h.callables).not.toContain('claimPendingInvitations'); // the settle never ran
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
  });

  it('a read that answers "outdated" as the person continues: no Terms notice, and no second sign-out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    await seedAcceptanceRecord(h, U.uid, '01-01-2020'); // outdated: the read answers not-current
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_KEY, '01-01-2020');
    sessionHeldBy(h, U);
    const release = holdReads(h, path => path === `users/${U.uid}`);
    await loadPage(h);
    await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
    const signOutsBefore = h.auth.signOuts;
    await act(async () => {
      release(); // answers in the same turn as the click: it resumes after the session has ended
      fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await settle(h);
    expect(chipName()).toBe('Sign in');
    expect(screen.queryByText(/Terms of Service or Privacy Policy changed/)).toBeNull();
    expect(h.auth.signOuts - signOutsBefore).toBe(1); // the choice's own sign-out only
  });
});

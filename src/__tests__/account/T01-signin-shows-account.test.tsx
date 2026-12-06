// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T1 (ACCOUNT-CONTRACT §14, D1): signing in shows the account's products with no further step. The Products
 * page lists A1 and A2 (the account's), not B1 (this browser's), once the interactive sign-in settles: no storage
 * switch, no second click. Signing out shows B1 again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  chipName, freshBrowser, loadPage, makeUser, pressSignOut, seedAcceptanceRecord, seedAccountProduct, seedAdopted,
  seedBrowserProduct, signInInteractive, tileNames,
} from './harness';

const U = makeUser('uid-U', 'Rem Ember');

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('T1: signing in shows the account', () => {
  it("after an interactive sign-in the list is the account's (A1, A2), not the browser's (B1), with no further click", async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'a1', 'A1 account', U.uid);
    seedAccountProduct(h, 'a2', 'A2 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
        const page = await loadPage(h);
    expect(tileNames()).toEqual(['B1 browser']);
    expect(page.driver()?.mode).toBe('local');

    await signInInteractive(h, U);

    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(page.driver()?.mode).toBe('cloud');
    expect(tileNames().sort()).toEqual(['A1 account', 'A2 account']);
    // The browser's product is untouched and not shown.
    expect(localStorage.getItem('rp:local:product_b1')).not.toBeNull();

    await pressSignOut(h);
    expect(chipName()).toBe('Sign in');
    expect(tileNames()).toEqual(['B1 browser']);
  });

  it('C-22: one server read of the list at the settle feeds both the list and the per-account phase', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'a1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    h.uses.length = 0;
    await signInInteractive(h, U);
    expect(tileNames()).toEqual(['A1 account']);
    expect(document.querySelector('[data-account-notice="candidates"]')).not.toBeNull(); // the phase ran
    expect(h.uses.filter(u => u.call === 'collection' && u.path === 'spertstorymap_projects')).toHaveLength(1);
  });

  it('a stored v0.61.0 mode of "local" does not keep a signed-in person on the browser list', async () => {
    seedAdopted();
    localStorage.setItem('spert-storage-mode', 'local');
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'a1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    expect(tileNames()).toEqual(['A1 account']);
    // R6: the old mode key is kept (never read, never deleted) for a rollback.
    expect(localStorage.getItem('spert-storage-mode')).toBe('local');
  });
});

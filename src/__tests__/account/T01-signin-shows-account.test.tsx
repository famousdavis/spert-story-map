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
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  PROJECTS, chipName, freshBrowser, loadPage, makeUser, pressSignOut, renameOpenProduct, seedAcceptanceRecord,
  seedAccountProduct, seedAdopted, seedBrowserProduct, seedSession, sessionHeldBy, settle, signInInteractive, tileNames,
  until,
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

/**
 * v0.62.1 (AHP design review -04 in Story Map): the first server read feeds the page ONCE. Every later visit to Products
 * reads the list again, so a return never shows the list as it was at sign-in. Each case waits and settles before its
 * last assertion, so a late refresh would have corrected it.
 */
describe('T1: a return to Products shows the list as it is now, never as it was at sign-in', () => {
  const click = async (el: Element) => { await act(async () => { fireEvent.click(el); }); await settle(h); };
  const productsTab = () => screen.getAllByRole('link', { name: 'Products' })[0] as HTMLElement;
  const backToProducts = async () => {
    await click(productsTab());
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    await settle(h);
  };
  async function restored(): Promise<void> {
    seedAdopted();
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    seedAccountProduct(h, 'acct-2', 'A2 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(tileNames().sort()).toEqual(['A1 account', 'A2 account']);
  }

  it('a product renamed on its Settings tab shows its new name', async () => {
    await restored();
    await click(screen.getByLabelText('Open Structure for A1 account'));
    await click(screen.getByRole('link', { name: 'Product Settings' }));
    await renameOpenProduct(h, 'A1 renamed');
    await until(() => h.fs.docs.get(`${PROJECTS}/acct-1`)?.name === 'A1 renamed', 'the rename to reach the account');
    await backToProducts();
    expect(tileNames().sort()).toEqual(['A1 renamed', 'A2 account']);
  });

  it('a product created elsewhere (another tab) while this person was in a product is listed', async () => {
    await restored();
    await click(screen.getByLabelText('Open Structure for A1 account'));
    seedAccountProduct(h, 'acct-3', 'A3 from another tab', U.uid);
    await backToProducts();
    expect(tileNames().sort()).toEqual(['A1 account', 'A2 account', 'A3 from another tab']);
  });

  it('a product deleted on Products does not come back after a visit to another product', async () => {
    await restored();
    await click(screen.getByLabelText('Delete A2 account'));
    await click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await until(() => !h.fs.docs.has(`${PROJECTS}/acct-2`), 'the delete');
    expect(tileNames()).toEqual(['A1 account']);
    await click(screen.getByLabelText('Open Structure for A1 account'));
    await backToProducts();
    expect(tileNames()).toEqual(['A1 account']);
  });
});

/** Rev-ACCT-SMPR2-C -01: the first visit to Products after a reload inside a product reads the list again. */
describe('T1: the first visit to Products after a reload inside a product', () => {
  const click = async (el: Element) => { await act(async () => { fireEvent.click(el); }); await settle(h); };
  const productsTab = () => screen.getAllByRole('link', { name: 'Products' })[0] as HTMLElement;
  async function restoredAt(path: string): Promise<void> {
    seedAdopted();
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    seedAccountProduct(h, 'acct-2', 'A2 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    await loadPage(h, path);
    await settle(h);
  }
  const toProducts = async () => {
    await click(productsTab());
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    await settle(h);
  };

  it('renamed on its Settings tab after a reload there: Products shows the new name', async () => {
    await restoredAt('/product/acct-1/settings');
    await renameOpenProduct(h, 'A1 renamed');
    await until(() => h.fs.docs.get(`${PROJECTS}/acct-1`)?.name === 'A1 renamed', 'the rename to reach the account');
    await toProducts();
    expect(tileNames().sort()).toEqual(['A1 renamed', 'A2 account']);
  });

  it('created in another tab while this one was inside a product since its load: Products lists it', async () => {
    await restoredAt('/product/acct-1/structure');
    seedAccountProduct(h, 'acct-3', 'A3 from another tab', U.uid);
    await toProducts();
    expect(tileNames().sort()).toEqual(['A1 account', 'A2 account', 'A3 from another tab']);
  });
});

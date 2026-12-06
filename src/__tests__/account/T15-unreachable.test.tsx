// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T15, I11 (ACCOUNT-CONTRACT §9.4, §14; K7, C7, R3). A settled signed-in session whose account cannot be
 * reached (the members query read FROM THE SERVER fails):
 *  - Products shows "Couldn't reach your account. SPERT® Story Map will keep trying." with Try again: never an empty
 *    list, no welcome panel, no candidates line, no "Your cloud account has no products"; New Product, Import and Load
 *    Sample disabled. A product page shows the same, never "Product not found" (C7).
 *  - The first load succeeding is no pass for later ones: a later list load that fails shows the same (K7).
 *  - "Will keep trying" is true (R3): with NO click, it retries on the browser's `online` event, and on a backoff
 *    (2 s first), until it reads; on Products and on a product page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  chipName, freshBrowser, h1, loadPage, makeUser, seedAcceptanceRecord, seedAccountProduct, seedAdopted,
  seedBrowserProduct, seedSession, sessionHeldBy, settle, tileNames, unreachableBody,
} from './harness';

const U = makeUser('uid-U');
const UNREACHABLE = "Couldn't reach your account. SPERT® Story Map will keep trying.";

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A restore with the hint, signed in as U, with the account's server reads failing. */
async function restoredOffline(at = '/'): Promise<void> {
  seedAdopted();
  seedBrowserProduct('b1', 'B1 browser');
  seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
  await seedAcceptanceRecord(h, U.uid);
  await seedSession();
  sessionHeldBy(h, U);
  h.fs.setOffline(true);
  await loadPage(h, at);
  expect(chipName()).toBe('Signed in as Rem. Open account.');
}

const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

function expectUnreachableProducts(): void {
  expect(unreachableBody()?.textContent).toContain(UNREACHABLE);
  expect(unreachableBody()?.querySelector('button')?.textContent).toBe('Try again');
  expect(tileNames()).toEqual([]);
  expect(document.querySelector('[data-sf="empty"]')).toBeNull();
  expect(document.querySelector('[data-account-notice="candidates"]')).toBeNull();
  expect(document.body.textContent).not.toContain('Your cloud account has no products');
  expect(disabled('New Product')).toBe(true);
  expect(disabled('Import products from JSON')).toBe(true);
  expect(disabled('Load Sample')).toBe(true);
}

describe('T15: the account cannot be reached', () => {
  it("Products: the framed error, never an empty list; nothing to create or import; no candidates line", async () => {
    await restoredOffline();
    expectUnreachableProducts();
  });

  it('a product page: the same error, never "Product not found" (C7)', async () => {
    await restoredOffline('/product/acct-1/structure');
    expect(unreachableBody()?.textContent).toContain(UNREACHABLE);
    expect(document.body.textContent).not.toContain('Product not found');
  });

  it('K7: the first load read; a LATER list load that fails shows the error too, never a cached or empty list', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(tileNames()).toEqual(['A1 account']);
    expect(document.querySelector('[data-account-notice="candidates"]')).not.toBeNull(); // control: shown while reachable
    h.fs.setOffline(true);
    await act(async () => { window.dispatchEvent(new Event('spert:models-changed')); });
    await settle(h);
    expectUnreachableProducts();
  });
});

describe('T15: it keeps trying by itself (R3)', () => {
  it('Products: the browser coming back online reloads it, with no click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await restoredOffline();
    expect(unreachableBody()).not.toBeNull();
    h.fs.setOffline(false);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await settle(h);
    expect(unreachableBody()).toBeNull();
    expect(tileNames()).toEqual(['A1 account']);
  });

  it('Products: with no event at all, the backoff retries (2 s), with no click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await restoredOffline();
    h.fs.setOffline(false);
    await settle(h);
    expect(unreachableBody()).not.toBeNull(); // nothing has retried yet
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    await settle(h);
    expect(unreachableBody()).toBeNull();
    expect(tileNames()).toEqual(['A1 account']);
  });

  it('a product page: online, and the backoff, each reload it with no click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await restoredOffline('/product/acct-1/settings');
    h.fs.setOffline(false);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await settle(h);
    expect(h1()).toBe('A1 account');

    freshBrowser(h);
    await restoredOffline('/product/acct-1/settings');
    h.fs.setOffline(false);
    await settle(h);
    expect(unreachableBody()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    await settle(h);
    expect(h1()).toBe('A1 account');
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T13, §6.2 and I12 (ACCOUNT-CONTRACT §14; BUILD-SPEC §8). Signing in from inside a browser product:
 *  - its last edit, still waiting out its debounce, is in the BROWSER store, written by §6.2 step 1 while the
 *    product's page is still on screen (so it is that step, not the page's own unmount flush, that saved it);
 *  - NO write reached any `spertstorymap_projects` or `spertstorymap_settings` document (I12; the profile and Terms
 *    writes are allowed);
 *  - no access-denied notice; the page is on Products, showing the account's list;
 *  - a Connect AI session bound to that browser product has ended (its record gone, its teardown called).
 * And a restore with the hint keeps an account product's URL, while a URL naming a browser product reaches Products
 * with no access-denied notice.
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
  PROJECTS, SETTINGS, accountDialog, chipName, freshBrowser, h1, loadPage, makeUser, openAccountDialog, renameOpenProduct,
  report, seedAcceptanceRecord, seedAccountProduct, seedAdopted, seedBrowserProduct, seedSession, sessionHeldBy, settle,
  tileNames,
} from './harness';

const U = makeUser('uid-U');
const DENIED = 'You no longer have access to that product.';
const B1 = 'rp:local:product_b1';

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Every write to the account's products or settings (I12). */
const accountWrites = () => h.fs.writeLog.filter(w => w.path.startsWith(`${PROJECTS}/`) || w.path.startsWith(`${SETTINGS}/`));

/** Records, for each write of B1 to the browser store, the page heading at that moment. */
function watchB1Writes(): { name: string; heading: string }[] {
  const seen: { name: string; heading: string }[] = [];
  const real = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    if (k === B1) seen.push({ name: (JSON.parse(v) as { name: string }).name, heading: h1() });
    return real.call(this, k, v);
  });
  return seen;
}

describe('T13: signing in from inside a browser product', () => {
  it('the pending edit goes to the browser store (by step 1, on the product page); nothing goes to the account; Products, no notice, no live session', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser', { sizeMapping: [{ label: 'M', points: 3 }] });
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    localStorage.setItem('spert_ai_session:b1', JSON.stringify({ sessionId: 's-b1', productName: 'B1 browser', startedAt: 1 }));
    const page = await loadPage(h, '/product/b1/settings');
    expect(h1()).toBe('B1 browser');

    // Start the sign-in; while the Terms dialog waits, make the edit, so it is inside its debounce at the settle.
    h.auth.nextPopup = { user: U };
    const d = await openAccountDialog(h);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign in with Google' })); });
    await settle(h, 2);
    const terms = screen.getByRole('dialog', { name: 'Enable Cloud Storage' });
    await renameOpenProduct(h, 'B1 edited just before signing in', false);
    const writes = watchB1Writes();
    h.fs.writeLog.length = 0;
    await act(async () => { fireEvent.click(within(terms).getByRole('checkbox')); });
    await act(async () => { fireEvent.click(within(terms).getByRole('button', { name: 'Enable Cloud Storage' })); });
    await settle(h);

    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(JSON.parse(localStorage.getItem(B1) ?? '{}').name).toBe('B1 edited just before signing in');
    // Saved by §6.2 step 1, before the page left the product (its heading was still the product's, not "Products").
    expect(writes[0]).toEqual({ name: 'B1 edited just before signing in', heading: 'B1 edited just before signing in' });
    expect(accountWrites()).toEqual([]);
    expect(screen.queryByText(DENIED)).toBeNull();
    expect(page.path()).toBe('/');
    expect(tileNames()).toEqual(['A1 account']);
    // §6.2 step 3 left the product page BEFORE the account's driver arrived: the account was never asked for B1.
    expect(h.uses.filter(u => u.path === `${PROJECTS}/b1`)).toEqual([]);
    expect(localStorage.getItem('spert_ai_session:b1')).toBeNull();
    expect(h.callables).toContain('teardownAiSession');
    expect(accountDialog()?.textContent ?? '').not.toContain('Signing in');
  });
});

describe('T13: a restore with the hint and a product URL', () => {
  it("an account product's URL is kept", async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    const page = await loadPage(h, '/product/acct-1/settings');
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(page.path()).toBe('/product/acct-1/settings');
    expect(h1()).toBe('A1 account');
  });

  it("a browser product's URL (not in the account) reaches Products, with no access-denied notice", async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    const page = await loadPage(h, '/product/b1/structure');
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(page.path()).toBe('/');
    expect(screen.queryByText(DENIED)).toBeNull();
    expect(tileNames()).toEqual(['A1 account']);
  });

  it('control: a real revocation (an id this browser does not hold) keeps the access-denied notice', async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-1', 'A1 account', U.uid);
    seedAccountProduct(h, 'acct-v', 'Not shared with U', 'uid-V');
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    const page = await loadPage(h, '/product/acct-v/structure');
    await report(h, U);
    expect(page.path()).toBe('/');
    expect(screen.queryByText(DENIED)).not.toBeNull();
  });
});

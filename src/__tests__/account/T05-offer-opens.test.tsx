// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T5, §7.2 (ACCOUNT-CONTRACT §14; K2, R5, C2-07, L2-04): when the upload offer opens BY ITSELF.
 *  - After an interactive sign-in: for a product made in this page while signed out, and for items held for this
 *    account; never for other people's leftovers alone (those get the candidates line only).
 *  - D10 (the first signed-in settle after the boot found a signed-in Local browser): opens once, with
 *    `firstVisitText`, only for an account restored with the boot hint or owning an `rp:{uid}:*` key; `oldMode` is
 *    consumed at that settle whether or not it opens (so a second account, or a later load, never gets it); an
 *    invitation token defers it (neither opened nor consumed).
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
  INVITE_KEY, MODE_KEY, OLD_MODE_KEY, TOS_KEY, answerUnsent, chipName, freshBrowser, loadPage, makeUser, pressSignOut, report,
  seedAcceptanceRecord, seedAdopted, seedBrowserProduct, seedPostV033, sessionHeldBy, settle, signInInteractive,
  tosVersion, uploadDialog,
} from './harness';

const U = makeUser('uid-U');
const V = makeUser('uid-V', 'Val Vine');
const FIRST_VISIT = "SPERT® Story Map now shows your account's products whenever you're signed in.";

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The candidates line, or null. */
const candidatesLine = () => document.querySelector('[data-account-notice="candidates"]');

async function createInThisPage(name: string): Promise<void> {
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /New Product/ })[0] as HTMLElement); });
  await settle(h, 2);
  const dialog = screen.getByRole('dialog');
  await act(async () => { fireEvent.change(within(dialog).getByLabelText('Product Name'), { target: { value: name } }); });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Create' })); });
  await settle(h);
}

/** A v0.61.0 signed-in Local browser (F2's shape) before v0.62.0's first load: mode local, an acceptance cached. */
async function v061SignedInLocal(): Promise<void> {
  seedPostV033();
  localStorage.setItem(MODE_KEY, 'local');
  localStorage.setItem(TOS_KEY, await tosVersion());
  localStorage.setItem('spert_firstRun_seen', '1');
}

describe('T5: after an interactive sign-in', () => {
  it('opens by itself for a product made in this page while signed out', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await createInThisPage('Made here');
    await signInInteractive(h, U);
    const d = uploadDialog();
    expect(d).not.toBeNull();
    expect(d?.textContent).toContain('Made here');
    expect(d?.textContent).not.toContain(FIRST_VISIT);
  });

  it('opens by itself for items held for this account (rp:{uid}), marked "Saved here while you were signed in"', async () => {
    seedAdopted();
    seedBrowserProduct('held-1', 'Held for U', {}, U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    expect(uploadDialog()?.textContent).toContain('Saved here while you were signed in');
  });

  it("never for other people's leftovers alone: the candidates line only", async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'Somebody else');
    seedBrowserProduct('held-v', 'Held for V', {}, V.uid);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    expect(uploadDialog()).toBeNull();
    expect(candidatesLine()?.textContent).toContain("This browser has 1 product that isn't in your account.");
  });

  it('not while an invitation token waits', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await createInThisPage('Made here');
    sessionStorage.setItem(INVITE_KEY, 'tok-1');
    h.callableGate = new Promise(() => {}); // the claim is still on its way when the account's list arrives
    await signInInteractive(h, U);
    expect(uploadDialog()).toBeNull();
  });
});

describe('T5: what was touched here is forgotten at a sign-out and a settle (§7.2; review -01)', () => {
  it("two people, one tab, no reload: B's sign-in never opens the offer for what A made here", async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await seedAcceptanceRecord(h, V.uid);
    await loadPage(h);
    await createInThisPage("A's draft");
    await signInInteractive(h, U);
    const d = uploadDialog();
    expect(d?.textContent).toContain("A's draft");
    await act(async () => { fireEvent.click(within(d as HTMLElement).getByRole('button', { name: 'Not now' })); });
    await settle(h);
    expect(await pressSignOut(h)).toBeNull();
    // B sits down at the same tab.
    await signInInteractive(h, V);
    expect(chipName()).toBe('Signed in as Val. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(candidatesLine()?.textContent).toContain("This browser has 1 product that isn't in your account.");
  });

  it('A signs in while the account cannot be reached, and out again: B still gets no offer for it', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await seedAcceptanceRecord(h, V.uid);
    await loadPage(h);
    await createInThisPage("A's draft");
    h.fs.setOffline(true);
    await signInInteractive(h, U);
    expect(document.querySelector('[data-account-body="unreachable"]')).not.toBeNull(); // A's settle never ran the phase
    expect(uploadDialog()).toBeNull();
    const q = await pressSignOut(h);
    if (q) await answerUnsent(h, 'Sign out anyway'); // A's own acceptance and profile writes could not be sent
    expect(chipName()).toBe('Sign in');
    h.fs.setOffline(false);
    await signInInteractive(h, V);
    expect(chipName()).toBe('Signed in as Val. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(candidatesLine()?.textContent).toContain("This browser has 1 product that isn't in your account.");
  });
});

describe('T5: D10, once per browser (K2, R5)', () => {
  it('a v0.61.0 signed-in Local browser, restored with the boot hint: opens with firstVisitText, consuming oldMode first', async () => {
    await v061SignedInLocal();
    seedBrowserProduct('b1', 'Mine from before');
    await seedAcceptanceRecord(h, U.uid);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()?.textContent).toContain(FIRST_VISIT);
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
    expect(localStorage.getItem(MODE_KEY)).toBe('local'); // R6: the old key is kept

    // The next load, the same person restored again: no automatic offer.
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(candidatesLine()).not.toBeNull();
  });

  it('a second account signing in later on the same browser gets no automatic offer', async () => {
    await v061SignedInLocal();
    seedBrowserProduct('b1', 'Mine from before');
    await seedAcceptanceRecord(h, U.uid);
    await seedAcceptanceRecord(h, V.uid);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(uploadDialog()?.textContent).toContain(FIRST_VISIT);
    await act(async () => { fireEvent.click(within(uploadDialog() as HTMLElement).getByRole('button', { name: 'Not now' })); });
    await pressSignOut(h);
    await signInInteractive(h, V);
    expect(uploadDialog()).toBeNull();
  });

  it('nothing to offer at the first settle: oldMode is consumed, and a later settle with something to offer does not open it', async () => {
    await v061SignedInLocal();
    await seedAcceptanceRecord(h, U.uid);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
    seedBrowserProduct('b1', 'Arrived later');
    await loadPage(h);
    expect(uploadDialog()).toBeNull();
  });

  it('an invitation token waiting: neither opened nor consumed; the next settle without it opens it', async () => {
    await v061SignedInLocal();
    seedBrowserProduct('b1', 'Mine from before');
    await seedAcceptanceRecord(h, U.uid);
    sessionStorage.setItem(INVITE_KEY, 'tok-1');
    h.callableGate = new Promise(() => {}); // the claim is still on its way when the account's list arrives
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local-signed-in');
    sessionStorage.removeItem(INVITE_KEY);
    h.callableGate = null;
    await loadPage(h);
    expect(uploadDialog()?.textContent).toContain(FIRST_VISIT);
  });

  it('an invitation token at the settle, its claim answered before the list arrives: still neither opened nor consumed', async () => {
    await v061SignedInLocal();
    seedBrowserProduct('b1', 'Mine from before');
    await seedAcceptanceRecord(h, U.uid);
    sessionStorage.setItem(INVITE_KEY, 'tok-1');
    h.callableGate = null; // the claim answers at once and the banner consumes the token before the list read
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local-signed-in');
  });

  it('not restored with the hint and no rp:{uid} key (C2-07): consumed, not opened', async () => {
    await v061SignedInLocal();
    seedBrowserProduct('b1', 'Somebody else');
    await seedAcceptanceRecord(h, U.uid);
    localStorage.removeItem('spert_acct:hint'); // written by the boot below; removed after it, as a §9.3 load would
    await loadPage(h); // boot runs: oldMode local-signed-in, the hint
    localStorage.removeItem('spert_acct:hint');
    await loadPage(h); // a load with no hint, signed out
    await report(h, U); // a late settle: not a restore with the hint, not interactive
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
  });
});

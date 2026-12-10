// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T7, §4 and §5 (ACCOUNT-CONTRACT §14; C12), on the real app: the chip's three states with the module's text
 * and names, never hidden (Restoring is drawn while the session restores); `data-sf="chip"`, `data-sf-account="1"`;
 * `aria-haspopup="dialog"` except while restoring; it opens the Account dialog and never navigates; focus goes to the
 * dialog's title at EVERY opening (and when the dialog switches view at a sign-in), and back to the chip on close.
 * With no Firebase in the build it is Signed out at once. (`accountChip.frame.test.tsx` holds its geometry.)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, within } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  accountDialog, chip, chipName, freshBrowser, loadPage, makeUser, openAccountDialog, report, seedAcceptanceRecord,
  seedAdopted, seedSession, settle, signInInteractive,
} from './harness';

const U = makeUser('uid-U', 'Ember, Rem');

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); });

const title = () => accountDialog()?.querySelector('h2') ?? null;

async function closeWithX(): Promise<void> {
  await act(async () => { fireEvent.click(within(accountDialog() as HTMLElement).getByRole('button', { name: 'Close' })); });
}

describe('T7: the chip', () => {
  it('Restoring while a hinted session restores: drawn, muted "Account", aria-disabled, no popup, and a click does nothing', async () => {
    seedAdopted();
    await seedSession();
    h.auth.deliverOnSubscribe = false; // Firebase has not reported yet
    const page = await loadPage(h, '/about');
    expect(chip()).not.toBeNull();
    expect(chip().textContent).toBe('Account');
    expect(chipName()).toBe('Account, checking sign-in');
    expect(chip().getAttribute('aria-disabled')).toBe('true');
    expect(chip().hasAttribute('aria-haspopup')).toBe(false);
    expect(chip().getAttribute('data-sf')).toBe('chip');
    expect(chip().getAttribute('data-sf-account')).toBe('1');
    await act(async () => { fireEvent.click(chip()); });
    expect(accountDialog()).toBeNull();
    expect(page.path()).toBe('/about');
  });

  it('Signed out, then Signed in: module text and names, aria-haspopup, and it never navigates', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    const page = await loadPage(h, '/about');
    expect(chipName()).toBe('Sign in');
    expect(chip().textContent).toBe('Local onlySign in');
    expect(chip().getAttribute('aria-haspopup')).toBe('dialog');
    expect(chip().getAttribute('data-sf-account')).toBe('1');
    await signInInteractive(h, U);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(chip().textContent).toBe('RRem');
    expect(chip().getAttribute('aria-haspopup')).toBe('dialog');
    expect(page.path()).toBe('/about');
    // Signed in, a click opens the Account dialog and stays on the page.
    await act(async () => { fireEvent.click(within(accountDialog() as HTMLElement).getByRole('button', { name: 'Close' })); });
    await openAccountDialog(h);
    expect(accountDialog()?.querySelector('h2')?.textContent).toBe('Account');
    await settle(h);
    expect(page.path()).toBe('/about');
  });

  it('focus is on the dialog title at EVERY opening, at the switch to the signed-in view, and back on the chip at close', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await openAccountDialog(h);
    expect(document.activeElement).toBe(title());
    await closeWithX();
    expect(document.activeElement).toBe(chip());
    await openAccountDialog(h);
    expect(document.activeElement).toBe(title());
    // A sign-in from inside the dialog: it switches to its signed-in view, and focus goes to the new title.
    h.auth.nextPopup = { user: U };
    await act(async () => { fireEvent.click(within(accountDialog() as HTMLElement).getByRole('button', { name: 'Sign in with Google' })); });
    await settle(h);
    const terms = document.querySelector('[role="dialog"][aria-describedby]');
    if (terms) {
      await act(async () => { fireEvent.click(within(terms as HTMLElement).getByRole('checkbox')); });
      await act(async () => { fireEvent.click(within(terms as HTMLElement).getByRole('button', { name: 'Enable Cloud Storage' })); });
      await settle(h);
    }
    expect(title()?.textContent).toBe('Account');
    expect(document.activeElement).toBe(title());
    await closeWithX();
    await openAccountDialog(h);
    expect(document.activeElement).toBe(title());
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(accountDialog()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it('with no Firebase in the build: Signed out at once, even with a hint, and the dialog says sign-in is unavailable', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    seedAdopted();
    await seedSession();
    await loadPage(h);
    expect(chipName()).toBe('Sign in');
    const d = await openAccountDialog(h);
    expect(d.textContent).toContain("Sign-in isn't available in this build.");
    expect((within(d).getByRole('button', { name: 'Sign in with Google' }) as HTMLButtonElement).disabled).toBe(true);
    await report(h, null);
  });
});

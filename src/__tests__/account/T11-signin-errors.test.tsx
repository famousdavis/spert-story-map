// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T11, §6.3 (ACCOUNT-CONTRACT §14): one set of sign-in error words, from the module. Both places a sign-in
 * starts (the Account dialog and the invitation banner) go through the one hook (`useSignIn`), and both show
 * exactly `signInErrorMessage(code, provider)` for every code, never the raw code and never words of their own. A
 * Google popup the person closed shows nothing; a Microsoft one shows the organisation note.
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
  INVITE_KEY, TOS_KEY, acceptTermsIfAsked, chipName, freshBrowser, loadPage, makeUser, openAccountDialog, seedAdopted,
  settle, signInInteractive, tosVersion,
} from './harness';
import { plainText, signInErrorMessage, type Provider } from '../../lib/spert-account';
import { SM_WORDS } from '../../account/words';

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const CASES: [string, Provider][] = [
  ['auth/popup-blocked', 'google'],
  ['auth/network-request-failed', 'microsoft'],
  ['auth/too-many-requests', 'google'],
  ['auth/unauthorized-domain', 'google'],
  ['auth/account-exists-with-different-credential', 'microsoft'],
  ['auth/popup-closed-by-user', 'microsoft'],
  ['auth/internal-error', 'google'],
];

const expected = (code: string, provider: Provider) => plainText(signInErrorMessage(code, provider, SM_WORDS) ?? []);
const label = (p: Provider) => (p === 'google' ? 'Sign in with Google' : 'Sign in with Microsoft');

async function ready(invite: boolean): Promise<void> {
  seedAdopted();
  if (invite) sessionStorage.setItem(INVITE_KEY, 'tok-1');
  await loadPage(h);
}

async function failIn(scope: HTMLElement, code: string, provider: Provider): Promise<string | null> {
  h.auth.nextPopup = { code };
  await act(async () => { fireEvent.click(within(scope).getByRole('button', { name: label(provider) })); });
  await acceptTermsIfAsked(h); // a signed-out load removes any stored acceptance (§9.3)
  await settle(h, 2);
  return scope.querySelector('[role="alert"]')?.textContent ?? null;
}

describe('T11: the Account dialog shows the module\'s words for every code', () => {
  it.each(CASES)('%s (%s)', async (code, provider) => {
    await ready(false);
    const d = await openAccountDialog(h);
    expect(await failIn(d, code, provider)).toBe(expected(code, provider));
  });

  it('a Google popup the person closed shows nothing', async () => {
    await ready(false);
    const d = await openAccountDialog(h);
    expect(await failIn(d, 'auth/popup-closed-by-user', 'google')).toBeNull();
  });
});

describe('T11: the invitation banner shows the same words, through the same hook', () => {
  it.each(CASES)('%s (%s)', async (code, provider) => {
    await ready(true);
    const banner = document.querySelector('[data-sf="notices"]') as HTMLElement;
    expect(banner.textContent).toContain("You've been invited to a SPERT® Story Map product.");
    expect(await failIn(banner, code, provider)).toBe(expected(code, provider));
  });
});

/**
 * v0.62.1, D22 (contract §6.1; AHP blind PR review -05): a popup that closes or fails forgets the Terms tick, so the
 * next sign-in in this tab shows the Terms again. A popup that signs someone in keeps it.
 */
describe('T11: a closed or failed popup forgets the Terms tick (D22)', () => {
  const V = makeUser('uid-V', 'Vic Vale');
  const termsDialog = () => screen.queryByRole('dialog', { name: 'Enable Cloud Storage' });

  for (const how of ['closed', 'auth/network-request-failed'] as const) {
    it(`popup ${how}: the acceptance is removed, and the next person's sign-in shows the Terms`, async () => {
      seedAdopted();
      await loadPage(h);
      h.auth.nextPopup = how === 'closed' ? null : { code: how };
      const d = await openAccountDialog(h);
      await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign in with Google' })); });
      await settle(h, 2);
      const terms = termsDialog() as HTMLElement;
      await act(async () => { fireEvent.click(within(terms).getByRole('checkbox')); });
      await act(async () => { fireEvent.click(within(terms).getByRole('button', { name: 'Enable Cloud Storage' })); });
      await settle(h);
      expect(h.auth.popups).toHaveLength(1);
      expect(chipName()).toBe('Sign in');
      expect(localStorage.getItem(TOS_KEY)).toBeNull();
      h.auth.nextPopup = { user: V };
      const again = (document.querySelector('[data-sf="account"]') as HTMLElement | null) ?? (await openAccountDialog(h));
      await act(async () => { fireEvent.click(within(again).getByRole('button', { name: 'Sign in with Google' })); });
      await settle(h, 2);
      expect(termsDialog()).not.toBeNull();
      expect(h.auth.popups).toHaveLength(1); // nothing opens before the Terms are agreed
    });
  }

  it('control: a popup that signs in keeps the stored acceptance (with the record write held, so it cannot re-store it)', async () => {
    seedAdopted();
    await loadPage(h);
    h.refuseWrites = path => (path === `users/${V.uid}` ? 'hang' : null);
    await signInInteractive(h, V);
    expect(chipName()).toBe('Signed in as Vic. Open account.');
    expect(localStorage.getItem(TOS_KEY)).toBe(await tosVersion());
  });
});

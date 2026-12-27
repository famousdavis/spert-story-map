// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * The December 31, 2026 editions, through the real app and the rules-faithful Firestore stand-in: who is asked to accept
 * the Terms again when the version moves, with the shared `users/{uid}` record seeded first. The version strings are
 * written out on purpose: importing TOS_VERSION would make every case pass whatever the constant said.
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
  HINT_KEY, TOS_KEY, acceptTermsIfAsked, chipName, freshBrowser, loadPage, makeUser, openAccountDialog, seedAccountProduct,
  seedAdopted, sessionHeldBy, settle,
} from './harness';

const OLD = '10-26-2026';
const CURRENT = '12-31-2026';
const A = makeUser('uid-A', 'Ana Ash');
const RECORD = `users/${A.uid}`;
const SIGNED_IN = 'Signed in as Ana. Open account.';
const TERMS =
  'You were signed out because the Terms of Service or Privacy Policy changed. Sign in again to review them. Your products in your account are safe.';

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The shared record as another app of the suite wrote it. Returns the stored document, to compare with later. */
function seedRecord(version: string): Record<string, unknown> {
  h.fs.seed(RECORD, {
    tosVersion: version, privacyPolicyVersion: version, appId: 'spert-scheduler', authProvider: 'microsoft.com', acceptedAt: 'seeded',
  });
  return structuredClone(h.fs.docs.get(RECORD)) as Record<string, unknown>;
}

/** This browser's session restored: the hint, the acceptance it stored before this release, and A held by Firebase. */
async function restore(): Promise<void> {
  seedAdopted();
  seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
  localStorage.setItem(HINT_KEY, '1');
  localStorage.setItem(TOS_KEY, OLD);
  sessionHeldBy(h, A);
  await loadPage(h);
}

const termsDialog = () => screen.queryByRole('dialog', { name: 'Enable Cloud Storage' });
const termsNotice = () => screen.queryByText(TERMS, { exact: false });

/** Presses "Sign in with Google" and stops there, before any Terms dialog is answered. */
async function pressSignIn(): Promise<void> {
  h.auth.nextPopup = { user: A };
  const d = await openAccountDialog(h);
  await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign in with Google' })); });
  await settle(h, 2);
}

describe('T16: the Terms version moves to 12-31-2026', () => {
  it("a person whose record holds '10-26-2026' is asked again, and accepting records '12-31-2026'", async () => {
    seedRecord(OLD);
    await restore();
    expect(chipName()).toBe('Sign in');
    expect(termsNotice()).not.toBeNull();
    expect(h.fs.writesTo(RECORD)).toEqual([]); // signed out, nothing recorded for them

    await pressSignIn();
    expect(termsDialog()).not.toBeNull();
    await acceptTermsIfAsked(h);
    await settle(h);
    expect(chipName()).toBe(SIGNED_IN);
    expect(h.fs.docs.get(RECORD)).toMatchObject({ tosVersion: CURRENT, privacyPolicyVersion: CURRENT, appId: 'spert-scheduler' });
    expect(localStorage.getItem(TOS_KEY)).toBe(CURRENT);
  });

  it("a person who already accepted '12-31-2026' in another app is not asked again, and that record is not overwritten", async () => {
    const before = seedRecord(CURRENT);
    await restore();
    expect(chipName()).toBe(SIGNED_IN);
    expect(termsNotice()).toBeNull();
    expect(termsDialog()).toBeNull();
    expect(h.fs.writesTo(RECORD)).toEqual([]);
    expect(h.fs.docs.get(RECORD)).toEqual(before);
    expect(localStorage.getItem(TOS_KEY)).toBe(CURRENT);
  });

  it("signing in here after accepting '12-31-2026' in another app leaves that record as it is", async () => {
    const before = seedRecord(CURRENT);
    seedAdopted();
    await loadPage(h);
    await pressSignIn();
    // The dialog opens before the popup, so before the app can know who is signing in: this browser holds no acceptance.
    expect(termsDialog()).not.toBeNull();
    await acceptTermsIfAsked(h);
    await settle(h);
    expect(chipName()).toBe(SIGNED_IN);
    expect(h.fs.writesTo(RECORD)).toEqual([]);
    expect(h.fs.docs.get(RECORD)).toEqual(before);
  });
});

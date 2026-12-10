// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T6b, `spert/setup-failed` (ACCOUNT-CONTRACT §6.3; BUILD-SPEC §4): an interactive sign-in whose `users/{uid}`
 * acceptance write is refused. The person STAYS signed in; the module's setup-failed words show; `tosPending` stays;
 * the write is retried after the next settle, UNAWAITED: the settle does not wait for it (a write that never settles
 * still lets the next load settle signed in). When the retry lands, `tosPending` goes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  TOS_PENDING_KEY, accountDialog, chipName, freshBrowser, loadPage, makeUser, openAccountDialog, seedAccountProduct,
  seedAdopted, sessionHeldBy, signInInteractive, tileNames, tosVersion,
} from './harness';

const U = makeUser('uid-U');
const SETUP_FAILED = "Signed in, but your agreement to the Terms couldn't be recorded. SPERT® Story Map will try again next time.";

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const usersWrites = () => h.fs.writesTo(`users/${U.uid}`);

describe('T6b: the acceptance record cannot be written', () => {
  it('stays signed in, shows the setup-failed words, keeps tosPending, and retries after the next settle', async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-1', 'In the account', U.uid);
    h.refuseWrites = path => (path === `users/${U.uid}` ? 'permission-denied' : null);
    await loadPage(h);
    await signInInteractive(h, U);

    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(tileNames()).toEqual(['In the account']);
    expect(accountDialog()?.querySelector('[role="alert"]')?.textContent).toBe(SETUP_FAILED);
    const pending = JSON.parse(localStorage.getItem(TOS_PENDING_KEY) ?? 'null');
    expect(pending).toEqual({ uid: U.uid, version: await tosVersion() });
    expect(usersWrites().map(w => w.outcome)).toEqual(['denied']);

    // The next load: the retry never settles, and the settle does not wait for it.
    h.refuseWrites = path => (path === `users/${U.uid}` ? 'hang' : null);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(tileNames()).toEqual(['In the account']);
    expect(localStorage.getItem(TOS_PENDING_KEY)).not.toBeNull();

    // And the load after: the retry lands, and tosPending goes.
    h.refuseWrites = null;
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(h.fs.docs.get(`users/${U.uid}`)?.tosVersion).toBe(await tosVersion());
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
    await openAccountDialog(h);
    expect(accountDialog()?.querySelector('[role="alert"]')).toBeNull();
  });
});

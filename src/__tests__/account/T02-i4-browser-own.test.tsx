// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T2, I4 (ACCOUNT-CONTRACT §14): signing in, signing out and restoring never change this browser's own items,
 * settings or per-item preferences, nor a held store. On a POST-adoption state (both phases done: the boot marker and
 * the legacy-key marker), seeded with v0.61.0's own model keys (F1: products, index, `rp:local:preferences` with order,
 * colour, archive and attribution, the workspace token, theme, first run, map hint) and a held `rp:{U}` store (F5:
 * v0.56.0's own products, index and U's settings with attribution): sign in, sign out, sign in, sign out, then restore
 * by a reload with a live session. Every key is byte-equal at the end, except the ones named in the contract (the
 * stored acceptance and its pending write, the hint, upload records, D10's marker, dismissals, Connect AI's records
 * and consent).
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
  sessionHeldBy, signInInteractive, snapshotStorage, tileNames,
} from './harness';
import { fixture } from '../fixtures/acct26/load';

const U = makeUser('uid-U', 'Test Student');

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The keys the contract lets change (T2's named exclusions), by exact name or prefix. */
const EXCLUDED = [
  'local:spert_tos_accepted_version', 'local:spert_acct:tosPending', 'local:spert_acct:hint', 'local:spert_acct:oldMode',
  'local:spert_acct:upload:', 'local:spert_acct:dismissed:', 'local:spert_ai_session:', 'local:spert_ai_consent',
];
const kept = (snap: Record<string, string>) =>
  Object.fromEntries(Object.entries(snap).filter(([k]) => !EXCLUDED.some(x => k === x || (x.endsWith(':') && k.startsWith(x)))));

function seedPostAdoption(): void {
  seedAdopted();
  for (const [k, v] of Object.entries(fixture('F1').localStorage)) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(fixture('F5').localStorage)) if (k.startsWith('rp:uid-U:')) localStorage.setItem(k, v);
  // Both settings stores carry an export name and identifier, so a sign-out that wipes either one shows.
  const add = (key: string, extra: Record<string, unknown>) =>
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), ...extra }));
  add('rp:local:preferences', { exportName: 'Browser Person', exportId: 'B-1' });
  add('rp:uid-U:preferences', { exportName: 'Held Person', exportId: 'U-1' });
}

describe('T2 (I4): the browser\'s own keys and the held store survive sign-in, sign-out and restore', () => {
  it('sign in, out, in, out, then a restore: every key byte-equal except the named exclusions', async () => {
    seedPostAdoption();
    seedAccountProduct(h, 'acct-1', 'In the account', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    const before = snapshotStorage();
    expect(Object.keys(before).filter(k => k.startsWith('local:rp:uid-U:')).length).toBe(4); // control: held store seeded

    await loadPage(h);
    expect(tileNames()).toEqual(['Browser Alpha']); // Beta is archived in F1
    await signInInteractive(h, U);
    expect(tileNames()).toEqual(['In the account']);
    await pressSignOut(h);
    expect(chipName()).toBe('Sign in');
    await signInInteractive(h, U);
    expect(chipName()).toBe('Signed in as Test. Open account.');
    await pressSignOut(h);
    expect(chipName()).toBe('Sign in');

    // A restore: a session lives here again, and the page loads with Firebase holding it.
    await signInInteractive(h, U);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Test. Open account.');
    expect(tileNames()).toEqual(['In the account']);

    expect(kept(snapshotStorage())).toEqual(kept(before));
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 S/A: Export Attribution and the caution switch (ACCOUNT-CONTRACT §11.2; D19.3 as widened, 2026-12-06).
 *  - Signed in, the Settings dialog's Export Attribution reads and writes the ACCOUNT's settings
 *    (`spertstorymap_settings/{U}`); signed out, `rp:local:preferences`.
 *  - Nothing is copied at a sign-in or a sign-out, in either direction; U's held `rp:{U}:preferences` name is never
 *    shown signed in and never sent without a tick.
 *  - D19.3: when a person who has held settings (`rp:{U}:preferences`) ticks ANY move, each of the account's export
 *    name and identifier that is EMPTY is filled from those held settings; never replaced; never from
 *    `rp:local:preferences` or another person's held settings.
 *  - The local-storage caution switch is a browser setting in every state: read from and written to
 *    `rp:local:preferences`, never the account's settings.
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
  SETTINGS, freshBrowser, loadPage, makeUser, pressSignOut, seedAcceptanceRecord, seedAdopted, seedBrowserProduct,
  settle, signInInteractive, uploadDialog,
} from './harness';

const U = makeUser('uid-U');
const V = makeUser('uid-V');
const LOCAL_PREFS = 'rp:local:preferences';

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const account = () => h.fs.docs.get(`${SETTINGS}/${U.uid}`) ?? {};
const localPrefs = () => JSON.parse(localStorage.getItem(LOCAL_PREFS) ?? '{}');

async function openSettings(): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Settings' })); });
  await settle(h, 2);
  return screen.getByRole('dialog', { name: 'Settings' });
}
const field = (d: HTMLElement, name: string) => d.querySelector(`input[name="${name}"]`) as HTMLInputElement;
async function closeSettings(): Promise<void> {
  await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
  await act(async () => { await new Promise(r => setTimeout(r, 250)); }); // the preferences debounce (200 ms)
  await settle(h);
}

/** Browser and held attribution, and (optionally) the account's settings. */
function seedAttribution(accountSettings: Record<string, unknown> | null): void {
  seedAdopted();
  localStorage.setItem(LOCAL_PREFS, JSON.stringify({ exportName: 'Browser Person', exportId: 'B-1' }));
  localStorage.setItem(`rp:${U.uid}:preferences`, JSON.stringify({ exportName: 'Held U', exportId: 'U-held' }));
  if (accountSettings) h.fs.seed(`${SETTINGS}/${U.uid}`, accountSettings);
}

async function moveTicked(names: string[]): Promise<void> {
  if (!uploadDialog()) {
    const line = document.querySelector('[data-account-notice="candidates"]') as HTMLElement;
    await act(async () => { fireEvent.click(within(line).getByRole('button', { name: 'Review…' })); });
    await settle(h, 2);
  }
  const d = uploadDialog() as HTMLElement;
  for (const n of names) await act(async () => { fireEvent.click(within(d).getByLabelText(n, { exact: false })); });
  await act(async () => { fireEvent.click(within(d).getByRole('button', { name: /^Move/ })); });
  await settle(h);
}

describe('S/A: where Export Attribution lives', () => {
  it("signed in: the account's settings, read and written; rp:local untouched; the held name never shown", async () => {
    seedAttribution({ exportName: 'Account Person', exportId: 'A-1' });
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    let d = await openSettings();
    expect(field(d, 'exportName').value).toBe('Account Person');
    await act(async () => { fireEvent.change(field(d, 'exportName'), { target: { value: 'Account Edited' } }); });
    await closeSettings();
    expect(account().exportName).toBe('Account Edited');
    expect(localPrefs().exportName).toBe('Browser Person');

    await pressSignOut(h);
    d = await openSettings();
    expect(field(d, 'exportName').value).toBe('Browser Person');
    await act(async () => { fireEvent.change(field(d, 'exportId'), { target: { value: 'B-2' } }); });
    await closeSettings();
    expect(localPrefs().exportId).toBe('B-2');
    expect(account().exportId).toBe('A-1');
  });

  it('nothing is copied at a sign-in or a sign-out; an empty account shows empty, never the held name', async () => {
    seedAttribution(null);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    const d = await openSettings();
    expect(field(d, 'exportName').value).toBe('');
    await closeSettings();
    expect(account().exportName).toBeUndefined();
    expect(account().exportId).toBeUndefined();
    await pressSignOut(h);
    expect(localPrefs()).toMatchObject({ exportName: 'Browser Person', exportId: 'B-1' });
    expect(JSON.parse(localStorage.getItem(`rp:${U.uid}:preferences`) ?? '{}')).toMatchObject({ exportName: 'Held U', exportId: 'U-held' });
  });
});

describe('S/A: D19.3, a ticked move fills an EMPTY account attribution from this person’s held settings', () => {
  it('a move of an rp:local product by a person with held settings fills both empty fields', async () => {
    seedAttribution({});
    seedBrowserProduct('b1', 'B1 browser');
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    expect(account().exportName).toBeUndefined(); // nothing without a tick
    await moveTicked(['B1 browser']);
    expect(account()).toMatchObject({ exportName: 'Held U', exportId: 'U-held' });
  });

  it('never replaces a value already in the account', async () => {
    seedAttribution({ exportName: 'Account Person' });
    seedBrowserProduct('b1', 'B1 browser');
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    await moveTicked(['B1 browser']);
    expect(account()).toMatchObject({ exportName: 'Account Person', exportId: 'U-held' });
  });

  it("never from rp:local:preferences, and never from another person's held settings", async () => {
    seedAdopted();
    localStorage.setItem(LOCAL_PREFS, JSON.stringify({ exportName: 'Browser Person', exportId: 'B-1' }));
    localStorage.setItem(`rp:${V.uid}:preferences`, JSON.stringify({ exportName: 'Held V', exportId: 'V-held' }));
    seedBrowserProduct('b1', 'B1 browser');
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    await moveTicked(['B1 browser']);
    expect(h.fs.docs.get(`${SETTINGS}/${U.uid}`)?.projectOrder).toBeDefined(); // the move's settings write happened
    expect(account().exportName).toBeUndefined();
    expect(account().exportId).toBeUndefined();
  });
});

describe('S/A: the caution switch is a browser setting in every state', () => {
  it('signed in, toggling it writes rp:local:preferences, never the account', async () => {
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    const d = await openSettings();
    const sw = within(d).getByRole('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await act(async () => { fireEvent.click(sw); });
    await closeSettings();
    expect(localPrefs().suppressLocalStorageWarning).toBe(true);
    expect('suppressLocalStorageWarning' in account()).toBe(false);
    await pressSignOut(h);
    const d2 = await openSettings();
    expect(within(d2).getByRole('switch').getAttribute('aria-checked')).toBe('false');
  });
});

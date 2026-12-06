// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
//
// This browser's own products under the account contract (v0.62.0; was R71's "one Local store per
// browser", v0.56.1). Signed out, the app shows this browser's products (rp:local); signed in, the
// account's; signing in and out never changes this browser's products or settings (I4), and a
// signed-in person's products an earlier version kept in rp:{uid} are held for that account: never
// shown signed out (I2) and never moved by sign-in (the fold is gone, D18.2). The real App,
// AuthProvider, StorageProvider, AccountProvider and local driver; only Firebase is replaced
// (fixtures/termsSignOutFirebase.ts). Each test is a fresh page.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { FirebaseStub } from './fixtures/termsSignOutFirebase';

const S = vi.hoisted(() => ({}) as FirebaseStub);
vi.mock('firebase/auth', async () => (await import('./fixtures/termsSignOutFirebase')).authModule(S));
vi.mock('firebase/firestore', async () => (await import('./fixtures/termsSignOutFirebase')).firestoreModule(S));
vi.mock('../lib/firebase', async () => (await import('./fixtures/termsSignOutFirebase')).firebaseModule);
vi.mock('../lib/callables', async () => (await import('./fixtures/termsSignOutFirebase')).callablesModule);

import { resetStub, emit } from './fixtures/termsSignOutFirebase';
import { fresh, keepIn, load, names, settle, until, user, warmUp } from './fixtures/termsSignOutPage';
import { TOS_VERSION } from '../lib/tosConstants';

const HINT = 'spert_acct:hint';

beforeAll(warmUp, 60_000);
beforeEach(() => {
  resetStub(S);
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function signOutByButton(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /Signed in as/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
  await settle(S);
  await until(() => S.current === null, 'the sign-out');
}

describe('this browser\'s products and the account (I2, I4)', { timeout: 20_000 }, () => {
  it('signed out shows this browser\'s products; signed in, the account\'s; signed out again, this browser\'s, unchanged', async () => {
    fresh('local', TOS_VERSION);
    await keepIn('local', 'Mine here');
    const { createNewProduct } = await import('../lib/storage');
    S.cloud = [{ ...createNewProduct('In the account'), owner: 'u1', members: { u1: 'owner' } }];
    S.record = TOS_VERSION;
    await load(S);
    await settle(S);
    await until(() => screen.queryByText('Mine here') !== null, 'the browser list');

    await act(async () => { emit(S, user('u1')); });
    await settle(S);
    await until(() => screen.queryByText('In the account') !== null, 'the account list');
    expect(screen.queryByText('Mine here')).toBeNull();

    await signOutByButton();
    await until(() => screen.queryByText('Mine here') !== null, 'the browser list again');
    expect(screen.queryByText('In the account')).toBeNull();
    expect(names('local')).toEqual(['Mine here']);
  });

  it('a product made signed in goes to the account, never to this browser\'s store (§3.1)', async () => {
    fresh('local', TOS_VERSION);
    localStorage.setItem(HINT, '1');
    S.record = TOS_VERSION;
    S.current = user('u2');
    const page = await load(S);
    await settle(S);
    await until(() => page.driver()?.mode === 'cloud', 'the account driver');
    const { createNewProduct } = await import('../lib/storage');
    await page.driver()?.createProduct(createNewProduct('Made signed in'));
    expect(S.log.some(e => e.startsWith('setDoc spertstorymap_projects/'))).toBe(true);
    expect(names('local')).toEqual([]);
  });

  it('a signed-in person\'s products an earlier version kept in rp:{uid} stay where they are: never shown signed out, never moved at sign-in', async () => {
    fresh('local', TOS_VERSION);
    const held = await keepIn('u3', 'Made signed in, v0.55');
    await keepIn('local', 'Signed-out work');
    S.record = TOS_VERSION;
    await load(S);
    await settle(S);
    await until(() => screen.queryByText('Signed-out work') !== null, 'the browser list');
    expect(screen.queryByText('Made signed in, v0.55')).toBeNull();

    await act(async () => { emit(S, user('u3')); });
    await settle(S);
    expect(localStorage.getItem(`rp:u3:product_${held.id}`)).not.toBeNull();
    expect(localStorage.getItem(`rp:local:product_${held.id}`)).toBeNull();
    expect(names('local')).toEqual(['Signed-out work']);
  });

  it('no hint: a browser product page shows at once, while Firebase\'s user waits for the Terms check (§9.1, I10)', async () => {
    fresh('local', null);
    const p = await keepIn('local', 'Stay Here');
    S.record = TOS_VERSION;
    S.current = user('u6');
    S.termsGate = new Promise<void>(() => {}); // the check never finishes here
    await load(S, `/product/${p.id}`);
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    expect(screen.queryAllByText('Stay Here').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy(); // the chip: signed out until settled
  });

  it('with the hint: the chip restores and the body waits; this browser\'s products are never shown first (I10)', async () => {
    fresh('local', TOS_VERSION);
    localStorage.setItem(HINT, '1');
    await keepIn('local', 'Not yet');
    S.current = user('u7');
    S.record = TOS_VERSION;
    S.termsGate = new Promise<void>(() => {});
    localStorage.removeItem('spert_tos_accepted_version'); // so the check reads, and waits
    await load(S);
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    expect(screen.getByRole('button', { name: 'Account, checking sign-in' })).toBeTruthy();
    expect(screen.queryByText('Not yet')).toBeNull();
    expect(screen.queryByText('Loading products...')).not.toBeNull();
  });
});

describe('Export All', { timeout: 20_000 }, () => {
  it('signed out asks first, naming the export name and identifier it stamps', async () => {
    fresh('local', null);
    await keepIn('local', 'One');
    await keepIn('local', 'Two');
    localStorage.setItem('rp:local:preferences', JSON.stringify({ exportName: 'Ana', exportId: 'A-1' }));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await load(S);
    await settle(S);
    fireEvent.click(await screen.findByRole('button', { name: 'Export all products as JSON' }));
    const message = 'The file will hold all 2 products stored in this browser, including any made by other people who use it. Each will be stamped with the export name “Ana” and the identifier “A-1”.';
    await until(() => screen.queryByText(message) !== null, 'the confirm');
    expect(click).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Export All' })); });
    await until(() => click.mock.calls.length === 1, 'the download');
  });

  it('signed in downloads at once, with no confirm', async () => {
    fresh('local', TOS_VERSION);
    localStorage.setItem(HINT, '1');
    const { createNewProduct } = await import('../lib/storage');
    S.cloud = [{ ...createNewProduct('In the account'), owner: 'c22', members: { c22: 'owner' } }];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    S.record = TOS_VERSION;
    S.current = user('c22');
    await load(S);
    await settle(S);
    await until(() => screen.queryByText('In the account') !== null, 'the account product');
    fireEvent.click(screen.getByRole('button', { name: 'Export all products as JSON' }));
    await until(() => click.mock.calls.length === 1, 'the download', 2000);
    expect(screen.queryByText(/^The file will hold/)).toBeNull();
  });
});

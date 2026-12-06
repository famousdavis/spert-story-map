// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
//
// A Terms sign-out (v0.62.0, ACCOUNT-CONTRACT §8.2, §9.1; replaces termsSignOutNotice and
// termsSignOutStores, v0.55.16): an out-of-date or missing acceptance record signs the person out,
// says why in the account module's words with "Got it", and keeps everything this browser holds
// (I4); a Terms read that FAILS lets the person through with no notice (O8: Story Map failed closed
// before). Real App, AuthProvider, StorageProvider, AccountProvider and local driver; only Firebase
// is replaced (fixtures/termsSignOutFirebase.ts).

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { FirebaseStub } from './fixtures/termsSignOutFirebase';

const S = vi.hoisted(() => ({}) as FirebaseStub);
vi.mock('firebase/auth', async () => (await import('./fixtures/termsSignOutFirebase')).authModule(S));
vi.mock('firebase/firestore', async () => (await import('./fixtures/termsSignOutFirebase')).firestoreModule(S));
vi.mock('../lib/firebase', async () => (await import('./fixtures/termsSignOutFirebase')).firebaseModule);
vi.mock('../lib/callables', async () => (await import('./fixtures/termsSignOutFirebase')).callablesModule);

import { emit, resetStub } from './fixtures/termsSignOutFirebase';
import {
  NOTICE, OLD_EDITION, TOS_KEY, exportName, load, names, productName, seed, settle, until, user, warmUp, type Seeded,
} from './fixtures/termsSignOutPage';
import { TOS_VERSION } from '../lib/tosConstants';

const HINT = 'spert_acct:hint';
const INVITE = 'spert_invite_token';

beforeAll(warmUp, 60_000);

beforeEach(() => {
  resetStub(S);
  vi.resetModules();
  sessionStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const notice = () => screen.queryByText(NOTICE);

function expectBothStoresKept(uid: string) {
  expect(names('local')).toEqual(['Signed-out Alpha', 'Signed-out Beta']);
  expect(exportName('local')).toBe('Signed-out person');
  expect(names(uid)).toEqual(['Made signed in']);
  expect(exportName(uid)).toBe('Signed-in person');
}

/** A load with an out-of-date acceptance and record, restored with the hint; returns once the sign-out has run. */
async function termsSignOut(uid: string, at: (ids: Seeded) => string = () => '/') {
  const ids = await seed(uid, 'cloud', OLD_EDITION);
  localStorage.setItem(HINT, '1');
  S.record = OLD_EDITION;
  S.current = user(uid);
  await load(S, at(ids));
  await settle(S);
  expect(S.current).toBeNull();
  return ids;
}

describe('a Terms sign-out (§8.2)', { timeout: 20_000 }, () => {
  it('signs out, shows the notice in the module\'s words, and keeps both stores (I4, I3)', async () => {
    await termsSignOut('t1');
    expect(S.log).toContain('signOut');
    expect(notice()).not.toBeNull();
    expectBothStoresKept('t1');
    // The hint and the stored acceptance go (I8); this browser's products show signed out.
    expect(localStorage.getItem(HINT)).toBeNull();
    expect(localStorage.getItem(TOS_KEY)).toBeNull();
    await until(() => screen.queryByText('Signed-out Alpha') !== null, 'the browser list');
    expect(screen.queryByText('Made signed in')).toBeNull(); // held for its account, never shown signed out (I2)
  });

  it('from a product page: goes to the Products page, with the notice', async () => {
    await termsSignOut('t2', ids => `/product/${ids.localId}/structure`);
    expect(notice()).not.toBeNull();
    await until(() => screen.queryByRole('heading', { level: 1, name: 'Products' }) !== null, 'the Products page');
  });

  it('keeps the invitation token (§10)', async () => {
    sessionStorage.setItem(INVITE, 'tok');
    await termsSignOut('t3');
    expect(sessionStorage.getItem(INVITE)).toBe('tok');
  });

  it('"Got it" dismisses it', async () => {
    await termsSignOut('t4');
    const box = notice()?.closest('.sf-notice');
    if (!(box instanceof HTMLElement)) throw new Error('no notice');
    fireEvent.click(within(box).getByRole('button', { name: 'Got it' }));
    expect(notice()).toBeNull();
  });

  it('goes at the next sign-in, and at a reload', async () => {
    await termsSignOut('t5');
    localStorage.setItem(TOS_KEY, TOS_VERSION); // what the Terms dialog does before the popup
    S.record = TOS_VERSION;
    await act(async () => { emit(S, user('t5')); });
    await settle(S);
    expect(screen.getByRole('button', { name: /Signed in as/ })).not.toBeNull();
    expect(notice()).toBeNull();

    await termsSignOut('t6');
    vi.resetModules();
    S.current = null;
    await load(S);
    await settle(S);
    expect(notice()).toBeNull();
  });

  it('a missing record with this uid\'s pending acceptance write is NOT a Terms change (K6): let through', async () => {
    await seed('t7', 'cloud', null);
    localStorage.setItem('spert_acct:tosPending', JSON.stringify({ uid: 't7', version: TOS_VERSION }));
    S.record = null;
    S.current = user('t7');
    await load(S);
    await settle(S);
    expect(S.current).not.toBeNull();
    expect(notice()).toBeNull();
    expect(screen.getByRole('button', { name: /Signed in as/ })).not.toBeNull();
  });
});

describe('a Terms read that fails (O8)', { timeout: 20_000 }, () => {
  it('lets the person through with no notice, and keeps both stores', async () => {
    await seed('r1', 'cloud', OLD_EDITION);
    S.readFails = true;
    S.current = user('r1');
    await load(S);
    await settle(S);
    expect(S.log).toContain('read users/r1');
    expect(S.log).not.toContain('signOut');
    expect(S.current).not.toBeNull();
    expect(notice()).toBeNull();
    expect(screen.getByRole('button', { name: /Signed in as/ })).not.toBeNull();
    expectBothStoresKept('r1');
  });
});

describe('the Sign out button (§8.1)', { timeout: 20_000 }, () => {
  it('never shows the Terms notice, and keeps both stores and both export names', async () => {
    await seed('b1', 'cloud', TOS_VERSION);
    S.record = TOS_VERSION;
    S.current = user('b1');
    await load(S);
    await settle(S);
    fireEvent.click(screen.getByRole('button', { name: /Signed in as/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await settle(S);
    await until(() => S.current === null, 'the sign-out');
    expect(notice()).toBeNull();
    expectBothStoresKept('b1');
  });
});

describe('becoming signed in while a browser product is open (§6.2, I12)', { timeout: 20_000 }, () => {
  it('a late settle with no hint: the product shows at once; its waiting edit goes to the BROWSER store, then the Products page', async () => {
    const ids = await seed('l1', 'cloud', TOS_VERSION);
    localStorage.removeItem(TOS_KEY); // so the check reads the record
    S.record = TOS_VERSION;
    S.current = user('l1');
    let release = () => {};
    S.termsGate = new Promise<void>(r => { release = r; }); // the Terms read waits: not yet settled
    const page = await load(S, `/product/${ids.localId}/structure`);
    await until(() => page.driver() !== null, 'the browser driver while the check waits');
    const driver = page.driver();
    if (!driver) throw new Error('no driver');
    expect(driver.mode).toBe('local');
    await until(() => screen.queryAllByText('Signed-out Alpha').length > 0, 'the browser product');

    const storage = await import('../lib/storage');
    const product = storage.loadProduct(ids.localId);
    if (!product) throw new Error('seeded product missing');
    // Hold the 200 ms save: only a flush writes it (§6.2 step 1, and the product page's own flush as it leaves).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await driver.saveProduct({ ...product, name: 'Signed-out Alpha (edited)' });
    expect(productName('local', ids.localId)).toBe('Signed-out Alpha');
    release();
    // Turn the event loop (fake timers hold only setTimeout) until the page has left the product: the settle awaits
    // that navigation, so awaiting the auth handler inside one act scope would wait for a render it holds back.
    for (let i = 0; i < 200 && screen.queryByRole('heading', { level: 1, name: 'Products' }) === null; i++) {
      await act(async () => { await new Promise(r => setImmediate(r)); });
    }
    vi.useRealTimers();
    await settle(S);

    expect(productName('local', ids.localId)).toBe('Signed-out Alpha (edited)');
    expect(S.log.some(e => e.includes(ids.localId))).toBe(false); // never sent to the account (I12)
    await until(() => screen.queryByRole('heading', { level: 1, name: 'Products' }) !== null, 'the Products page');
  });
});

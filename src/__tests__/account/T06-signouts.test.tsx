// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T6, §8 (ACCOUNT-CONTRACT §14; K6, O8, C-08, L-06): the four paths, and the Terms check that decides one.
 *  - By choice: signed out and announced, and no "signed out elsewhere" notice, even when Firebase reports it twice.
 *  - Started by the app (§8.2): a changed Terms record signs out with the Terms notice; NOT when this browser holds a
 *    pending acceptance write `{uid: this person, version: current}`; a pending write of an OLDER version is no pass
 *    (the check reads, and no write records the newer version); boot's `'*'` is never a pass.
 *  - A change of person (§6.2): no notice; the second person is signed in with the hint and THEIR acceptance in place
 *    (tested with their acceptance write still pending); the first person's unsent edit is held for the first person
 *    only, and never sent under the second person's session; the first person's invite token is dropped.
 *  - Not started here (§8.3): the notice; the invite token kept.
 *  - A cold load never shows a notice. A Terms read that FAILS lets the person through with no notice (O8).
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
  HINT_KEY, INVITE_KEY, PROJECTS, TOS_KEY, TOS_PENDING_KEY, chipName, freshBrowser, loadPage, makeUser, pressSignOut,
  renameOpenProduct, report, seedAcceptanceRecord, seedAccountProduct, seedAdopted, seedBrowserProduct, seedSession,
  sessionHeldBy, settle, signInInteractive, tileNames, tosVersion, unreachableBody,
} from './harness';
import { holdReads } from '../fakes/accountFirebase';

const A = makeUser('uid-A', 'Ana Ash');
const B = makeUser('uid-B', 'Ben Birch');
const ELSEWHERE = 'You were signed out. Sign in again to see the products in your account.';
const TERMS =
  'You were signed out because the Terms of Service or Privacy Policy changed. Sign in again to review them. Your products in your account are safe.';
const ANNOUNCED = 'Signed out. Showing the products saved in this browser.';

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const notice = (text: string) => screen.queryByText(text, { exact: false });

async function signedIn(u = A): Promise<void> {
  seedAdopted();
  seedBrowserProduct('b1', 'Browser one');
  seedAccountProduct(h, 'acct-a', 'Ana product', A.uid, { [B.uid]: 'editor' });
  await seedAcceptanceRecord(h, A.uid);
  await seedAcceptanceRecord(h, B.uid);
  await loadPage(h);
  await signInInteractive(h, u);
  expect(chipName()).toBe(`Signed in as ${u.displayName.split(' ')[0]}. Open account.`);
}

/** A restore with the hint, an acceptance stored as `stored`, and users/{A} as `record` (null: no record). */
async function restoreWith(stored: string | null, record: string | null, pending: string | null = null): Promise<void> {
  seedAdopted();
  seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
  if (record) await seedAcceptanceRecord(h, A.uid, record);
  localStorage.setItem(HINT_KEY, '1');
  if (stored) localStorage.setItem(TOS_KEY, stored);
  if (pending) localStorage.setItem(TOS_PENDING_KEY, pending);
  sessionHeldBy(h, A);
  await loadPage(h);
}

describe('T6: by choice', () => {
  it('signed out and announced; no §8.3 notice, even when Firebase reports the sign-out twice', async () => {
    await signedIn();
    await pressSignOut(h);
    await report(h, null);
    expect(chipName()).toBe('Sign in');
    expect(notice(ELSEWHERE)).toBeNull();
    expect(document.body.textContent).toContain(ANNOUNCED);
  });
});

describe('T6: started by the app (§8.2) and the Terms check (K6, O8)', () => {
  it('an out-of-date record at a restore: signed out with the Terms notice', async () => {
    await restoreWith('01-01-2020', '01-01-2020');
    expect(chipName()).toBe('Sign in');
    expect(notice(TERMS)).not.toBeNull();
    const n = document.querySelector('[data-account-notice="terms"]') as HTMLElement;
    expect(within(n).getByRole('button', { name: 'Got it' })).toBeTruthy();
  });

  it('…but not when this browser holds a pending acceptance write of the current version for this person', async () => {
    const v = await tosVersion();
    await restoreWith(null, null, JSON.stringify({ uid: A.uid, version: v }));
    expect(chipName()).toBe('Signed in as Ana. Open account.');
    expect(notice(TERMS)).toBeNull();
  });

  it('a pending write of an OLDER version is no pass: the check reads, signs out, and records nothing newer', async () => {
    await restoreWith(null, null, JSON.stringify({ uid: A.uid, version: '01-01-2020' }));
    expect(chipName()).toBe('Sign in');
    expect(notice(TERMS)).not.toBeNull();
    expect(h.fs.writesTo(`users/${A.uid}`)).toEqual([]);
  });

  it("boot's '*' is never a pass: with no current acceptance stored, a missing record still signs out", async () => {
    await restoreWith(null, null, '*');
    expect(chipName()).toBe('Sign in');
    expect(notice(TERMS)).not.toBeNull();
  });

  it('O8: a Terms read that FAILS lets the person through, with no notice (checked again next load)', async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
    await seedAcceptanceRecord(h, A.uid, '01-01-2020');
    localStorage.setItem(HINT_KEY, '1');
    localStorage.setItem(TOS_KEY, '01-01-2020');
    sessionHeldBy(h, A);
    h.fs.failNext('unavailable', 'read'); // the users/{uid} read is the first read of the load
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Ana. Open account.');
    expect(notice(TERMS)).toBeNull();
  });
});

describe('T6: a change of person (§6.2)', () => {
  it("no notice; B signed in with the hint and B's acceptance (B's write pending); A's unsent edit held for A only, never sent as B", async () => {
    await signedIn(A);
    // A edits the shared product; the save is still waiting out its debounce when B arrives.
    await loadPage(h, '/product/acct-a/settings');
    await report(h, A);
    await renameOpenProduct(h, 'Ana product, edited by Ana', false);
    // B signed in in another tab, which cached B's acceptance and left B's record write pending: B has no record
    // yet, and the write does not land here either (the one state in which running step 4 would show).
    const v = await tosVersion();
    localStorage.setItem(TOS_PENDING_KEY, JSON.stringify({ uid: B.uid, version: v }));
    h.fs.docs.delete(`users/${B.uid}`);
    h.refuseWrites = path => (path === `users/${B.uid}` ? 'hang' : null);
    h.callableGate = new Promise(() => {}); // B's invitation claim is still on its way: only the account drops A's token
    sessionStorage.setItem(INVITE_KEY, 'tok-ana'); // A's invitation link, still in this tab
    h.fs.writeLog.length = 0;
    await report(h, B);

    expect(notice(ELSEWHERE)).toBeNull();
    expect(notice(TERMS)).toBeNull();
    expect(chipName()).toBe('Signed in as Ben. Open account.');
    expect(localStorage.getItem(HINT_KEY)).toBe('1');
    expect(localStorage.getItem(TOS_KEY)).toBe(v);
    const held = Object.keys(localStorage).filter(k => k.startsWith('spert_acct:unsent:'));
    expect(held).toHaveLength(1);
    expect(held[0]?.startsWith(`spert_acct:unsent:${A.uid}:`)).toBe(true);
    expect(JSON.parse(localStorage.getItem(held[0] ?? '') ?? '{}').product.name).toBe('Ana product, edited by Ana');
    // Nothing of A's edit reached the account under B's session (B is an editor of that product).
    expect(h.fs.writeLog.filter(w => w.path === `${PROJECTS}/acct-a`)).toEqual([]);
    expect(h.fs.docs.get(`${PROJECTS}/acct-a`)?.name).toBe('Ana product');
    expect(sessionStorage.getItem(INVITE_KEY)).toBeNull();
  });
});

describe('T6: by choice clears the invite token (§10; review -05, mutant m20)', () => {
  it('signed out by choice: the invitation token left in this tab is cleared', async () => {
    await signedIn();
    sessionStorage.setItem(INVITE_KEY, 'tok-1');
    expect(await pressSignOut(h)).toBeNull();
    expect(chipName()).toBe('Sign in');
    expect(sessionStorage.getItem(INVITE_KEY)).toBeNull();
  });
});

describe('T6: a change of person goes to the collection screen (§6.2, C-M2)', () => {
  it("from the first person's own product: B lands on Products with B's list, and no \"no longer have access\"", async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-a-own', 'Ana only', A.uid); // B is not a member
    seedAccountProduct(h, 'acct-b', 'Ben product', B.uid);
    await seedAcceptanceRecord(h, A.uid);
    await seedAcceptanceRecord(h, B.uid);
    await seedSession();
    sessionHeldBy(h, A);
    const page = await loadPage(h, '/product/acct-a-own/structure');
    expect(page.path()).toBe('/product/acct-a-own/structure');
    expect(screen.queryAllByRole('heading', { level: 1 })[0]?.textContent).toBe('Ana only');
    await report(h, B);
    expect(chipName()).toBe('Signed in as Ben. Open account.');
    expect(page.path()).toBe('/');
    expect(notice('You no longer have access')).toBeNull();
    expect(screen.queryAllByRole('heading', { level: 1 })[0]?.textContent).toBe('Products');
    expect(document.body.textContent).toContain('Ben product');
    expect(document.body.textContent).not.toContain('Ana only');
  });
});

describe('T6: not started by this page (§8.3)', () => {
  it('another tab signs out, or the token cannot refresh: the notice, and the invite token is kept', async () => {
    await signedIn();
    sessionStorage.setItem(INVITE_KEY, 'tok-1');
    await report(h, null);
    expect(chipName()).toBe('Sign in');
    expect(notice(ELSEWHERE)).not.toBeNull();
    expect(sessionStorage.getItem(INVITE_KEY)).toBe('tok-1');
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
  });

  it('a cold load that settles signed out never shows one, with or without a hint left behind', async () => {
    seedAdopted();
    await seedSession();
    await loadPage(h);
    await act(async () => {});
    expect(chipName()).toBe('Sign in');
    expect(notice(ELSEWHERE)).toBeNull();
    expect(notice(TERMS)).toBeNull();
    await report(h, null);
    expect(notice(ELSEWHERE)).toBeNull();
  });
});

/**
 * v0.62.1 (AHP design review -07 in Story Map): a list read in flight when a session ends rejects 'aborted' (the fake
 * as measured, `h.abortAfterMs` after `terminate()`). The account keeps ONE load slot; the late failure of the ended
 * session's driver must not take it from the next person's: B never sees "Couldn't reach your account" (as reported:
 * true before too, every settle gets a new driver), and never a list stuck on "Loading products..." (what reproduced:
 * the slot overwritten, with no retry), at the first screen or on a later return to Products.
 */
describe('T6: an ended session\'s list read never decides the next session\'s list (one load slot)', () => {
  const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
  const click = async (el: Element) => { await act(async () => { fireEvent.click(el); }); await settle(h); };

  async function anaThenBen(holdFirstLoad: boolean): Promise<void> {
    seedAdopted();
    seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
    seedAccountProduct(h, 'acct-b', 'Ben product', B.uid);
    await seedAcceptanceRecord(h, A.uid);
    await seedAcceptanceRecord(h, B.uid);
    await seedSession();
    sessionHeldBy(h, A);
    let n = 0;
    const hold = () => holdReads(h, path => path === PROJECTS && n++ === 0); // the next list read only: A's
    if (holdFirstLoad) hold();
    await loadPage(h);
    if (!holdFirstLoad) {
      expect(tileNames()).toEqual(['Ana product']);
      hold();
      await act(async () => { window.dispatchEvent(new Event('spert:models-changed')); }); // a Products refresh
      await settle(h, 2);
    }
    expect(n).toBe(1); // A's read is in flight
    await report(h, B);
    await wait(60);
    await settle(h);
    expect(chipName()).toBe('Signed in as Ben. Open account.');
  }

  for (const ms of [0, 3, 20]) {
    for (const first of [true, false]) {
      it(`A's ${first ? 'first account load' : 'Products refresh'}, aborted ${ms} ms after terminate(): B's list, now and on a return`, async () => {
        h.abortAfterMs = ms;
        await anaThenBen(first);
        expect(unreachableBody()).toBeNull();
        expect(tileNames()).toEqual(['Ben product']);
        await click(screen.getByLabelText('Open Structure for Ben product'));
        await click(screen.getAllByRole('link', { name: 'Products' })[0] as HTMLElement);
        await wait(300);
        await settle(h);
        expect(unreachableBody()).toBeNull();
        expect(tileNames()).toEqual(['Ben product']);
      });
    }
  }

  it("the same person's next session, with the last session's list read in flight at its sign-out", async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
    await seedAcceptanceRecord(h, A.uid);
    await seedSession();
    sessionHeldBy(h, A);
    await loadPage(h);
    let n = 0;
    holdReads(h, path => path === PROJECTS && n++ === 0);
    await act(async () => { window.dispatchEvent(new Event('spert:models-changed')); });
    await settle(h, 2);
    expect(n).toBe(1);
    await pressSignOut(h);
    await wait(60);
    await settle(h);
    expect(chipName()).toBe('Sign in');
    await signInInteractive(h, A);
    expect(unreachableBody()).toBeNull();
    expect(tileNames()).toEqual(['Ana product']);
  });

  it('control: nothing in flight at the change of person', async () => {
    seedAdopted();
    seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
    seedAccountProduct(h, 'acct-b', 'Ben product', B.uid);
    await seedAcceptanceRecord(h, A.uid);
    await seedAcceptanceRecord(h, B.uid);
    await seedSession();
    sessionHeldBy(h, A);
    await loadPage(h);
    await report(h, B);
    await wait(60);
    await settle(h);
    expect(tileNames()).toEqual(['Ben product']);
  });
});

/**
 * Rev-ACCT-SMPR2-C -02: A's first load succeeds, but A's per-account phase waits on A's account lock (held by another
 * tab; jsdom has no Web Locks, so the lock's fallback key) when B arrives. When it finishes, it must not take the one
 * load slot from B: B's Products stays shown and live.
 */
describe('T6: a load of an ended session that succeeds late never takes the load slot', () => {
  const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
  const body = () => (document.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ');
  for (const heldLock of [true, false]) {
    it(`${heldLock ? "A's lock held by another tab across the change of person" : 'control: no lock held'}: B's list stays shown and live`, { timeout: 30000 }, async () => {
      seedAdopted();
      seedAccountProduct(h, 'acct-a', 'Ana product', A.uid);
      seedAccountProduct(h, 'acct-b', 'Ben product', B.uid);
      await seedAcceptanceRecord(h, A.uid);
      await seedAcceptanceRecord(h, B.uid);
      await seedSession();
      sessionHeldBy(h, A);
      if (heldLock) localStorage.setItem(`spert_acct:lockfallback:${A.uid}`, JSON.stringify({ ts: Date.now() }));
      await loadPage(h);
      await settle(h);
      await wait(300);
      await report(h, B);
      await wait(600);
      await settle(h);
      localStorage.removeItem(`spert_acct:lockfallback:${A.uid}`); // the other tab lets go
      await wait(800);
      await settle(h);
      await act(async () => { fireEvent.click(screen.getByLabelText('Open Structure for Ben product')); });
      await settle(h);
      await act(async () => { fireEvent.click(screen.getAllByRole('link', { name: 'Products' })[0] as HTMLElement); });
      await wait(3000);
      await settle(h);
      expect(body()).not.toContain('Loading products');
      seedAccountProduct(h, 'acct-b2', 'Ben second', B.uid);
      await act(async () => { window.dispatchEvent(new Event('spert:models-changed')); });
      await wait(300);
      await settle(h);
      expect(tileNames().sort()).toEqual(['Ben product', 'Ben second']);
      expect(body()).not.toContain('Loading products');
    });
  }
});

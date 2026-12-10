// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T4, I5/I6/I7 and the move (ACCOUNT-CONTRACT §7.3, §7.4, §14), through the REAL upload dialog and result screen
 * against `rulesFirestore` (which refuses a `get` of a missing product, as the rules do). The engine's own cases
 * (P1's retry before and after the create, `moved` at load, R1's two edits, K3's two tabs, L-15, L-14, L-21, K5/P4)
 * are in `upload.test.ts` and `perAccount.test.ts`; this file holds the cases a person meets on the page:
 *  - nothing is ticked at first, and nothing is written until Move;
 *  - a double click on Move makes ONE account product (I7), and writes to nothing that existed before (I5);
 *  - the browser copy stays until the result screen's Close, and only after the create and the settings write
 *    resolved (I6); Close removes it and writes the moved line, shown signed out (D19.1);
 *  - "Keep a copy" keeps it, its record `kept`, the tile marked signed out; it is not a candidate until edited;
 *  - a move that could not reach the account lists the product with its reason, and the copy stays;
 *  - the 1,000-entry cap reports W-8 and still moves (L-21).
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
  PROJECTS, SETTINGS, freshBrowser, loadPage, makeUser, pressSignOut, seedAcceptanceRecord, seedAccountProduct,
  seedAdopted, seedBrowserProduct, settle, signInInteractive, tileNames, uploadDialog,
} from './harness';
import { holdReads } from '../fakes/accountFirebase';

const U = makeUser('uid-U');
const MOVED_LINE = 'spert_acct:movedLine';

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Creates in the projects collection (path, outcome), in order. */
const projectCreates = () => h.fs.writeLog.filter(w => w.path.startsWith(`${PROJECTS}/`) && w.kind === 'create');
const projectWrites = () => h.fs.writeLog.filter(w => w.path.startsWith(`${PROJECTS}/`));

async function signedInWithCandidate(): Promise<void> {
  seedAdopted();
  seedBrowserProduct('b1', 'B1 browser');
  seedAccountProduct(h, 'acct-1', 'Already there', U.uid);
  await seedAcceptanceRecord(h, U.uid);
  await loadPage(h);
  await signInInteractive(h, U);
}

/** Opens the upload dialog from the candidates line's Review… (a seeded product is not this page's: no auto-open). */
async function openReview(): Promise<HTMLElement> {
  expect(uploadDialog()).toBeNull();
  const line = document.querySelector('[data-account-notice="candidates"]') as HTMLElement;
  expect(line.textContent).toContain("This browser has 1 product that isn't in your account.");
  await act(async () => { fireEvent.click(within(line).getByRole('button', { name: 'Review…' })); });
  await settle(h, 2);
  return uploadDialog() as HTMLElement;
}

/** The result screen's Close (the last of the two named Close: the × comes first). */
const lastClose = (d: HTMLElement): HTMLElement => { const all = within(d).getAllByRole('button', { name: 'Close' }); return all[all.length - 1] as HTMLElement; };
const moveButton = (d: HTMLElement) => within(d).getByRole('button', { name: /^Move/ });

async function tickAndMove(d: HTMLElement, name: string, clicks = 1): Promise<void> {
  await act(async () => { fireEvent.click(within(d).getByLabelText(name, { exact: false })); });
  await act(async () => {
    for (let i = 0; i < clicks; i++) fireEvent.click(moveButton(d));
  });
  await settle(h);
}

describe('T4: the upload dialog and the result screen', () => {
  it('nothing is ticked at first, Move is disabled, and nothing reaches the account until Move', async () => {
    await signedInWithCandidate();
    const d = await openReview();
    const boxes = within(d).getAllByRole('checkbox');
    expect(boxes.length).toBeGreaterThan(1); // Select all and the row
    expect(boxes.every(b => !(b as HTMLInputElement).checked)).toBe(true);
    expect((moveButton(d) as HTMLButtonElement).disabled).toBe(true);
    expect(projectWrites()).toEqual([]);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Not now' })); });
    await settle(h);
    expect(projectWrites()).toEqual([]);
    expect(localStorage.getItem('rp:local:product_b1')).not.toBeNull();
  });

  it('a double click on Move makes ONE account product, at a new id, writing to nothing that existed (I5, I7)', async () => {
    await signedInWithCandidate();
    const d = await openReview();
    await tickAndMove(d, 'B1 browser', 2);
    const creates = projectCreates();
    expect(creates.map(c => c.outcome)).toEqual(['ok']);
    const path = creates[0]?.path ?? '';
    expect(path).not.toBe(`${PROJECTS}/b1`);
    expect(path).not.toBe(`${PROJECTS}/acct-1`);
    // No write of any kind to a product that existed before the move, and one write to the new one.
    expect(h.fs.writesTo(`${PROJECTS}/acct-1`)).toEqual([]);
    expect(h.fs.writesTo(path)).toHaveLength(1);
    expect(within(d).getByRole('status').textContent).toBe('Moved 1 product into uid-U@example.test.');
  });

  it('the browser copy stays until Close (after the create AND the settings write), then leaves; the moved line shows signed out', async () => {
    await signedInWithCandidate();
    const d = await openReview();
    await tickAndMove(d, 'B1 browser');
    // On the result screen: the account copy and its settings are written, and the browser copy is still here.
    const created = projectCreates()[0]?.path ?? '';
    expect(h.fs.docs.get(created)?.name).toBe('B1 browser');
    expect(h.fs.writesTo(`${SETTINGS}/${U.uid}`).map(w => w.outcome)).toEqual(['ok']);
    expect(localStorage.getItem('rp:local:product_b1')).not.toBeNull();
    expect(localStorage.getItem(MOVED_LINE)).toBeNull();

    await act(async () => { fireEvent.click(lastClose(d)); });
    await settle(h);
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem('rp:local:product_b1')).toBeNull();
    expect(JSON.parse(localStorage.getItem('rp:local:products_index') ?? '[]')).toEqual([]);
    expect(JSON.parse(localStorage.getItem(MOVED_LINE) ?? 'null')?.n).toBe(1);
    expect(tileNames().sort()).toEqual(['Already there', 'B1 browser']);

    await pressSignOut(h);
    const line = document.querySelector('[data-account-notice="moved"]');
    expect(line?.textContent).toContain('1 product was moved from this browser into an account on');
  });

  it('"Keep a copy" keeps the browser copy, records it kept, marks its tile signed out, and does not offer it again until edited', async () => {
    await signedInWithCandidate();
    const d = await openReview();
    await tickAndMove(d, 'B1 browser');
    await act(async () => { fireEvent.click(within(d).getByLabelText('Keep a copy in this browser', { exact: false })); });
    await act(async () => { fireEvent.click(lastClose(d)); });
    await settle(h);
    expect(localStorage.getItem('rp:local:product_b1')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('spert_acct:upload:uid-U:local:b1') ?? '{}').state).toBe('kept');
    expect(localStorage.getItem(MOVED_LINE)).toBeNull(); // nothing left this browser
    expect(document.querySelector('[data-account-notice="candidates"]')).toBeNull();

    await pressSignOut(h);
    expect(screen.getByText("Copy · changes here don't reach your account")).toBeTruthy();
  });

  it('a move that cannot reach the account lists the product with its reason, and the copy stays', async () => {
    await signedInWithCandidate();
    const d = await openReview();
    h.fs.setOffline(true);
    await tickAndMove(d, 'B1 browser');
    const alert = within(d).getByRole('alert');
    expect(alert.textContent).toContain("1 product couldn't be moved. It is still in this browser:");
    expect(alert.textContent).toContain("B1 browser: couldn't reach your account");
    h.fs.setOffline(false);
    await act(async () => { fireEvent.click(lastClose(d)); });
    await settle(h);
    expect(localStorage.getItem('rp:local:product_b1')).not.toBeNull();
    expect(projectCreates()).toEqual([]);
  });

  it('the 1,000-entry cap: the product still moves, and W-8 says its colour and archive did not come along (L-21)', async () => {
    seedAdopted();
    seedBrowserProduct('b1', 'B1 browser');
    localStorage.setItem('rp:local:preferences', JSON.stringify({ projectPrefs: { b1: { color: 'teal' } } }));
    const full: Record<string, unknown> = {};
    for (let i = 0; i < 1000; i++) full[`p${i}`] = { color: 'teal' };
    h.fs.seed(`${SETTINGS}/${U.uid}`, { projectPrefs: full });
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    const d = await openReview();
    await tickAndMove(d, 'B1 browser');
    expect(within(d).getByRole('status').textContent).toBe('Moved 1 product into uid-U@example.test.');
    expect(d.textContent).toContain("The color and archive of 1 product didn't come along: your account has reached its limit of 1,000.");
    expect(projectCreates().map(c => c.outcome)).toEqual(['ok']);
  });
});

// ── Story Map's blind PR review: -05 (m30), -03 and -02 ────────────────────────────────────────────────────────────

const V = makeUser('uid-V', 'Val Vine');

/** Ticks the candidate named `name` and presses Move, in the open upload dialog. */
async function tickAndPressMove(name: string): Promise<void> {
  const d = uploadDialog() as HTMLElement;
  await act(async () => { fireEvent.click(within(d).getByRole('checkbox', { name: new RegExp(name) })); });
  await act(async () => { fireEvent.click(within(d).getByRole('button', { name: /^Move 1 product/ })); });
}

async function pressReview(): Promise<void> {
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Review…' })[0] as HTMLElement); });
  await settle(h);
}

/** Web Locks as a browser has them: exclusive per name, across the origin's tabs (jsdom has none). */
function exclusiveWebLocks(): void {
  const chains = new Map<string, Promise<unknown>>();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, cb: () => unknown) => {
        const run = (chains.get(name) ?? Promise.resolve()).then(() => cb());
        chains.set(name, run.catch(() => {}));
        return run;
      },
    },
  });
}

describe('T4: a move interrupted before its create finishes at the next settle (P1 retry wiring; review -05, m30)', () => {
  it('the account copy is created, the browser copy goes, with no result screen (D21)', async () => {
    const { localItems } = await import('../../account/browserItems');
    const { seedSession, sessionHeldBy } = await import('./harness');
    seedAdopted();
    seedBrowserProduct('p1', 'Interrupted');
    const fp = localItems().items[0]?.fp;
    expect(fp).toBeTruthy();
    localStorage.setItem('spert_acct:upload:uid-U:local:p1', JSON.stringify({ accountId: 'acct-new-1', at: 1, fp, state: 'pending', name: 'Interrupted' }));
    await seedAcceptanceRecord(h, U.uid);
    await seedSession();
    sessionHeldBy(h, U);
    await loadPage(h);
    await settle(h, 6);
    expect(h.fs.docs.get(`${PROJECTS}/acct-new-1`)?.name).toBe('Interrupted');
    expect(localStorage.getItem('rp:local:product_p1')).toBeNull();
    expect(tileNames()).toEqual(['Interrupted']); // the list is read again after the retry created it
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:p1')).toBeNull();
    expect(JSON.parse(localStorage.getItem(MOVED_LINE) ?? '{}').n).toBe(1);
    expect(uploadDialog()).toBeNull();
  });
});

describe('T4: the upload dialog starts afresh for every opening and every person (review -03)', () => {
  it("a sign-out elsewhere while the result screen shows: the next person's Review… shows the choosing screen", async () => {
    const { report, sessionHeldBy } = await import('./harness');
    seedAdopted();
    seedBrowserProduct('p1', 'Mine');
    seedBrowserProduct('p2', 'Also mine');
    await seedAcceptanceRecord(h, U.uid);
    await seedAcceptanceRecord(h, V.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    await pressReview();
    await tickAndPressMove('Also mine');
    await settle(h, 6);
    expect(uploadDialog()?.textContent).toContain(`Moved 1 product into ${U.email}`);
    sessionHeldBy(h, null);
    await report(h, null); // another tab signed out (§8.3)
    expect(uploadDialog()).toBeNull();
    await signInInteractive(h, V);
    await pressReview();
    const d = uploadDialog() as HTMLElement;
    expect(d.textContent).not.toContain('Moved 1 product');
    expect(d.textContent).toContain('Mine');
    expect(within(d).getByRole('button', { name: 'Not now' })).not.toBeNull();
  });
});

describe('T4: a move in flight when its session ends never holds the account lock (review -02)', () => {
  afterEach(() => { Reflect.deleteProperty(navigator, 'locks'); });

  /** U moves p1 and the network stalls mid-move (or the instance is ended under it, R7 M3); another tab signs out. */
  async function moveHangsThenSignedOutElsewhere(
    press: 'move' | 'not-now', at: 'get' | 'create' | 'settings-read' | 'settings' = 'get',
  ): Promise<void> {
    const { report, sessionHeldBy } = await import('./harness');
    exclusiveWebLocks();
    seedAdopted();
    seedBrowserProduct('p1', 'Mine');
    seedBrowserProduct('p2', 'Untouched');
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    await pressReview();
    if (at === 'get') h.fs.hang(true);
    else if (at === 'settings-read') h.gates.push({ match: p => p.startsWith(`${SETTINGS}/`), promise: new Promise(() => {}) });
    else h.refuseWrites = path => (path.startsWith(at === 'create' ? `${PROJECTS}/` : `${SETTINGS}/`) ? 'hang' : null);
    if (press === 'move') {
      await tickAndPressMove('Mine');
      await settle(h, 3);
      expect(uploadDialog()?.textContent).toContain('Moving…');
    } else {
      await act(async () => { fireEvent.click(within(uploadDialog() as HTMLElement).getByRole('button', { name: 'Not now' })); });
      await settle(h, 3);
    }
    sessionHeldBy(h, null);
    await report(h, null); // §8.3
    h.fs.hang(false);
    h.refuseWrites = null;
    h.gates.length = 0;
  }

  /** The account's list is shown, with its candidates line; the dialog opens on its choosing screen and closes. */
  async function accountLoadsAndOfferWorks(): Promise<void> {
    expect(document.querySelector('main')?.textContent).not.toContain('Loading cloud products');
    await pressReview();
    const d = uploadDialog() as HTMLElement;
    expect(d.textContent).not.toContain('Moving…');
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Not now' })); });
    await settle(h);
    expect(uploadDialog()).toBeNull();
  }

  it('the same person signs in again in this tab: the list loads, and the interrupted move completes (D21)', async () => {
    await moveHangsThenSignedOutElsewhere('move');
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:p1') ?? '').toContain('"pending"');
    await signInInteractive(h, U);
    await settle(h, 6);
    expect(document.querySelector('main')?.textContent).not.toContain('Loading cloud products'); // the lock is free
    expect(tileNames()).toContain('Mine'); // the account's copy, created by the retry
    expect(localStorage.getItem('rp:local:product_p1')).toBeNull();
    await accountLoadsAndOfferWorks();
  });

  it.each(['create', 'settings-read', 'settings'] as const)('the same, with the %s step never settling', async (at) => {
    await moveHangsThenSignedOutElsewhere('move', at);
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:p1') ?? '').toContain('"pending"');
    await signInInteractive(h, U);
    await settle(h, 6);
    expect(document.querySelector('main')?.textContent).not.toContain('Loading cloud products');
    expect(tileNames()).toEqual(['Mine']); // one account copy, whichever write hung
    expect(localStorage.getItem('rp:local:product_p1')).toBeNull();
    await accountLoadsAndOfferWorks();
  });

  it('a second ticked product, still waiting for the lock when the session ends, starts nothing', async () => {
    const { report, sessionHeldBy } = await import('./harness');
    exclusiveWebLocks();
    seedAdopted();
    seedBrowserProduct('p1', 'Mine');
    seedBrowserProduct('p2', 'Untouched');
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    await pressReview();
    const d = uploadDialog() as HTMLElement;
    await act(async () => { fireEvent.click(within(d).getByRole('checkbox', { name: 'Select all' })); });
    h.fs.hang(true);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: /^Move 2 products/ })); });
    await settle(h, 3);
    sessionHeldBy(h, null);
    await report(h, null); // §8.3
    h.fs.hang(false);
    await settle(h, 4);
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:p1') ?? '').toContain('"pending"'); // the one in flight
    expect(localStorage.getItem('spert_acct:upload:uid-U:local:p2')).toBeNull(); // never started
    expect(localStorage.getItem('rp:local:product_p2')).not.toBeNull();
  });

  it('control: the same flow with "Not now" instead of Move', async () => {
    await moveHangsThenSignedOutElsewhere('not-now');
    await signInInteractive(h, U);
    await settle(h, 6);
    expect(tileNames()).toEqual([]);
    expect(localStorage.getItem('rp:local:product_p1')).not.toBeNull();
    await accountLoadsAndOfferWorks();
  });

  it('a second tab of the same origin, restoring the same person, loads the account', async () => {
    const { seedSession, sessionHeldBy } = await import('./harness');
    await moveHangsThenSignedOutElsewhere('move');
    await seedSession();
    sessionHeldBy(h, U);
    await loadPage(h); // the second tab (the lock is the origin's, shared with the first)
    await settle(h, 6);
    expect(document.querySelector('main')?.textContent).not.toContain('Loading cloud products'); // the lock is free
    expect(tileNames()).toContain('Mine');
    await accountLoadsAndOfferWorks();
  });
});

/**
 * v0.62.1 (contract §7.4; AHP blind PR review -07): a kept copy records the fingerprint of what the move SENT. An edit
 * made while the move was in flight did not reach the account, so the kept copy is a candidate again.
 */
describe('T4: "Keep a copy" after an edit made during the move', () => {
  it('the kept copy is offered again', async () => {
    await signedInWithCandidate();
    const d = await openReview();
    await act(async () => { fireEvent.click(within(d).getByLabelText('B1 browser', { exact: false })); });
    // The move waits at its settings read, after the create; meanwhile another tab edits the browser copy.
    const release = holdReads(h, path => path === `${SETTINGS}/${U.uid}`);
    await act(async () => { fireEvent.click(moveButton(d)); });
    await settle(h, 2);
    expect(projectCreates().map(c => c.outcome)).toEqual(['ok']);
    const stored = JSON.parse(localStorage.getItem('rp:local:product_b1') ?? '{}');
    localStorage.setItem('rp:local:product_b1', JSON.stringify({ ...stored, name: 'B1 edited during the move', updatedAt: '2026-12-10T10:00:00.000Z' }));
    await act(async () => { release(); });
    await settle(h);
    expect(within(d).getByRole('status').textContent).toBe('Moved 1 product into uid-U@example.test.');
    await act(async () => { fireEvent.click(within(d).getByLabelText('Keep a copy in this browser', { exact: false })); });
    await act(async () => { fireEvent.click(lastClose(d)); });
    await settle(h);
    expect(JSON.parse(localStorage.getItem('rp:local:product_b1') ?? '{}').name).toBe('B1 edited during the move');
    expect(JSON.parse(localStorage.getItem('spert_acct:upload:uid-U:local:b1') ?? '{}').state).toBe('kept');
    const line = document.querySelector('[data-account-notice="candidates"]');
    expect(line?.textContent).toContain("This browser has 1 product that isn't in your account.");
  });
});

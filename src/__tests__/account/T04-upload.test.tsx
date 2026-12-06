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

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T14, I9 and D12 (ACCOUNT-CONTRACT §8.1, §14; K5, K8, L-01, L-08), through the real Account dialog:
 *  - A sign-out by choice with a write that never settles: at the 5 s bound (fake timers) I9's question offers all
 *    three choices, "Stay signed in" first. "Keep them in this browser and sign out" holds the product under
 *    `spert_acct:unsent:{U}:*` (K5-stripped, `shared` computed), and signs out.
 *  - At U's next sign-in it is a candidate, "Unsent changes to ‹name›", unticked; nothing reaches the account until it
 *    is ticked, and then as a NEW product (the original is never written).
 *  - V, signing in on the same browser, never sees it.
 *  - L-08: a Clone made on Products that never reached the account is held too.
 *  - K8: a settings write that never settled cannot be held: no Keep button, and the prompt says something was lost.
 * (A change of person holding U's edits for U is T6's "a change of person" case.)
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
  PROJECTS, SETTINGS, answerUnsent, chipName, freshBrowser, loadPage, makeUser, openAccountDialog, renameOpenProduct,
  report, seedAcceptanceRecord, seedAccountProduct, seedAdopted, settle, signInInteractive, uploadDialog,
} from './harness';

const U = makeUser('uid-U');
const V = makeUser('uid-V');
const LOST = "Some changes in this tab weren't saved.";

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const unsentKeys = (uid?: string) => Object.keys(localStorage).filter(k => k.startsWith(`spert_acct:unsent:${uid ?? ''}`));

/** Sign out by choice and let the 5 s flush bound pass; returns I9's question. */
async function signOutPastTheBound(): Promise<HTMLElement> {
  const d = await openAccountDialog(h);
  await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign out' })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
  await settle(h);
  return screen.getByRole('alertdialog');
}

async function signedInOnProduct(): Promise<void> {
  seedAdopted();
  seedAccountProduct(h, 'acct-1', 'Plan', U.uid);
  await seedAcceptanceRecord(h, U.uid);
  await seedAcceptanceRecord(h, V.uid);
  await loadPage(h);
  await signInInteractive(h, U);
  await loadPage(h, '/product/acct-1/settings');
  await report(h, U);
}

describe('T14: I9, and the unsent changes kept for their account', () => {
  it('three choices at the bound; Keep holds it for U; at U’s next sign-in it is offered unticked, and moves only when ticked, as a new product', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await signedInOnProduct();
    h.refuseWrites = path => (path === `${PROJECTS}/acct-1` ? 'hang' : null);
    await renameOpenProduct(h, 'Plan, edited offline');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); }); // the save is handed to the SDK, and hangs

    const q = await signOutPastTheBound();
    const buttons = within(q).getAllByRole('button').map(b => b.textContent);
    expect(buttons).toEqual(['Stay signed in', 'Keep them in this browser and sign out', 'Sign out anyway']);
    expect(document.activeElement?.textContent).toBe('Stay signed in');
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    h.refuseWrites = null;
    await answerUnsent(h, 'Keep them in this browser and sign out');
    expect(chipName()).toBe('Sign in');
    const held = unsentKeys(U.uid);
    expect(held).toHaveLength(1);
    const rec = JSON.parse(localStorage.getItem(held[0] ?? '') ?? '{}');
    expect(rec).toMatchObject({ sourceId: 'acct-1', name: 'Plan, edited offline', shared: false });
    for (const k of ['id', '_owner', '_members', 'owner', 'members', '_storageRef']) expect(k in rec.product).toBe(false);
    vi.useRealTimers();

    // U's next sign-in: offered (held for U, so the offer opens), unticked, nothing written until ticked.
    h.fs.writeLog.length = 0;
    await signInInteractive(h, U);
    const d = uploadDialog() as HTMLElement;
    const row = within(d).getByLabelText('Unsent changes to Plan, edited offline', { exact: false }) as HTMLInputElement;
    expect(row.checked).toBe(false);
    expect(h.fs.writeLog.filter(w => w.path.startsWith(`${PROJECTS}/`))).toEqual([]);
    await act(async () => { fireEvent.click(row); });
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: /^Move/ })); });
    await settle(h);
    const creates = h.fs.writeLog.filter(w => w.path.startsWith(`${PROJECTS}/`));
    expect(creates.map(w => [w.kind, w.outcome])).toEqual([['create', 'ok']]);
    expect(creates[0]?.path).not.toBe(`${PROJECTS}/acct-1`);
    expect(h.fs.docs.get(creates[0]?.path ?? '')?.name).toBe('Plan, edited offline');
    expect(h.fs.docs.get(`${PROJECTS}/acct-1`)?.name).toBe('Plan');
  });

  it('V, on the same browser, never sees U’s unsent changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await signedInOnProduct();
    h.refuseWrites = path => (path === `${PROJECTS}/acct-1` ? 'hang' : null);
    await renameOpenProduct(h, 'Plan, edited offline');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await signOutPastTheBound();
    h.refuseWrites = null;
    await answerUnsent(h, 'Keep them in this browser and sign out');
    vi.useRealTimers();
    await signInInteractive(h, V);
    expect(uploadDialog()).toBeNull();
    expect(document.querySelector('[data-account-notice="candidates"]')).toBeNull();
    expect(unsentKeys(U.uid)).toHaveLength(1);
  });

  it('L-08: a Clone made on Products that never reached the account is held, under its own name', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted();
    seedAccountProduct(h, 'acct-1', 'Plan', U.uid);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    h.refuseWrites = path => (path.startsWith(`${PROJECTS}/`) && path !== `${PROJECTS}/acct-1` ? 'hang' : null);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Clone Plan' })); });
    await settle(h, 2);
    const q = await signOutPastTheBound();
    expect(within(q).queryByRole('button', { name: 'Keep them in this browser and sign out' })).not.toBeNull();
    h.refuseWrites = null;
    await answerUnsent(h, 'Keep them in this browser and sign out');
    const names = unsentKeys(U.uid).map(k => JSON.parse(localStorage.getItem(k) ?? '{}').name);
    expect(names).toEqual(['Plan (Copy)']);
  });

  it('K8: only a settings write unsettled: no Keep button, and the prompt says some changes were not saved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted();
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    await signInInteractive(h, U);
    h.refuseWrites = path => (path === `${SETTINGS}/${U.uid}` ? 'hang' : null);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Settings' })); });
    await settle(h, 2);
    const input = document.querySelector('input[name="exportName"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { value: 'Rem Ember' } }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    const q = await signOutPastTheBound();
    expect(q.textContent).toContain(LOST);
    expect(within(q).queryByRole('button', { name: 'Keep them in this browser and sign out' })).toBeNull();
    expect(within(q).getAllByRole('button').map(b => b.textContent)).toEqual(['Stay signed in', 'Sign out anyway']);
    await answerUnsent(h, 'Stay signed in');
    expect(chipName()).toBe('Signed in as Rem. Open account.');
  });
});

/**
 * v0.62.1 (AHP fix seat, item 6; contract §8.1, §8.3): a sign-out NOT started by this page (another tab, a revoked
 * token) that arrives while a sign-out by choice is still flushing, or while I9's question is open, is §8.3: the unsent
 * edit is held for the person, the notice says they were signed out, and no question is left open.
 */
describe('T14: a sign-out from elsewhere during a sign-out by choice', () => {
  const ELSEWHERE = 'You were signed out. Sign in again to see the products in your account.';

  async function editThatCannotSave(): Promise<void> {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await signedInOnProduct();
    h.refuseWrites = path => (path === `${PROJECTS}/acct-1` ? 'hang' : null);
    await renameOpenProduct(h, 'Plan, edited offline');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); }); // the save is handed to the SDK, and hangs
  }

  function expectHeldWithNotice(): void {
    expect(chipName()).toBe('Sign in');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByText(ELSEWHERE, { exact: false })).not.toBeNull();
    const held = unsentKeys(U.uid);
    expect(held).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(held[0] ?? '') ?? '{}').name).toBe('Plan, edited offline');
  }

  it('during the 5 s flush: held for the person, the notice, and no question afterwards', async () => {
    await editThatCannotSave();
    const d = await openAccountDialog(h);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign out' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); // still flushing
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const signOuts = h.auth.signOuts;
    await report(h, null); // another tab signs out
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); }); // past the flush's bound
    await settle(h);
    expectHeldWithNotice();
    expect(h.auth.signOuts).toBe(signOuts); // the sign-out by choice did not go on to sign out a second time
  });

  it('while the question is open: the question closes; held for the person, and the notice', async () => {
    await editThatCannotSave();
    const d = await openAccountDialog(h);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign out' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
    await settle(h);
    expect(screen.getByRole('alertdialog')).not.toBeNull();
    await report(h, null);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await settle(h);
    expectHeldWithNotice();
  });

  it('a change of person while the question is open: the question closes, and the edit is held for the first person', async () => {
    await editThatCannotSave();
    const d = await openAccountDialog(h);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign out' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
    await settle(h);
    expect(screen.getByRole('alertdialog')).not.toBeNull();
    await report(h, V);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await settle(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.'); // V (both test users are "Rem …")
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(unsentKeys(U.uid)).toHaveLength(1);
    expect(unsentKeys(V.uid)).toHaveLength(0);
  });
});

/** Rev-ACCT-SMPR2-C -03: after §8.3 closed the question during a sign-out by choice, the next sign-in can sign out. */
describe('T14: after a sign-out from elsewhere during a sign-out by choice, the next sign-in can sign out', () => {
  it('the Sign out button reads "Sign out" and is enabled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await signedInOnProduct();
    h.refuseWrites = path => (path === `${PROJECTS}/acct-1` ? 'hang' : null);
    await renameOpenProduct(h, 'Plan, edited offline');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const d = await openAccountDialog(h);
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign out' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await report(h, null);
    await act(async () => { await vi.advanceTimersByTimeAsync(5200); });
    await settle(h);
    h.refuseWrites = () => null;
    await signInInteractive(h, U);
    const again = (document.querySelector('[data-sf="account"]') as HTMLElement | null) ?? (await openAccountDialog(h));
    const btn = within(again).getByRole('button', { name: /Sign(ing)? out/ }) as HTMLButtonElement;
    expect(btn.textContent).toBe('Sign out');
    expect(btn.disabled).toBe(false);
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * "Move" in the upload window, pressed when the account session it was opened in has ended and its page is still on
 * screen: nothing is started. The product stays in this browser, and the person's next sign-in goes on as if the
 * button had not been pressed.
 *
 * What the stand-ins hold: the server's answer to the end of a Connect AI session, and in two tests the answer to a
 * write, which then never comes. The Web Locks stand-in is exclusive per name, as a browser's; jsdom has none.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));

import type { Product } from '../../types';
import {
  PROJECTS, accountDialog, chipName, emitAuth, loadPage, openAccountDialog, productBody, seedAcceptanceRecord,
  seedAccountProduct, seedAdopted, seedBrowserProduct, settle, signInInteractive, tileNames, until, uploadDialog,
} from './harness';
import { ANA, BEN, escape, freshScene, press, slowConnectAiEnd, wait, writesSince } from './sessionScene';

vi.setConfig({ testTimeout: 20_000 }); // each test loads the whole app

/** The names of the locks asked for, in order. */
const asked: string[] = [];
function exclusiveWebLocks(): void {
  const chains = new Map<string, Promise<unknown>>();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, cb: () => unknown) => {
        asked.push(name);
        const run = (chains.get(name) ?? Promise.resolve()).then(() => cb());
        chains.set(name, run.catch(() => {}));
        return run;
      },
    },
  });
}

beforeEach(() => { freshScene(h, s); asked.length = 0; exclusiveWebLocks(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'locks'); });

type Kind = 'local' | 'unsent';
const NAME = { local: 'Browser one', unsent: 'Held one' } as const;
const COPY = 'earlier-copy';

const windowText = () => (uploadDialog()?.textContent ?? '').replace(/\s+/g, ' ');
const records = () => Object.keys(localStorage).filter(k => k.startsWith(`spert_acct:upload:${ANA.uid}:`))
  .map(k => (JSON.parse(localStorage.getItem(k) ?? '{}') as { state?: string }).state);
/** The products of Ana's account called `name`. */
const copiesOf = (name: string) => [...h.fs.docs.entries()]
  .filter(([path, d]) => path.startsWith(`${PROJECTS}/`) && d.owner === ANA.uid && d.name === name).length;

async function review(): Promise<void> {
  await press('Review…');
  await settle(h, 1);
  expect(uploadDialog()).not.toBeNull();
}
const notNow = async () => { await press('Not now', uploadDialog() as HTMLElement); await settle(h, 1); };

/** Ticks every row and presses Move; what that sent, and the locks it asked for. */
async function tickAndMove(): Promise<{ sent: string[]; locks: string[] }> {
  const from = h.fs.writeLog.length;
  const locksBefore = asked.length;
  const all = within(uploadDialog() as HTMLElement).getByRole('checkbox', { name: 'Select all' }) as HTMLInputElement;
  if (!all.checked) await act(async () => { fireEvent.click(all); });
  await press(/^Move 1 product/, uploadDialog() as HTMLElement);
  await wait(80);
  return { sent: writesSince(h, from), locks: asked.slice(locksBefore) };
}

/** Ana signed in with one thing of `kind` to move, the upload window open. */
async function windowOpen(kind: Kind = 'local'): Promise<void> {
  seedAdopted();
  seedAccountProduct(h, 'own-a', 'Ana product', ANA.uid);
  await seedAcceptanceRecord(h, ANA.uid);
  await seedAcceptanceRecord(h, BEN.uid);
  if (kind === 'local') seedBrowserProduct('p1', NAME.local);
  await loadPage(h);
  if (kind === 'unsent') {
    const { holdUnsent } = await import('../../account/records');
    holdUnsent(ANA.uid, { id: 'src-1', ...productBody(NAME.unsent), _owner: ANA.uid } as unknown as Product, Date.now());
  }
  await signInInteractive(h, ANA);
  await wait(80);
  await settle(h);
  if (!uploadDialog()) await review();
  expect(windowText()).toContain(NAME[kind]);
}

/** An earlier attempt made its copy in the account and never heard so: its record is still `pending`. */
async function earlierCopyLanded(kind: Kind): Promise<void> {
  const { browserItems } = await import('../../account/browserItems');
  const { accountContent } = await import('../../account/upload');
  const item = browserItems(ANA.uid).items.find(i => i.src === kind);
  if (!item) throw new Error(`no ${kind} item`);
  h.fs.seed(`${PROJECTS}/${COPY}`, accountContent(ANA.uid, item, Date.now()).data);
  localStorage.setItem(`spert_acct:upload:${ANA.uid}:${kind}:${item.id}`,
    JSON.stringify({ accountId: COPY, at: 1, fp: item.fp, state: 'pending', name: item.name }));
}

/** Firebase reports `next`; the session's end then waits for the returned function. */
async function sessionEnds(next: typeof BEN | null): Promise<() => Promise<void>> {
  const finish = slowConnectAiEnd(h);
  await act(async () => { emitAuth(h, next); });
  await wait(30);
  expect(chipName()).toBe('Signed in as Ana. Open account.'); // her page is still up
  return finish;
}

/** Ana signs in again on this page, and her list shows. */
async function anaSignsInAgain(): Promise<void> {
  if (chipName() !== 'Sign in') {
    await act(async () => { emitAuth(h, null); });
    await wait(60);
    await settle(h);
  }
  await signInInteractive(h, ANA);
  await until(() => tileNames().includes('Ana product'), 'the list of the account', 2500);
  await settle(h, 6);
}

const NOTHING = { sent: [], locks: [] };

for (const [then, next] of [['no sign-in following', null], ['a sign-in following', BEN]] as const) {
  it(`pressed while the Connect AI session is being ended, ${then}: nothing is started, and Move after the next sign-in moves it once`, async () => {
    await windowOpen();
    const finish = await sessionEnds(next);
    expect(await tickAndMove()).toEqual(NOTHING);
    expect(records()).toEqual([]);
    expect(windowText()).toContain(`${NAME.local}: couldn't reach your account`);
    await finish();
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem('rp:local:product_p1')).not.toBeNull();
    await anaSignsInAgain();
    if (!uploadDialog()) await review();
    await tickAndMove();
    await press('Close', uploadDialog() as HTMLElement);
    await settle(h, 2);
    expect(copiesOf(NAME.local)).toBe(1);
    expect(localStorage.getItem('rp:local:product_p1')).toBeNull();
  });
}

for (const [what, kind] of [['a product of this browser', 'local'], ['an unsent change', 'unsent']] as const) {
  it(`${what} whose earlier copy is in the account: its record stays, and the next sign-in completes the move, one copy`, async () => {
    await windowOpen(kind);
    await earlierCopyLanded(kind);
    const finish = await sessionEnds(null);
    expect(await tickAndMove()).toEqual(NOTHING);
    expect(records()).toEqual(['pending']);
    await finish();
    await anaSignsInAgain();
    expect(copiesOf(NAME[kind])).toBe(1);
    expect(records()).toEqual([]);
    expect(windowText()).not.toContain(NAME[kind]); // nothing left to offer
    expect(screen.queryByRole('button', { name: 'Review…' })).toBeNull();
  });
}

it('a write would have no answer: the same person signs in again on the page, and the list loads', async () => {
  await windowOpen();
  const finish = await sessionEnds(null);
  h.refuseWrites = path => (path.startsWith(`${PROJECTS}/`) ? 'hang' : null);
  await tickAndMove();
  await finish();
  h.refuseWrites = null;
  await anaSignsInAgain();
  expect(tileNames()).toContain('Ana product');
});

it('at a sign-out by choice, the Account window closed with its × meanwhile: nothing is started, and the list loads at the next sign-in', async () => {
  await windowOpen();
  await notNow();
  const finish = slowConnectAiEnd(h);
  await press('Sign out', accountDialog() ?? await openAccountDialog(h));
  await wait(30);
  expect(accountDialog()?.textContent).toContain('Signing out…');
  await press('Close', accountDialog() as HTMLElement);
  expect(accountDialog()).toBeNull();
  await review();
  h.refuseWrites = path => (path.startsWith(`${PROJECTS}/`) ? 'hang' : null);
  const pressed = await tickAndMove();
  await finish();
  h.refuseWrites = null;
  expect(chipName()).toBe('Sign in');
  await anaSignsInAgain();
  expect(pressed).toEqual(NOTHING);
  expect(records()).toEqual([]);
});

it('the window opened while the Connect AI session is being ended: nothing is started', async () => {
  await windowOpen();
  await notNow();
  const finish = await sessionEnds(BEN);
  await review();
  expect(await tickAndMove()).toEqual(NOTHING);
  expect(records()).toEqual([]);
  await finish();
});

it('control: in the next session on the same page, an ordinary move', async () => {
  await windowOpen();
  await notNow();
  const finish = await sessionEnds(null);
  await finish();
  await anaSignsInAgain();
  if (!uploadDialog()) await review();
  const { sent, locks } = await tickAndMove();
  // The product, then her settings document (called by her uid).
  expect(sent.map(w => w.replace(/[0-9a-f-]{36}/, 'the copy'))).toEqual([`create the copy as ${ANA.uid}: ok`, `create ${ANA.uid} as ${ANA.uid}: ok`]);
  expect(locks).toHaveLength(1);
  expect(windowText()).toContain('Moved 1 product into');
  await escape();
});

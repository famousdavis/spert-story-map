// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The scene the session-end tests share: the real app (`harness.ts`) over `fakes/heldFirestore.ts`, Ana signed in on
 * the Products page. Ana owns `own-a`; she edits Ben's `shared` and `hang` and Cy's `two`, which Ben edits too.
 */
import { act, fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';
import { resetHold, type Hold } from '../fakes/heldFirestore';
import {
  PROJECTS, SETTINGS, emitAuth, freshBrowser, loadPage, makeUser, productBody, seedAcceptanceRecord, seedAccountProduct,
  seedAdopted, settle, signInInteractive, type Page,
} from './harness';

export const ANA = makeUser('uid-A', 'Ana Ash');
export const BEN = makeUser('uid-B', 'Ben Birch');

/** Files the page has offered as downloads since `setUp`. */
export const downloads: string[] = [];

/** Before each test: a fresh browser, no answer held, downloads counted. jsdom has no `scrollIntoView`. */
export function freshScene(h: AccountHoisted, s: Hold): void {
  freshBrowser(h);
  resetHold(s);
  downloads.length = 0;
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
}

export const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
export const escape = () => act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
export const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  act(async () => { fireEvent.click(within(root).getAllByRole('button', { name })[0] as HTMLElement); });

/** Ana signed in, the Account dialog closed, the page settled. */
export async function setUp(h: AccountHoisted): Promise<Page> {
  seedAdopted();
  seedAccountProduct(h, 'own-a', 'Ana product', ANA.uid);
  seedAccountProduct(h, 'shared', 'Ben shared', BEN.uid, { [ANA.uid]: 'editor' });
  seedAccountProduct(h, 'hang', 'Ben second', BEN.uid, { [ANA.uid]: 'editor' });
  seedAccountProduct(h, 'two', 'Cy two', 'uid-C', { [ANA.uid]: 'editor', [BEN.uid]: 'editor' });
  h.fs.seed(`${SETTINGS}/${ANA.uid}`, { exportName: 'Ana the exporter', exportId: 'A-1' });
  await seedAcceptanceRecord(h, ANA.uid);
  await seedAcceptanceRecord(h, BEN.uid);
  const page = await loadPage(h);
  await signInInteractive(h, ANA);
  await escape();
  await settle(h, 1);
  return page;
}

/** From the Products page to the Settings tab of the product called `name`. */
export async function openSettingsTab(h: AccountHoisted, name = 'Ana product'): Promise<void> {
  await press(new RegExp(`^Open Structure for ${name}`));
  await settle(h);
  await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'Product Settings' })); });
  await settle(h);
}

/** Leaves `name` from its tile, the question answered yes. */
export async function leaveFromTile(name: string): Promise<void> {
  await press(`Leave ${name}`);
  await press('Leave product', screen.getByRole('dialog'));
}

/** A sharing change of Ana's that has no answer until `s.answer()`, made on the page's own driver. */
export async function heldLeave(page: Page, s: Hold, how: 'made' | 'refused' = 'made'): Promise<void> {
  s.next = how;
  void page.driver()?.leaveProduct('hang').catch(() => {});
  await wait(10);
}

/** Firebase reports `BEN` (a sign-in in another tab), and the page has gone as far as it can. */
export async function benArrives(h: AccountHoisted): Promise<void> {
  await act(async () => { emitAuth(h, BEN); });
  await wait(150);
}

/** Firebase reports nobody (a sign-out in another tab). */
export async function signedOutElsewhere(h: AccountHoisted): Promise<void> {
  await act(async () => { emitAuth(h, null); });
  await settle(h);
}

/** The held answer arrives, and whatever follows it has run. */
export async function answerArrives(h: AccountHoisted, s: Hold): Promise<void> {
  await act(async () => { await s.answer(); });
  await wait(300);
  await settle(h);
}

/**
 * A recorded Connect AI session whose end at a sign-out waits for the returned function. While it waits, the account
 * session is over and its page is still on screen.
 */
export function slowConnectAiEnd(h: AccountHoisted): () => Promise<void> {
  localStorage.setItem('spert_ai_session:own-a', JSON.stringify({ sessionId: 's1', productName: 'x', startedAt: 1 }));
  let free = () => {};
  h.callableGate = new Promise<void>(r => { free = r; });
  return async () => {
    h.callableGate = null;
    await act(async () => { free(); });
    await wait(80);
    await settle(h);
  };
}

/** Every write attempt since `from` at a product or a settings document: `kind id as uid: outcome`. */
export const writesSince = (h: AccountHoisted, from: number): string[] => h.fs.writeLog.slice(from)
  .filter(w => w.path.startsWith(PROJECTS) || w.path.startsWith(SETTINGS))
  .map(w => `${w.kind} ${w.path.split('/')[1]} as ${w.uid}: ${w.outcome}`);

/** Every open window but the Account dialog. */
export const windows = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"]'))
  .filter(d => d.getAttribute('data-sf') !== 'account' && !d.closest('[data-sf="account"]'))
  .map(d => d.querySelector('h2,h3')?.textContent ?? '');

/** The Products page's own notices. */
export const notices = () => Array.from(document.querySelectorAll('main .sf-notice')).map(n => n.querySelector('p')?.textContent ?? '');
export const preview = () => document.querySelector<HTMLElement>('[aria-labelledby="import-preview-heading"]');
export const stillLoading = () => /Loading products/.test(document.querySelector('main')?.textContent ?? '');

export const importFile = (products: [id: string, name: string, extra?: Record<string, unknown>][]) => new File(
  [JSON.stringify(products.map(([id, name, extra]) => ({ id, ...productBody(name, extra) })))], 'products.json', { type: 'application/json' },
);
export const oneProductFile = (id: string, name: string) =>
  new File([JSON.stringify({ id, ...productBody(name) })], 'product.json', { type: 'application/json' });
export async function chooseFile(file: File): Promise<void> {
  const input = document.querySelector('main input[type="file"]') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  await wait(60);
}
export const chooseReplace = async () => {
  for (const r of Array.from(document.querySelectorAll('main input[type="radio"][value="replace"]'))) {
    await act(async () => { fireEvent.click(r); });
  }
};
/** What the write registry still counts, from the page's own module graph. */
export const registered = async () =>
  (await import('../../account/writeRegistry')).outstanding().map(e => `${e.kind} ${e.productId ?? ''}: ${e.state}`);

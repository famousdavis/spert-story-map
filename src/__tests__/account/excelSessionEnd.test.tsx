// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * An Excel export belongs to the account session of the page it was pressed on: when that session has ended before the
 * file is ready, there is no file. A product of this browser, exported while signed out, belongs to no account session,
 * and its file always comes. Through the real app, with the making of the file held.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
const file = vi.hoisted(() => ({ ready: Promise.resolve(), asked: 0 }));
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));
vi.mock('exceljs', async original => {
  const real = (await original<{ default: typeof import('exceljs') }>()).default;
  /** The library's own workbook, whose file is ready when the test says so. */
  function Workbook() {
    const workbook = new real.Workbook();
    const { xlsx } = workbook;
    const writeBuffer = async () => { file.asked++; await file.ready; return xlsx.writeBuffer(); };
    return Object.defineProperty(workbook, 'xlsx', { value: { writeBuffer } });
  }
  return { default: { ...real, Workbook } };
});

import DataSection from '../../components/settings/DataSection';
import { endSession, sessionGeneration } from '../../account/sessionEnd';
import { createLocalStorageDriver } from '../../lib/storageDriver';
import type { Product } from '../../types';
import { TOS_KEY, chipName, emitAuth, loadPage, pressSignOut, productBody, seedAdopted, seedBrowserProduct, settle, signInInteractive } from './harness';
import { ANA, BEN, downloads, escape, freshScene, openSettingsTab, press, setUp, slowConnectAiEnd, wait } from './sessionScene';

vi.setConfig({ testTimeout: 15_000 }); // each test loads the whole app
let isReady: () => void;
beforeEach(() => {
  freshScene(h, s);
  file.asked = 0;
  file.ready = new Promise<void>(resolve => { isReady = resolve; });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Export as Excel pressed, and the file being made. */
async function pressExport(): Promise<void> {
  await press('Export as Excel');
  await vi.waitFor(() => { expect(file.asked).toBe(1); }, { timeout: 5_000 });
}
async function fileIsReady(): Promise<void> {
  isReady();
  await wait(300);
}
const arrives = async (next: typeof BEN | null) => {
  await act(async () => { emitAuth(h, next); });
  await wait(50);
};
const after = (next: typeof BEN | null) => (next ? 'Signed in as Ben. Open account.' : 'Sign in');

it('control: in a session that lasts, the file downloads', async () => {
  await setUp(h);
  await openSettingsTab(h);
  await pressExport();
  expect(downloads).toEqual([]);
  await fileIsReady();
  expect(downloads).toEqual([expect.stringMatching(/^Ana_product_storymap_.*\.xlsx$/)]);
});

it('control: in the next session on the same page, the file downloads', async () => {
  await setUp(h);
  await arrives(null);
  await settle(h);
  await signInInteractive(h, ANA);
  await escape();
  await settle(h, 1);
  await openSettingsTab(h);
  await pressExport();
  await fileIsReady();
  expect(downloads).toEqual([expect.stringMatching(/^Ana_product_storymap_.*\.xlsx$/)]);
});

it('pressed before a sign-out by choice: no file', async () => {
  await setUp(h);
  await openSettingsTab(h);
  await pressExport();
  await pressSignOut(h);
  await settle(h);
  await fileIsReady();
  expect(chipName()).toBe('Sign in');
  expect(downloads).toEqual([]);
});

for (const [then, next] of [['a sign-in following', BEN], ['no sign-in following', null]] as const) {
  it(`pressed before the end, ${then}: no file`, async () => {
    await setUp(h);
    await openSettingsTab(h);
    await pressExport();
    await arrives(next);
    await settle(h);
    await fileIsReady();
    expect(chipName()).toBe(after(next));
    expect(downloads).toEqual([]);
  });

  it(`pressed while the Connect AI session is being ended, ${then}: no file`, async () => {
    await setUp(h);
    await openSettingsTab(h);
    const finish = slowConnectAiEnd(h);
    await arrives(next);
    await pressExport();
    await finish();
    await fileIsReady();
    expect(chipName()).toBe(after(next));
    expect(downloads).toEqual([]);
  });
}

it('the Settings tab opened while the Connect AI session is being ended, then pressed: no file', async () => {
  await setUp(h);
  await press(/^Open Structure for Ana product/);
  await settle(h);
  const finish = slowConnectAiEnd(h);
  await arrives(BEN);
  await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'Product Settings' })); });
  await wait(20);
  await pressExport();
  await finish();
  await fileIsReady();
  expect(chipName()).toBe(after(BEN));
  expect(downloads).toEqual([]);
});

it("a product of this browser, exported while signed out: the file comes also when a sign-in is refused meanwhile", async () => {
  seedAdopted();
  seedBrowserProduct('b1', 'Browser product');
  await loadPage(h);
  await openSettingsTab(h, 'Browser product');
  await pressExport();
  localStorage.setItem(TOS_KEY, 'an earlier version'); // the Terms have changed, and Ana has not agreed to them
  await arrives(ANA);
  await settle(h);
  expect(h.auth.signOuts).toBe(1);
  expect(chipName()).toBe('Sign in');
  await fileIsReady();
  expect(downloads).toEqual([expect.stringMatching(/^Browser_product_storymap_.*\.xlsx$/)]);
});

it('the page shows the next session just before it goes, and the button is pressed then: no file', async () => {
  const product = { id: 'own-a', ...productBody('Ana product') } as unknown as Product;
  const driver = { ...createLocalStorageDriver(), mode: 'cloud' as const };
  const page = (session: number) => <DataSection product={product} driver={driver} updateProduct={() => {}} session={session} />;
  const { rerender } = render(page(sessionGeneration()));
  endSession();
  rerender(page(sessionGeneration()));
  await pressExport();
  await fileIsReady();
  expect(downloads).toEqual([]);
  cleanup();
});

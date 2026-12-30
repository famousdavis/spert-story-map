// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * What a session started stops when the session ends (the account driver's end, and the Products page starting
 * afresh), through the real app: an answer that comes after the end is followed by nothing; a window, a message or an
 * import preview left open on the Products page closes; and the same person signing in again gets a working page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { holdReads, type AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));

import {
  PROJECTS, SETTINGS, TOS_KEY, chipName, emitAuth, pressSignOut, renameOpenProduct, settle, tileNames, tosVersion, type Page,
} from './harness';
import {
  ANA, BEN, answerArrives, benArrives, chooseFile, chooseReplace, downloads, escape, freshScene, heldLeave, importFile,
  leaveFromTile, notices, oneProductFile, openSettingsTab, press, preview, registered, setUp, signedOutElsewhere,
  slowConnectAiEnd, stillLoading, wait, windows, writesSince,
} from './sessionScene';

vi.setConfig({ testTimeout: 15_000 }); // each test loads the whole app
beforeEach(() => freshScene(h, s));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const BENS = ['Ben second', 'Ben shared', 'Cy two'];
const asBen = 'Signed in as Ben. Open account.';
const type = (field: Element | null, value: string) => act(async () => { fireEvent.change(field as Element, { target: { value } }); });
const dialog = () => screen.getByRole('dialog');

/** Every path the page shows until the returned function is called. */
function recordPaths(page: Page): () => string[] {
  const seen = new Set<string>();
  const t = setInterval(() => seen.add(page.path()), 1);
  return () => { clearInterval(t); return [...seen]; };
}

/** Nothing of the ended session is on the page, on its way, or counted as unsent. */
async function pageIsClean(page: Page): Promise<void> {
  expect(chipName()).toBe(asBen);
  expect(tileNames().sort()).toEqual(BENS);
  expect(page.path()).toBe('/');
  expect(stillLoading()).toBe(false);
  expect(windows()).toEqual([]);
  expect(notices()).toEqual([]);
  expect(preview()).toBeNull();
  expect(downloads).toEqual([]);
  expect(await registered()).toEqual([]);
}

describe('an action whose answer comes after the session ended is followed by nothing', () => {
  /** What is on its way when the session ends (`before`), and how it was started. */
  const actions: Record<string, { before: (path: string, call: string) => boolean; run: () => Promise<void> }> = {
    'an edit': {
      before: (p, c) => p === `${PROJECTS}/shared` && c === 'getDoc',
      run: async () => {
        await press('Edit Ben shared');
        await type(dialog().querySelector('input'), 'Renamed');
        await press('Update', dialog());
      },
    },
    'a clone': { before: (p, c) => p === `${PROJECTS}/own-a` && c === 'getDoc', run: () => press('Clone Ana product') },
    'a sample': { before: (p, c) => p === PROJECTS && c === 'getDocsFromServer', run: () => press('Load Sample') },
    'a new product': {
      before: (p, c) => p.startsWith(`${PROJECTS}/`) && c === 'setDoc',
      run: async () => {
        await press('New Product');
        await type(dialog().querySelector('input'), 'Brand new');
        await press('Create', dialog());
      },
    },
    'a delete': {
      before: (p, c) => p === PROJECTS && c === 'getDocsFromServer',
      run: async () => {
        await press('Delete Ana product');
        await press('Delete', screen.getByRole('alertdialog'));
      },
    },
    'an export': { before: p => p === `${PROJECTS}/own-a`, run: () => press('Export Ana product') },
    'an export of all': { before: (p, c) => p === `${SETTINGS}/uid-A` && c === 'getDoc', run: () => press('Export all products as JSON') },
    'an import that adds': {
      before: (p, c) => p === `${PROJECTS}/imp-1` && c === 'setDoc',
      run: async () => {
        await chooseFile(importFile([['imp-1', 'Imported one'], ['shared', 'Ben shared'], ['imp-2', 'Imported two']]));
        await chooseReplace();
        await press('Confirm Import');
        await wait(40);
      },
    },
  };
  for (const [name, a] of Object.entries(actions)) {
    it(name, async () => {
      const page = await setUp(h);
      s.sentBefore = a.before;
      await a.run();
      await wait(10);
      await heldLeave(page, s);
      s.sentBefore = null;
      await benArrives(h);
      const from = h.fs.writeLog.length;
      const paths = recordPaths(page);
      await answerArrives(h, s);
      expect(paths()).toEqual(['/']);
      expect(writesSince(h, from)).toEqual([]);
      await pageIsClean(page);
    });
  }

  it('an export waiting for the settings, with every change answered', async () => {
    await setUp(h);
    const free = holdReads(h, p => p === `${SETTINGS}/uid-A`);
    await press('Export Ana product');
    await wait(30);
    await signedOutElsewhere(h);
    await wait(80);
    expect(chipName()).toBe('Sign in');
    expect(downloads).toEqual([]);
    free();
  });

  for (const [who, next] of [['Ben', BEN], ['nobody', null]] as const) {
    it(`an import that replaces, its read answered while the Connect AI session is being ended (${who} signed in)`, async () => {
      await setUp(h);
      const finish = slowConnectAiEnd(h);
      await chooseFile(importFile([['two', 'Cy two', { description: 'from the file' }]]));
      await chooseReplace();
      const from = h.fs.writeLog.length;
      s.holdRead = 1;
      await press('Confirm Import');
      await wait(20);
      await act(async () => { emitAuth(h, next); });
      await wait(20);
      s.read();
      await wait(40);
      await finish();
      expect(chipName()).toBe(next ? asBen : 'Sign in');
      expect(writesSince(h, from)).toEqual([]);
      expect(h.fs.docs.get(`${PROJECTS}/two`)?.description).toBe('');
    });
  }

  it('an import of two that replace: once the first has no answer, the second is never sent', async () => {
    const page = await setUp(h);
    await chooseFile(importFile([['shared', 'Ben shared', { description: 'file 1' }], ['two', 'Cy two', { description: 'file 2' }]]));
    await chooseReplace();
    s.next = 'made';
    const from = h.fs.writeLog.length;
    await press('Confirm Import');
    await wait(60);
    expect(s.waiting.size).toBe(1);
    await benArrives(h);
    await answerArrives(h, s);
    expect(writesSince(h, from)).toEqual(['update shared as uid-A: ok']);
    expect(h.fs.docs.get(`${PROJECTS}/two`)?.description).toBe('');
    await pageIsClean(page);
  });

  for (const how of ['made', 'refused'] as const) {
    it(`a Leave from a tile, ${how}`, async () => {
      const page = await setUp(h);
      s.next = how;
      await leaveFromTile('Ben second');
      await wait(10);
      expect(s.waiting.size).toBe(1);
      await benArrives(h);
      await answerArrives(h, s);
      await pageIsClean(page);
    });
  }

  it('controls: the same actions in a session that lasts are followed as always', async () => {
    const page = await setUp(h);
    await press('Export Ana product');
    await settle(h);
    expect(downloads).toHaveLength(1);
    await actions['an edit']?.run();
    await settle(h);
    expect(h.fs.docs.get(`${PROJECTS}/shared`)?.name).toBe('Renamed');
    await leaveFromTile('Ben second');
    await settle(h);
    expect(notices()).toEqual(['You left “Ben second”.']);
    await chooseFile(importFile([['imp-1', 'Imported one'], ['two', 'Cy two', { description: 'from the file' }]]));
    await chooseReplace();
    await press('Confirm Import');
    await wait(80);
    await settle(h);
    expect(h.fs.docs.get(`${PROJECTS}/imp-1`)?.owner).toBe(ANA.uid);
    expect(h.fs.docs.get(`${PROJECTS}/two`)?.description).toBe('from the file');
    expect(document.body.textContent).toContain('Import complete: 1 added, 1 replaced.');
    expect(page.path()).toBe('/');
  });
});

describe('what is open on the Products page closes when the session ends', () => {
  /** A click as a browser makes it: focus goes to the button first (jsdom's click leaves it where it was). */
  const clickOn = async (name: string) => {
    act(() => { screen.getByRole('button', { name }).focus(); });
    await press(name);
  };
  const tileColor = () => screen.getByRole('button', { name: /^Tile color for Ana product/ }).getAttribute('aria-label') ?? '';
  const open: Record<string, { run: () => Promise<void>; title: string }> = {
    Share: { run: () => clickOn('Share Ana product'), title: 'Share' },
    Edit: { run: () => clickOn('Edit Ana product'), title: 'Edit Product' },
    Delete: { run: () => clickOn('Delete Ana product'), title: 'Delete Product' },
    Leave: { run: () => clickOn('Leave Ben shared'), title: 'Leave this product?' },
    'New Product': { run: () => clickOn('New Product'), title: 'New Product' },
  };
  for (const [name, w] of Object.entries(open)) {
    it(`the ${name} window, and focus goes to New Product`, async () => {
      await setUp(h);
      await w.run();
      await settle(h, 1);
      expect(windows()[0]).toContain(w.title);
      await signedOutElsewhere(h);
      expect(windows()).toEqual([]);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New Product' }));
      await benArrives(h);
      await settle(h);
      expect(chipName()).toBe(asBen);
      expect(windows()).toEqual([]);
    });
  }

  const newProduct = () => screen.getByRole('button', { name: 'New Product' });
  it('an import preview, and focus goes to New Product', async () => {
    await setUp(h);
    await chooseFile(importFile([['imp-1', 'Imported one']]));
    expect(preview()?.contains(document.activeElement)).toBe(true);
    await signedOutElsewhere(h);
    expect(preview()).toBeNull();
    expect(document.activeElement).toBe(newProduct());
  });

  it("a tile's colors, and focus goes to New Product", async () => {
    await setUp(h);
    await clickOn(tileColor());
    await settle(h, 1);
    expect(windows()).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Tile color' }).contains(document.activeElement)).toBe(true);
    await signedOutElsewhere(h);
    expect(windows()).toEqual([]);
    expect(document.activeElement).toBe(newProduct());
  });

  it('at a change of person, at once: not only when the sign-in that follows has been checked', async () => {
    await setUp(h);
    await press('Edit Ana product');
    expect(windows()).toEqual(['Edit Product']);
    localStorage.setItem(TOS_KEY, 'an earlier version'); // so Ben's Terms record is read
    const free = holdReads(h, p => p === `users/${BEN.uid}`);
    await benArrives(h);
    expect(chipName()).toBe('Account, checking sign-in');
    expect(windows()).toEqual([]);
    free();
    await settle(h);
    expect(chipName()).toBe(asBen);
  });

  it('focus stays where it is when no window was open', async () => {
    await setUp(h);
    const about = screen.getByRole('link', { name: 'About' });
    about.focus();
    await signedOutElsewhere(h);
    expect(document.activeElement).toBe(about);
  });

  it('the "You left" message', async () => {
    await setUp(h);
    await leaveFromTile('Ben second');
    await settle(h);
    expect(notices()).toEqual(['You left “Ben second”.']);
    await signedOutElsewhere(h);
    expect(notices()).toEqual([]);
  });

  it('the result of an import', async () => {
    await setUp(h);
    await chooseFile(importFile([['imp-1', 'Imported one']]));
    await press('Confirm Import');
    await wait(80);
    await settle(h);
    expect(document.body.textContent).toContain('Import complete: 1 added.');
    await signedOutElsewhere(h);
    expect(document.body.textContent).not.toContain('Import complete');
  });
});

describe('an import left open cannot be applied once its session has ended', () => {
  const files = {
    'two new products': { file: () => importFile([['imp-1', 'Imported one'], ['imp-2', 'Imported two']]), replace: false },
    'a product to replace': { file: () => importFile([['two', 'Cy two', { description: 'from the file' }]]), replace: true },
  };
  for (const [name, f] of Object.entries(files)) {
    const opened = async () => {
      const page = await setUp(h);
      await chooseFile(f.file());
      if (f.replace) await chooseReplace();
      expect(preview()).not.toBeNull();
      return page;
    };
    const nothingImported = () => {
      expect(preview()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Confirm Import' })).toBeNull();
      expect(h.fs.docs.has(`${PROJECTS}/imp-1`)).toBe(false);
      expect(h.fs.docs.get(`${PROJECTS}/two`)?.description).toBe('');
      expect(Object.keys(localStorage).filter(k => k.startsWith('rp:local:product_'))).toEqual([]);
    };

    it(`the Products page's preview with ${name}: closed at a change of person`, async () => {
      await opened();
      await benArrives(h);
      await settle(h);
      expect(chipName()).toBe(asBen);
      nothingImported();
    });

    it(`the Products page's preview with ${name}: closed at a sign-out by choice, and while signed out`, async () => {
      await opened();
      // Not Escape: it closes the preview.
      await pressSignOut(h);
      expect(chipName()).toBe('Sign in');
      nothingImported();
      await benArrives(h);
      await settle(h);
      nothingImported();
    });

    it(`the Products page's preview with ${name}: Confirm Import while the Connect AI session is being ended writes nothing`, async () => {
      await opened();
      const finish = slowConnectAiEnd(h);
      await benArrives(h);
      const from = h.fs.writeLog.length;
      const confirm = screen.getByRole('button', { name: 'Confirm Import' });
      await act(async () => { fireEvent.click(confirm); });
      await wait(60);
      await finish();
      expect(chipName()).toBe(asBen);
      expect(writesSince(h, from)).toEqual([]);
      expect(await registered()).toEqual([]);
      nothingImported();
    });

    it(`the Products page's preview with ${name}: Confirm Import once a sign-out by choice is under way writes nothing`, async () => {
      await opened();
      const finish = slowConnectAiEnd(h);
      const confirm = screen.getByRole('button', { name: 'Confirm Import' });
      await pressSignOut(h);
      const from = h.fs.writeLog.length;
      await act(async () => { fireEvent.click(confirm); });
      await wait(60);
      await finish();
      expect(chipName()).toBe('Sign in');
      expect(writesSince(h, from)).toEqual([]);
      nothingImported();
    });
  }

  const question = async () => {
    const page = await setUp(h);
    await openSettingsTab(h, 'Cy two');
    await chooseFile(oneProductFile('whatever', 'From the file'));
    expect(windows()).toEqual(['Replace Product Data']);
    return page;
  };
  const kept = () => {
    expect(windows()).toEqual([]);
    expect(h.fs.docs.get(`${PROJECTS}/two`)?.name).toBe('Cy two');
  };
  it("the Settings page's question: closed at a change of person", async () => {
    const page = await question();
    await benArrives(h);
    await settle(h);
    expect(chipName()).toBe(asBen);
    expect(page.path()).toBe('/');
    kept();
  });
  it("the Settings page's question: closed at a sign-out in another tab", async () => {
    const page = await question();
    await signedOutElsewhere(h);
    expect(chipName()).toBe('Sign in');
    expect(page.path()).toBe('/');
    kept();
  });
  it("the Settings page's question: Replace All Data while the Connect AI session is being ended writes nothing", async () => {
    await question();
    const finish = slowConnectAiEnd(h);
    await benArrives(h);
    const from = h.fs.writeLog.length;
    await press('Replace All Data');
    await wait(60);
    await finish();
    expect(chipName()).toBe(asBen);
    expect(writesSince(h, from)).toEqual([]);
    expect(await registered()).toEqual([]);
    kept();
  });
});

describe('while the Connect AI session is being ended, the page of the ended session', () => {
  for (const [who, next] of [['nobody', null], ['Ben', BEN]] as const) {
    it(`a product opened then goes to Products (${who} signed in)`, async () => {
      const page = await setUp(h);
      const finish = slowConnectAiEnd(h);
      await act(async () => { emitAuth(h, next); });
      await wait(20);
      await press(/^Open Structure for Ana product/);
      await wait(20);
      expect(page.path()).toBe('/product/own-a/structure');
      expect(document.body.textContent).not.toContain('Something went wrong');
      await finish();
      expect(page.path()).toBe('/');
      expect(chipName()).toBe(next ? asBen : 'Sign in');
      expect(document.body.textContent).not.toContain('Something went wrong');
    });
  }

  const connectAi = () => screen.getByRole('button', { name: 'Connect AI' });
  const aiWrites = (from: number) => h.fs.writeLog.slice(from).filter(w => w.path.startsWith('anonymous_sessions'));
  /** Connect AI pressed, and Connect in the window that opens. */
  async function connect(): Promise<void> {
    await act(async () => { fireEvent.click(connectAi()); });
    await press('Connect', dialog());
    await wait(50);
  }
  const notStarted = 'Could not start the AI session. Check your connection and try again.';

  it('Connect AI pressed then makes and stores nothing, and says that it could not start', async () => {
    await setUp(h);
    await openSettingsTab(h);
    const finish = slowConnectAiEnd(h);
    await act(async () => { emitAuth(h, BEN); });
    await wait(20);
    const from = h.fs.writeLog.length;
    await connect();
    expect(dialog().textContent).toContain(notStarted);
    expect(aiWrites(from)).toEqual([]);
    expect(Object.keys(localStorage).filter(k => k.startsWith('spert_ai_'))).toEqual([]);
    await finish();
    expect(chipName()).toBe(asBen);
    expect(windows()).toEqual([]);
    expect(Object.keys(localStorage).filter(k => k.startsWith('spert_ai_'))).toEqual([]);
  });

  it('a product opened then offers no Connect AI', async () => {
    await setUp(h);
    const finish = slowConnectAiEnd(h);
    await act(async () => { emitAuth(h, BEN); });
    await wait(20);
    const from = h.fs.writeLog.length;
    await press(/^Open Structure for Ana product/);
    await wait(20);
    expect(document.querySelector('main')?.textContent).toContain('Loading...');
    expect(connectAi().getAttribute('aria-disabled')).toBe('true');
    await act(async () => { fireEvent.click(connectAi()); });
    await wait(20);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(aiWrites(from)).toEqual([]);
    await finish();
  });

  it('control: once the next session has settled, Connect AI starts on a product opened in it', async () => {
    await setUp(h);
    await openSettingsTab(h);
    const finish = slowConnectAiEnd(h);
    await act(async () => { emitAuth(h, BEN); });
    await finish();
    expect(chipName()).toBe(asBen);
    const from = h.fs.writeLog.length;
    await press(/^Open Structure for Ben shared/);
    await settle(h);
    await connect();
    expect(aiWrites(from).map(w => `${w.kind}: ${w.outcome}`)[0]).toBe('create: ok');
    expect(document.body.textContent).not.toContain(notStarted);
  });

  it('an edit typed then is not sent, and the page says that it may not have saved', async () => {
    await setUp(h);
    await openSettingsTab(h);
    const finish = slowConnectAiEnd(h);
    await act(async () => { emitAuth(h, BEN); });
    await wait(20);
    const from = h.fs.writeLog.length;
    await renameOpenProduct(h, 'Typed late', false);
    await wait(300);
    expect(document.body.textContent).toContain('Changes may not have saved. Check your connection.');
    await finish();
    expect(chipName()).toBe(asBen);
    expect(document.body.textContent).not.toContain('Changes may not have saved');
    expect(writesSince(h, from)).toEqual([]);
    expect(h.fs.docs.get(`${PROJECTS}/own-a`)?.name).toBe('Ana product');
    expect(await registered()).toEqual([]);
  });

  it('the same person signed in again meanwhile gets a list that loads and an edit that saves', async () => {
    const page = await setUp(h);
    const first = page.driver();
    const finish = slowConnectAiEnd(h);
    const current = await tosVersion();
    await act(async () => {
      emitAuth(h, null);
      localStorage.setItem(TOS_KEY, current);
      emitAuth(h, ANA);
    });
    await wait(50);
    await finish();
    // The sign-out's steps took the acceptance with them: Ana's record is read, and is current.
    expect(chipName()).toBe('Signed in as Ana. Open account.');
    expect(stillLoading()).toBe(false);
    expect(tileNames()).toContain('Ana product');
    expect(page.driver()).not.toBe(first);
    await press('Edit Ana product');
    await type(dialog().querySelector('input'), 'Ana, edited');
    await press('Update', dialog());
    await settle(h);
    expect(h.fs.docs.get(`${PROJECTS}/own-a`)?.name).toBe('Ana, edited');
    expect(tileNames()).toContain('Ana, edited');
    await escape();
  });
});

it('a sign-in is always in the current session: its list loads also when a session ended unseen before it', async () => {
  await setUp(h);
  await signedOutElsewhere(h);
  (await import('../../account/sessionEnd')).endSession();
  await benArrives(h);
  await settle(h);
  expect(chipName()).toBe(asBen);
  expect(stillLoading()).toBe(false);
  expect(tileNames().sort()).toEqual(BENS);
});

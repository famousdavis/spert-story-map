// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * A sign-out does not wait for the old Firestore instance to finish closing: each kind of sign-out finishes while a
 * Leave has no answer yet. The old instance is marked ended and the new one made in the same step.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));

import { accountDialog, answerUnsent, chipName, openAccountDialog, pressSignOut, settle, tileNames, until } from './harness';
import {
  benArrives, freshScene, heldLeave, leaveFromTile, press, setUp, signedOutElsewhere, wait, windows,
} from './sessionScene';

vi.setConfig({ testTimeout: 15_000 }); // each test loads the whole app
beforeEach(() => freshScene(h, s));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const ended = () => h.instances.slice(0, -1).every(i => i.terminated);

describe('a sign-out while a Leave has no answer', () => {
  for (const how of ['made', 'refused'] as const) {
    it(`signed out in another tab: finishes before the answer (${how} later)`, async () => {
      const page = await setUp(h);
      await heldLeave(page, s, how);
      await signedOutElsewhere(h);
      expect(s.waiting.size).toBe(1);
      expect(chipName()).toBe('Sign in');
      expect(ended()).toBe(true);
    });

    it(`a change of person: Ben's products show before the answer (${how} later)`, async () => {
      const page = await setUp(h);
      await heldLeave(page, s, how);
      await benArrives(h);
      await settle(h);
      expect(s.waiting.size).toBe(1);
      expect(chipName()).toBe('Signed in as Ben. Open account.');
      expect(tileNames().sort()).toEqual(['Ben second', 'Ben shared', 'Cy two']);
      expect(ended()).toBe(true);
    });
  }

  it('a Leave that is never answered does not keep the next Leave from opening', async () => {
    await setUp(h);
    s.next = 'made';
    await leaveFromTile('Ben second');
    await wait(10);
    await benArrives(h);
    await settle(h);
    expect(s.waiting.size).toBe(1);
    await press('Leave Cy two');
    expect(windows()).toEqual(['Leave this product?']);
  });

  it('by choice: asks about the unsent change after its 5 seconds, then finishes at once', async () => {
    const page = await setUp(h);
    await heldLeave(page, s);
    const d = accountDialog() ?? (await openAccountDialog(h));
    await press('Sign out', d);
    await wait(4_000);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await until(() => screen.queryByRole('alertdialog') !== null, "the unsent changes question");
    await answerUnsent(h, 'Sign out anyway');
    expect(s.waiting.size).toBe(1);
    expect(chipName()).toBe('Sign in');
    expect(h.auth.signOuts).toBe(1);
  });
});

describe('control: a sign-out with every change answered', () => {
  it('finishes, by choice and in another tab, and ends the old instance', async () => {
    await setUp(h);
    expect(await pressSignOut(h)).toBeNull();
    expect(chipName()).toBe('Sign in');
    expect(ended()).toBe(true);
  });
  it('in another tab', async () => {
    await setUp(h);
    await signedOutElsewhere(h);
    expect(chipName()).toBe('Sign in');
    expect(ended()).toBe(true);
  });
});

it('an old instance that does not end cleanly is logged, and nothing is left unhandled', async () => {
  const unhandled: unknown[] = [];
  const note = (e: unknown) => { unhandled.push(e); };
  process.on('unhandledRejection', note);
  try {
    await setUp(h);
    s.failTerminate = true;
    await act(async () => {});
    await signedOutElsewhere(h);
    await wait(20);
    expect(chipName()).toBe('Sign in');
    expect(vi.mocked(console.error).mock.calls.map(c => String(c[0]))).toContain(
      '[spert-account] the old Firestore instance did not end cleanly:');
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', note);
  }
});

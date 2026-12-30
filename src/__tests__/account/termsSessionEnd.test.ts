// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * The two Terms steps that wait for the server check, when the answer comes, that the account session they began in
 * is still the current one: the check at a sign-in stores an acceptance only then, and a record that could not be
 * written is reported only then.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { holdReads, makeUser, resetFirebase, type AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import { termsCheck, writeAcceptanceRecord } from '../../account/authSteps';
import { endSession } from '../../account/sessionEnd';
import { isPendingCurrentFor, isTosAcceptedLocally, setTosPending } from '../../lib/tosHelpers';
import { seedAcceptanceRecord } from './harness';

const ana = makeUser('uid-A', 'Ana Ash') as unknown as User;
const later = (ms = 10) => new Promise(r => setTimeout(r, ms));

beforeEach(() => {
  localStorage.clear();
  resetFirebase(h);
  h.fs.setAuth('uid-A');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the Terms check at a sign-in', () => {
  for (const over of [true, false]) {
    it(over ? 'answered after the session ended: the acceptance is not stored' : 'control: answered in time, it is stored', async () => {
      await seedAcceptanceRecord(h, 'uid-A');
      const free = holdReads(h, p => p === 'users/uid-A');
      const check = termsCheck(ana, false);
      await later();
      if (over) endSession();
      free();
      expect(await check).toBe('read');
      expect(isTosAcceptedLocally()).toBe(!over);
    });
  }
});

describe('an acceptance record the server refuses', () => {
  for (const over of [true, false]) {
    it(over ? 'after the session ended: logged, kept for a later try, and not reported' : 'control: in time, it is reported', async () => {
      setTosPending('uid-A');
      h.refuseWrites = p => (p === 'users/uid-A' ? 'permission-denied' : null);
      const onFailed = vi.fn();
      writeAcceptanceRecord(ana, onFailed);
      if (over) endSession();
      await later();
      expect(vi.mocked(console.error)).toHaveBeenCalled();
      expect(isPendingCurrentFor('uid-A')).toBe(true);
      expect(onFailed).toHaveBeenCalledTimes(over ? 0 : 1);
    });
  }

  it('a record that is made after the session ended still clears what that person owed', async () => {
    setTosPending('uid-A');
    writeAcceptanceRecord(ana, () => {});
    endSession();
    await later();
    expect(h.fs.docs.has('users/uid-A')).toBe(true);
    expect(isPendingCurrentFor('uid-A')).toBe(false);
  });
});

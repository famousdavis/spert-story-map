// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, §4, K6, O8, C-08): the Terms read that SURFACES a failure, the acceptance write that throws, and
 * `tosPending`, which lets a check through without reading only for `{uid: this uid, version: TOS_VERSION}`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ fs: null as unknown as import('../fakes/rulesFirestore').RulesFirestore }));
vi.mock('../../lib/firebase', () => ({
  getDb: () => h.fs.db, auth: null, functionsInstance: null, isFirebaseAvailable: true,
}));
vi.mock('firebase/firestore', async () => {
  const { createRulesFirestore } = await import('../fakes/rulesFirestore');
  h.fs ??= createRulesFirestore();
  return h.fs.module;
});

import {
  clearTosPending, isPendingCurrentFor, isTosPendingVerifyOnce, readTosAcceptance,
  setTosPending, writeTosAcceptance, writeTosAcceptanceOrThrow,
} from '../../lib/tosHelpers';
import { TOS_ACCEPTED_VERSION_KEY, TOS_VERSION } from '../../lib/tosConstants';
import { TOS_PENDING_KEY } from '../../account/keys';
import { endSession } from '../../account/sessionEnd';

const U = 'uU';
const V = 'uV';
const USERS_U = `users/${U}`;

beforeEach(() => {
  h.fs.reset();
  h.fs.setAuth(U);
  localStorage.clear();
});

describe('readTosAcceptance: a failed read is "unknown", never "not accepted" (O8)', () => {
  it('current, when users/{uid} holds this version', async () => {
    h.fs.seed(USERS_U, { tosVersion: TOS_VERSION });
    expect(await readTosAcceptance(U)).toBe('current');
  });

  it('not-current, for another version or no document', async () => {
    h.fs.seed(USERS_U, { tosVersion: '10-05-2026' });
    expect(await readTosAcceptance(U)).toBe('not-current');
    h.fs.reset();
    h.fs.setAuth(U);
    expect(await readTosAcceptance(U)).toBe('not-current');
  });

  it('unknown, when the read fails: offline and not cached, a refused read, any other error', async () => {
    h.fs.seed(USERS_U, { tosVersion: TOS_VERSION });
    h.fs.setOffline(true);
    expect(await readTosAcceptance(U)).toBe('unknown');
    h.fs.setOffline(false);
    h.fs.setAuth(V); // another person's document: refused
    expect(await readTosAcceptance(U)).toBe('unknown');
    h.fs.setAuth(U);
    h.fs.failNext('internal', 'read');
    expect(await readTosAcceptance(U)).toBe('unknown');
  });

  it('unknown with no uid', async () => {
    expect(await readTosAcceptance('')).toBe('unknown');
  });
});

describe('writeTosAcceptanceOrThrow (spert/setup-failed)', () => {
  it('writes the acceptance with appId on a first acceptance, and caches it', async () => {
    await writeTosAcceptanceOrThrow(U, 'google.com');
    expect(h.fs.docs.get(USERS_U)).toMatchObject({ tosVersion: TOS_VERSION, privacyPolicyVersion: TOS_VERSION, appId: 'spert-story-map', authProvider: 'google.com' });
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(TOS_VERSION);
  });

  it('an older acceptance: updates without appId (keeps the first app)', async () => {
    h.fs.seed(USERS_U, { tosVersion: '10-05-2026', appId: 'spert-scheduler', privacyPolicyVersion: 'x', authProvider: 'g', acceptedAt: 1 });
    await writeTosAcceptanceOrThrow(U, 'microsoft.com');
    expect(h.fs.docs.get(USERS_U)).toMatchObject({ tosVersion: TOS_VERSION, appId: 'spert-scheduler', authProvider: 'microsoft.com' });
  });

  it('already current: no write (idempotent)', async () => {
    h.fs.seed(USERS_U, { tosVersion: TOS_VERSION });
    await writeTosAcceptanceOrThrow(U, 'google.com');
    expect(h.fs.writesTo(USERS_U)).toEqual([]);
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(TOS_VERSION);
  });

  it('THROWS when the write fails, and caches nothing; the old function logs and resolves', async () => {
    h.fs.failNext('permission-denied', 'write');
    await expect(writeTosAcceptanceOrThrow(U, 'google.com')).rejects.toMatchObject({ code: 'permission-denied' });
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.fs.failNext('permission-denied', 'write');
    await expect(writeTosAcceptance(U, 'google.com')).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledOnce();
    err.mockRestore();
  });

  it('throws when the read before the write fails', async () => {
    h.fs.setOffline(true);
    await expect(writeTosAcceptanceOrThrow(U, 'google.com')).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('a write that resolves after its session ended caches nothing (review -06)', () => {
  it('a first acceptance: the record is written, but the acceptance is not stored again after the sign-out', async () => {
    const write = writeTosAcceptanceOrThrow(U, 'google.com');
    endSession(); // a sign-out (or change of person) while the write is in flight
    await write;
    expect(h.fs.writesTo(USERS_U)).toHaveLength(1);
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
  });

  it('an already-current record: nothing stored after the sign-out either', async () => {
    h.fs.seed(USERS_U, { tosVersion: TOS_VERSION });
    const write = writeTosAcceptanceOrThrow(U, 'google.com');
    endSession();
    await write;
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBeNull();
  });

  it('control: the same writes in a session that is still current do store it', async () => {
    await writeTosAcceptanceOrThrow(U, 'google.com');
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(TOS_VERSION);
    localStorage.clear();
    await writeTosAcceptanceOrThrow(U, 'google.com'); // now already current
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(TOS_VERSION);
  });
});

describe('tosPending (K6, C-08)', () => {
  it('passes only for {uid: this uid, version: TOS_VERSION}', () => {
    expect(isPendingCurrentFor(U)).toBe(false);
    expect(setTosPending(U)).toBe(true);
    expect(JSON.parse(localStorage.getItem(TOS_PENDING_KEY) ?? 'null')).toEqual({ uid: U, version: TOS_VERSION });
    expect(isPendingCurrentFor(U)).toBe(true);
    expect(isPendingCurrentFor(V)).toBe(false);
  });

  it('a pending write from an older Terms version never passes', () => {
    localStorage.setItem(TOS_PENDING_KEY, JSON.stringify({ uid: U, version: '10-05-2026' }));
    expect(isPendingCurrentFor(U)).toBe(false);
  });

  it("'*' is never a pass; it only asks the first settle to verify once", () => {
    localStorage.setItem(TOS_PENDING_KEY, '*');
    expect(isPendingCurrentFor(U)).toBe(false);
    expect(isTosPendingVerifyOnce()).toBe(true);
  });

  it('anything unreadable is neither a pass nor a verify-once', () => {
    for (const raw of ['{', '"uU"', JSON.stringify({ uid: U }), JSON.stringify({ uid: 1, version: TOS_VERSION }), 'null']) {
      localStorage.setItem(TOS_PENDING_KEY, raw);
      expect(isPendingCurrentFor(U)).toBe(false);
      expect(isTosPendingVerifyOnce()).toBe(false);
    }
  });

  it('clearTosPending removes it, whatever it holds', () => {
    localStorage.setItem(TOS_PENDING_KEY, '*');
    clearTosPending();
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
  });
});

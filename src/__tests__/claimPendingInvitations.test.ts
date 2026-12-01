// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
// v0.59.3 (WI-3): the claim module. The callable, Firebase and the kill switch are mocked; nothing reaches a network.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { User } from 'firebase/auth';

const h = vi.hoisted(() => ({
  enabled: true,
  functions: { __fake: 'functions' } as object | null,
  call: vi.fn(),
}));
vi.mock('../lib/featureFlags', () => ({ get INVITATIONS_ENABLED() { return h.enabled; } }));
vi.mock('../lib/firebase', () => ({ get functionsInstance() { return h.functions; } }));
vi.mock('../lib/callables', () => ({ callClaimPendingInvitations: () => h.call() }));

import { claimPendingInvitationsAndNotify, CLAIM_DOWNGRADED_CODE } from '../lib/claimPendingInvitations';
import { INVITE_CLAIM_SETTLED_EVENT } from '../types';

const unverified = { uid: 'u1', email: 'student@ufl.edu', emailVerified: false } as unknown as User;
const rows = [{ appId: 'spertstorymap', modelId: 'p1', modelName: 'Alpha' }];

let seen: { type: string; detail: unknown }[];
const record = (e: Event) => seen.push({ type: e.type, detail: (e as CustomEvent).detail });
let errorSpy: ReturnType<typeof vi.spyOn>;
let debugSpy: ReturnType<typeof vi.spyOn>;

/** Lets the callable's promise and the module's `.then` run. */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  h.enabled = true;
  h.functions = { __fake: 'functions' };
  h.call = vi.fn(() => Promise.resolve({ claimed: [] }));
  seen = [];
  window.addEventListener('spert:models-changed', record);
  window.addEventListener(INVITE_CLAIM_SETTLED_EVENT, record);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(() => {
  window.removeEventListener('spert:models-changed', record);
  window.removeEventListener(INVITE_CLAIM_SETTLED_EVENT, record);
  vi.restoreAllMocks();
});

describe('the claim module: who is asked', () => {
  it('calls the callable for a sign-in whose email is unverified (every Microsoft sign-in)', async () => {
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(h.call).toHaveBeenCalledTimes(1);
  });

  it('with the kill switch off, does not call and dispatches nothing', async () => {
    h.enabled = false;
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(h.call).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it('with no Functions instance, does not call, dispatches nothing and logs nothing', async () => {
    h.functions = null;
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(h.call).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('never reads the invitation document', () => {
    const source = readFileSync(join(import.meta.dirname, '../lib/claimPendingInvitations.ts'), 'utf8');
    expect(source).not.toMatch(/from 'firebase\/firestore'/);
    expect(source).not.toMatch(/spertsuite_invitations/);
  });
});

describe('the claim module: exactly one event per answer', () => {
  it('rows: spert:models-changed with every row, unchanged, and no settled event', async () => {
    const mixed = [...rows, { appId: 'spertforecaster', modelId: 'f1', modelName: 'Beta' }];
    h.call = vi.fn(() => Promise.resolve({ claimed: mixed }));
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(seen).toEqual([{ type: 'spert:models-changed', detail: { claimed: mixed } }]);
  });

  it('no rows: settled `none` with the address, never spert:models-changed', async () => {
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(seen).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'none', email: 'student@ufl.edu' } }]);
  });

  it('no rows and no address on the account: settled `none` with a null email', async () => {
    claimPendingInvitationsAndNotify({ ...unverified, email: null } as unknown as User);
    await settle();
    expect(seen).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'none', email: null } }]);
  });

  it('an answer without a claimed list counts as no rows', async () => {
    h.call = vi.fn(() => Promise.resolve(undefined));
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(seen).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'none', email: 'student@ufl.edu' } }]);
  });

  it('a rejection: settled `error` with its code, exactly once', async () => {
    h.call = vi.fn(() => Promise.reject(Object.assign(new Error('x'), { code: 'functions/unavailable' })));
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(seen).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'error', code: 'functions/unavailable' } }]);
  });

  it('a rejection with no code settles as `unknown`', async () => {
    h.call = vi.fn(() => Promise.reject(new Error('n/a')));
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(seen).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'error', code: 'unknown' } }]);
  });

  it('never throws synchronously (R11): a callable that throws is settled as a rejection', async () => {
    h.call = vi.fn(() => { throw Object.assign(new Error('sync'), { code: 'functions/internal' }); });
    expect(() => claimPendingInvitationsAndNotify(unverified)).not.toThrow();
    await settle();
    expect(seen).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'error', code: 'functions/internal' } }]);
  });
});

describe('the claim module: logging', () => {
  it('the downgraded code is exactly functions/failed-precondition', () => {
    expect(CLAIM_DOWNGRADED_CODE).toBe('functions/failed-precondition');
  });

  it('functions/failed-precondition is logged at debug, not error', async () => {
    h.call = vi.fn(() => Promise.reject({ code: 'functions/failed-precondition' }));
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(debugSpy).toHaveBeenCalledWith('claimPendingInvitations refused:', 'functions/failed-precondition');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('functions/unauthenticated (the positive control) is logged at error, not debug', async () => {
    h.call = vi.fn(() => Promise.reject({ code: 'functions/unauthenticated' }));
    claimPendingInvitationsAndNotify(unverified);
    await settle();
    expect(errorSpy).toHaveBeenCalledWith('claimPendingInvitations failed:', 'functions/unauthenticated');
    expect(debugSpy).not.toHaveBeenCalled();
  });

  it('every other code is logged at error', async () => {
    for (const code of ['functions/internal', 'functions/unavailable', 'functions/deadline-exceeded', 'unknown']) {
      errorSpy.mockClear();
      h.call = vi.fn(() => Promise.reject({ code }));
      claimPendingInvitationsAndNotify(unverified);
      await settle();
      expect(errorSpy, code).toHaveBeenCalledWith('claimPendingInvitations failed:', code);
    }
    expect(debugSpy).not.toHaveBeenCalled();
  });
});

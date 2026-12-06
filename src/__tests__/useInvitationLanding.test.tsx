// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
// v0.59.3 (WI-3): the invitation landing hook's six states, driven by the two window events the claim module
// dispatches, and (last block) the real claim module driving the real hook with only the callable mocked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import type { User } from 'firebase/auth';

const h = vi.hoisted(() => ({
  user: null as { uid: string } | null,
  firebaseAvailable: true,
  call: vi.fn(),
}));
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => ({ user: h.user, firebaseAvailable: h.firebaseAvailable }) }));
vi.mock('../lib/firebase', () => ({ functionsInstance: { __fake: 'functions' } }));
vi.mock('../lib/callables', () => ({ callClaimPendingInvitations: () => h.call() }));

import { useInvitationLanding, fileClaimedRows, authEdge } from '../hooks/useInvitationLanding';
import { claimPendingInvitationsAndNotify } from '../lib/claimPendingInvitations';
import { INVITE_CLAIM_SETTLED_EVENT, type InviteClaimSettledDetail, type SpertModelsChangedDetail } from '../types';

const KEY = 'spert_invite_token';
const TIMEOUT =
  "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again.";
const TEMPORARY =
  'A temporary problem stopped the invitation from being accepted. Open the link from your invitation email to try again — the invitation is still pending.';
const noneFor = (who: string) =>
  `No pending invitation was found for ${who}. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.`;

type Rows = SpertModelsChangedDetail['claimed'];
const row = (appId: string, modelName = 'Alpha', modelId = 'm1') => ({ appId, modelId, modelName });

const rowsEvent = (claimed: Rows) =>
  act(() => { window.dispatchEvent(new CustomEvent<SpertModelsChangedDetail>('spert:models-changed', { detail: { claimed } })); });
const settledEvent = (detail: InviteClaimSettledDetail) =>
  act(() => { window.dispatchEvent(new CustomEvent<InviteClaimSettledDetail>(INVITE_CLAIM_SETTLED_EVENT, { detail })); });

function mount() {
  return renderHook(() => useInvitationLanding());
}

/** Landing with the key held, then signed in: the hook is `claiming`. */
function signedInClaiming() {
  sessionStorage.setItem(KEY, 'tok');
  const r = mount();
  h.user = { uid: 'u1' };
  r.rerender();
  return r;
}

beforeEach(() => {
  sessionStorage.clear();
  h.user = null;
  h.firebaseAvailable = true;
  h.call = vi.fn(() => Promise.resolve({ claimed: [] }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('pure functions', () => {
  it('fileClaimedRows: this app\'s rows, other apps\', none', () => {
    expect(fileClaimedRows([])).toBeNull();
    expect(fileClaimedRows([row('spertstorymap', 'A'), row('spertforecaster', 'F')])).toEqual({ state: 'claimed', names: ['A'] });
    expect(fileClaimedRows([row('spertforecaster', 'F'), row('spertforecaster', 'G'), row('myscrumbudget', 'M')]))
      .toEqual({ state: 'claimed_elsewhere', apps: ['SPERT Forecaster', 'MyScrumBudget'] });
  });

  it('fileClaimedRows: a blank or missing name is "Untitled" (R9)', () => {
    const missing = { appId: 'spertstorymap', modelId: 'm2' } as unknown as Rows[number];
    expect(fileClaimedRows([row('spertstorymap', ''), missing])).toEqual({ state: 'claimed', names: ['Untitled', 'Untitled'] });
  });

  it('authEdge: only pre_auth moves to claiming; only claiming moves back, by whether the account kept the token', () => {
    expect(authEdge('pre_auth', true, true)).toBe('claiming');
    expect(authEdge('claiming', false, false)).toBe('idle');
    expect(authEdge('claiming', false, true)).toBe('pre_auth');
    for (const s of ['idle', 'claimed', 'claimed_elsewhere', 'failed'] as const) {
      for (const kept of [true, false]) {
        expect(authEdge(s, true, kept), s).toBeNull();
        expect(authEdge(s, false, kept), s).toBeNull();
      }
    }
    expect(authEdge('pre_auth', false, true)).toBeNull();
    expect(authEdge('claiming', true, true)).toBeNull();
  });
});

describe('landing and sign-in', () => {
  it('no key: idle', () => {
    expect(mount().result.current.state).toBe('idle');
  });

  it('?invite= in the URL: captured, stripped, pre_auth; no storage-mode switch exists any more (v0.62.0, §10)', () => {
    history.replaceState(null, '', '/?invite=abc&x=1');
    const r = mount();
    expect(r.result.current.state).toBe('pre_auth');
    expect(sessionStorage.getItem(KEY)).toBe('abc');
    expect(window.location.search).toBe('?x=1');
    expect(localStorage.getItem('spert-storage-mode')).toBeNull();
    history.replaceState(null, '', '/');
  });

  it('a held key: pre_auth, and sign-in moves it to claiming', () => {
    sessionStorage.setItem(KEY, 'tok');
    const r = mount();
    expect(r.result.current.state).toBe('pre_auth');
    h.user = { uid: 'u1' };
    r.rerender();
    expect(r.result.current.state).toBe('claiming');
    expect(r.result.current.failureMessage).toBeNull();
  });

  it('a sign-out during claiming that cleared the token (by choice, a change of person): idle (R2, narrowed)', () => {
    const r = signedInClaiming();
    sessionStorage.removeItem(KEY); // the account clears it before signing out
    h.user = null;
    r.rerender();
    expect(r.result.current.state).toBe('idle');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a sign-out during claiming that kept the token (Terms, elsewhere): back to pre_auth, the token never consumed here', () => {
    const r = signedInClaiming();
    h.user = null;
    r.rerender();
    expect(r.result.current.state).toBe('pre_auth');
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
  });

  it('dismiss: idle, key consumed', () => {
    const r = signedInClaiming();
    act(() => r.result.current.dismiss());
    expect(r.result.current.state).toBe('idle');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe('rows (spert:models-changed)', () => {
  it('this app\'s rows: claimed, naming only this app\'s, and the key is consumed', () => {
    const r = signedInClaiming();
    rowsEvent([row('spertstorymap', 'Alpha'), row('spertforecaster', 'Fore'), row('spertstorymap', 'Beta', 'm2')]);
    expect(r.result.current.state).toBe('claimed');
    expect(r.result.current.claimedNames).toEqual(['Alpha', 'Beta']);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a row for this app with an empty name: claimed, "Untitled", key consumed (R9)', () => {
    const r = signedInClaiming();
    rowsEvent([row('spertstorymap', '')]);
    expect(r.result.current.state).toBe('claimed');
    expect(r.result.current.claimedNames).toEqual(['Untitled']);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('only SPERT Forecaster rows: claimed_elsewhere naming it once', () => {
    const r = signedInClaiming();
    rowsEvent([row('spertforecaster', 'F1'), row('spertforecaster', 'F2', 'm2')]);
    expect(r.result.current.state).toBe('claimed_elsewhere');
    expect(r.result.current.claimedElsewhereApps).toEqual(['SPERT Forecaster']);
    expect(r.result.current.claimedNames).toEqual([]);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('two other apps: both, in claim order', () => {
    const r = signedInClaiming();
    rowsEvent([row('spertforecaster'), row('myscrumbudget'), row('spertforecaster')]);
    expect(r.result.current.claimedElsewhereApps).toEqual(['SPERT Forecaster', 'MyScrumBudget']);
  });

  it('a row carrying the consent id spert-story-map is another app\'s (note 4)', () => {
    const r = signedInClaiming();
    rowsEvent([row('spert-story-map', 'Alpha')]);
    expect(r.result.current.state).toBe('claimed_elsewhere');
    expect(r.result.current.claimedElsewhereApps).toEqual(['spert-story-map']);
  });

  it('rows arriving while still pre_auth (the ordering trap) reach claimed, and sign-in does not overwrite it', () => {
    sessionStorage.setItem(KEY, 'tok');
    const r = mount();
    rowsEvent([row('spertstorymap', 'Alpha')]);
    expect(r.result.current.state).toBe('claimed');
    h.user = { uid: 'u1' };
    r.rerender();
    expect(r.result.current.state).toBe('claimed');
  });

  it('without the key, rows show nothing (R1, as before)', () => {
    h.user = { uid: 'u1' };
    const r = mount();
    rowsEvent([row('spertstorymap', 'Alpha')]);
    expect(r.result.current.state).toBe('idle');
    rowsEvent([row('spertforecaster', 'F')]);
    expect(r.result.current.state).toBe('idle');
  });
});

describe('settlements (spert:invite-claim-settled)', () => {
  const cases: [InviteClaimSettledDetail, string][] = [
    [{ outcome: 'none', email: 's@ufl.edu' }, noneFor('s@ufl.edu')],
    [{ outcome: 'none', email: null }, noneFor('the account you signed in with')],
    [{ outcome: 'none', email: '' }, noneFor('the account you signed in with')],
    [{ outcome: 'error', code: 'functions/failed-precondition' },
      "Invitations can't be accepted with this sign-in method because its email address isn't verified. Sign in with Google or Microsoft instead."],
    [{ outcome: 'error', code: 'functions/unauthenticated' },
      'Your session expired before the invitation could be accepted. Sign in again, then open the link from your invitation email.'],
    [{ outcome: 'error', code: 'functions/unavailable' }, TEMPORARY],
    [{ outcome: 'error', code: 'functions/internal' }, TEMPORARY],
    [{ outcome: 'error', code: 'functions/deadline-exceeded' }, TEMPORARY],
    [{ outcome: 'error', code: 'unknown' }, TIMEOUT],
  ];

  it.each(cases)('with the key, %j reaches failed with its own wording and consumes the key', (detail, wording) => {
    const r = signedInClaiming();
    settledEvent(detail);
    expect(r.result.current.state).toBe('failed');
    expect(r.result.current.failureMessage).toBe(wording);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('without the key, a settlement shows nothing (R1)', () => {
    h.user = { uid: 'u1' };
    const r = mount();
    settledEvent({ outcome: 'none', email: 's@ufl.edu' });
    settledEvent({ outcome: 'error', code: 'functions/internal' });
    expect(r.result.current.state).toBe('idle');
    expect(r.result.current.failureMessage).toBeNull();
  });

  it('a settlement while still pre_auth (the ordering trap) reaches failed, and sign-in does not overwrite it', () => {
    sessionStorage.setItem(KEY, 'tok');
    const r = mount();
    expect(r.result.current.state).toBe('pre_auth');
    settledEvent({ outcome: 'none', email: 's@ufl.edu' });
    expect(r.result.current.state).toBe('failed');
    h.user = { uid: 'u1' };
    r.rerender();
    expect(r.result.current.state).toBe('failed');
    expect(r.result.current.failureMessage).toBe(noneFor('s@ufl.edu'));
  });
});

describe('the 30-second timer', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));

  it('no answer: failed at 30 s with the timeout wording, and the key is consumed', () => {
    const r = signedInClaiming();
    act(() => { vi.advanceTimersByTime(29_999); });
    expect(r.result.current.state).toBe('claiming');
    act(() => { vi.advanceTimersByTime(1); });
    expect(r.result.current.state).toBe('failed');
    expect(r.result.current.failureMessage).toBe(TIMEOUT);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a settlement cancels it', () => {
    const r = signedInClaiming();
    act(() => { vi.advanceTimersByTime(10_000); });
    settledEvent({ outcome: 'error', code: 'functions/unavailable' });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(r.result.current.state).toBe('failed');
    expect(r.result.current.failureMessage).toBe(TEMPORARY);
  });

  it('rows cancel it', () => {
    const r = signedInClaiming();
    rowsEvent([row('spertstorymap', 'Alpha')]);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(r.result.current.state).toBe('claimed');
  });

  it('it does not run before sign-in', () => {
    sessionStorage.setItem(KEY, 'tok');
    const r = mount();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(r.result.current.state).toBe('pre_auth');
  });
});

describe('wiring: the real claim module drives the real hook (callable mocked)', () => {
  const unverified = { uid: 'u1', email: 'student@ufl.edu', emailVerified: false } as unknown as User;
  const flush = () => act(() => new Promise<void>((res) => setTimeout(res, 0)));

  it('an empty answer reaches failed with outcome 3\'s wording', async () => {
    const r = signedInClaiming();
    claimPendingInvitationsAndNotify(unverified);
    await flush();
    expect(r.result.current.state).toBe('failed');
    expect(r.result.current.failureMessage).toBe(noneFor('student@ufl.edu'));
  });

  it('a refusal reaches failed with its code\'s wording', async () => {
    h.call = vi.fn(() => Promise.reject({ code: 'functions/internal' }));
    const r = signedInClaiming();
    claimPendingInvitationsAndNotify(unverified);
    await flush();
    expect(r.result.current.state).toBe('failed');
    expect(r.result.current.failureMessage).toBe(TEMPORARY);
  });

  it('this app\'s rows reach claimed', async () => {
    h.call = vi.fn(() => Promise.resolve({ claimed: [row('spertstorymap', 'Alpha')] }));
    const r = signedInClaiming();
    claimPendingInvitationsAndNotify(unverified);
    await flush();
    expect(r.result.current.state).toBe('claimed');
    expect(r.result.current.claimedNames).toEqual(['Alpha']);
  });

  it('the claim settling before sign-in reaches the hook in pre_auth (the claim fires before setUser)', async () => {
    sessionStorage.setItem(KEY, 'tok');
    const r = mount();
    claimPendingInvitationsAndNotify(unverified);
    await flush();
    h.user = { uid: 'u1' };
    r.rerender();
    expect(r.result.current.state).toBe('failed');
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
//
// The December 31, 2026 editions of the Terms of Service and Privacy Policy.
// A returning user whose acceptance names the October 26 editions ('10-26-2026', the old version)
// must be signed out, so the next sign-in asks them to accept again; a user whose
// acceptance names the December 31 editions ('12-31-2026', the current version) must be let through.
// These run the real AuthProvider and tosHelpers; only the Firebase edges and the
// account's shared sign-out steps are replaced. Since v0.62.0 (ACCOUNT-CONTRACT §9.1)
// a current stored acceptance passes without a read, and the record is written after
// an interactive sign-in, not at every load. The version strings are written out on purpose:
// importing TOS_VERSION would make every case pass whatever the constant said.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, act, cleanup } from '@testing-library/react';

const hoisted = vi.hoisted(() => ({
  listener: null as ((user: unknown) => Promise<void>) | null,
  /** The tosVersion on the user's acceptance record, or null when there is no record. */
  onRecord: null as string | null,
  signOutCleanupMock: vi.fn(() => Promise.resolve()),
  setDocMock: vi.fn((..._args: unknown[]) => Promise.resolve()),
  user: null as unknown,
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, listener: (user: unknown) => Promise<void>) => {
    hoisted.listener = listener;
    return () => {
      hoisted.listener = null;
    };
  },
  // The popup: Firebase reports the user to the observer first, then the popup resolves.
  signInWithPopup: vi.fn(async () => {
    await hoisted.listener?.(hoisted.user);
    return { user: hoisted.user };
  }),
  signOut: vi.fn(() => Promise.resolve()),
  GoogleAuthProvider: class { setCustomParameters() {} },
  OAuthProvider: class { setCustomParameters() {} },
}));

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
  getDoc: () => Promise.resolve({
    exists: () => hoisted.onRecord !== null,
    data: () => ({ tosVersion: hoisted.onRecord }),
  }),
  setDoc: hoisted.setDocMock,
  serverTimestamp: () => ({ __ts: true }),
}));

vi.mock('../lib/firebase', () => ({
  auth: { __fake: 'auth' },
  getDb: (() => { const d = { __fake: 'db' }; return () => d; })(),
  // v0.59.3 (WI-3): the claim module reads it. Non-null, so these tests still reach the refusing callable as before.
  functionsInstance: { __fake: 'functions' },
  isFirebaseAvailable: true,
}));

vi.mock('../lib/callables', () => ({
  callClaimPendingInvitations: vi.fn(() => Promise.reject(new Error('n/a'))),
}));

vi.mock('../account/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../account/session')>()),
  runSharedSteps: hoisted.signOutCleanupMock,
}));

vi.mock('../lib/aiSessionTeardown', () => ({
  endAiSessionForSignOut: vi.fn(() => Promise.resolve()), retryPendingSessionEnds: vi.fn(() => Promise.resolve()),
}));

import { AuthProvider, useAuth } from '../lib/AuthProvider';
import { cacheTosAcceptance } from '../lib/tosHelpers';
import { TOS_ACCEPTED_VERSION_KEY } from '../lib/tosConstants';

const OCTOBER_26 = '10-26-2026';
const DECEMBER_31 = '12-31-2026';

const user = {
  uid: 'terms-uid',
  email: 'u@example.com',
  displayName: 'U',
  photoURL: null,
  emailVerified: true,
  providerData: [{ providerId: 'google.com' }],
};

hoisted.user = user;

async function signIn() {
  const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
  const auth = renderHook(() => useAuth(), { wrapper }).result;
  await act(async () => {
    await hoisted.listener?.(user);
  });
  return auth;
}

function termsWrites() {
  return hoisted.setDocMock.mock.calls.filter(([ref]) => (ref as { path: string }).path === `users/${user.uid}`);
}

beforeEach(() => {
  localStorage.clear();
  hoisted.onRecord = null;
  hoisted.signOutCleanupMock.mockClear();
  hoisted.setDocMock.mockClear();
});

afterEach(cleanup);

describe('Terms and Privacy Policy, December 31, 2026: who is asked to accept again', () => {
  it('a user whose cached acceptance and record name the October 26 editions is signed out, to accept again', async () => {
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, OCTOBER_26);
    hoisted.onRecord = OCTOBER_26;

    const auth = await signIn();

    expect(hoisted.signOutCleanupMock).toHaveBeenCalledTimes(1);
    // §8.2: the shared steps sign out and remove the hint and the stored acceptance, and keep tosPending.
    expect(hoisted.signOutCleanupMock).toHaveBeenCalledWith({ signOut: true, removeHint: true, byChoice: false });
    expect(auth.current.user).toBeNull();
    expect(auth.current.notice?.kind).toBe('terms');
  });

  it('a user with no cached acceptance whose record names the October 26 editions is signed out, to accept again', async () => {
    hoisted.onRecord = OCTOBER_26;

    const auth = await signIn();

    expect(hoisted.signOutCleanupMock).toHaveBeenCalledTimes(1);
    expect(auth.current.user).toBeNull();
  });

  it('a user whose cached acceptance and record name the December 31 editions is let through, with nothing rewritten', async () => {
    localStorage.setItem(TOS_ACCEPTED_VERSION_KEY, DECEMBER_31);
    hoisted.onRecord = DECEMBER_31;

    const auth = await signIn();

    expect(hoisted.signOutCleanupMock).not.toHaveBeenCalled();
    expect(auth.current.user?.uid).toBe(user.uid);
    expect(termsWrites()).toHaveLength(0);
  });

  it('a user with no cached acceptance whose record names the December 31 editions is let through, and cached', async () => {
    hoisted.onRecord = DECEMBER_31;

    const auth = await signIn();

    expect(hoisted.signOutCleanupMock).not.toHaveBeenCalled();
    expect(auth.current.user?.uid).toBe(user.uid);
    expect(localStorage.getItem(TOS_ACCEPTED_VERSION_KEY)).toBe(DECEMBER_31);
  });

  it('accepting over an October 26 record records the December 31 Terms and Privacy Policy (an interactive sign-in)', async () => {
    cacheTosAcceptance(); // what the Terms dialog does before the popup
    hoisted.onRecord = OCTOBER_26;

    const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
    const auth = renderHook(() => useAuth(), { wrapper }).result;
    await act(async () => { await auth.current.requestSignIn('google'); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });

    expect(hoisted.signOutCleanupMock).not.toHaveBeenCalled();
    expect(auth.current.user?.uid).toBe(user.uid);
    expect(termsWrites()).toHaveLength(1);
    expect(termsWrites()[0]?.[1]).toMatchObject({ tosVersion: DECEMBER_31, privacyPolicyVersion: DECEMBER_31 });
  });
});

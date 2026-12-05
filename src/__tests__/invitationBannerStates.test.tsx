// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
// v0.59.3 (WI-3): the invitation banner's states after sign-in, and its one root element. The first block mocks the
// hook to step through every state, including the one-commit `pre_auth` with a user (R10); the second drives the
// REAL hook with the two window events, so the transitions are the ones a person gets.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({
  mockHook: true,
  landing: { state: 'idle', claimedNames: [] as string[], claimedElsewhereApps: [] as string[], failureMessage: null as string | null },
  user: null as { uid: string } | null,
  mode: 'local' as 'local' | 'cloud',
}));
vi.mock('../hooks/useInvitationLanding', async (importOriginal) => {
  const real = await importOriginal<typeof import('../hooks/useInvitationLanding')>();
  return { ...real, useInvitationLanding: () => (h.mockHook ? { ...h.landing, dismiss: () => {} } : real.useInvitationLanding()) };
});
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => ({ user: h.user, firebaseAvailable: true }) }));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => ({ mode: h.mode, switchMode: () => {} }) }));
vi.mock('../lib/storage', () => ({ loadProductIndex: () => [] }));
vi.mock('../hooks/useSignInWithTosGate', () => ({
  useSignInWithTosGate: () => ({ signIn: () => {}, authError: null, showTosConsent: false, onTosCancel: () => {}, onTosAccepted: () => {} }),
}));

import InvitationBanner from '../components/ui/InvitationBanner';
import { INVITE_CLAIM_SETTLED_EVENT } from '../types';
import { req } from './testHelpers';

const root = () => req(document.querySelector<HTMLElement>('.sf-notice'), 'the invitation notice');
const classes = () => root().className.split(/\s+/);
const said = () => (root().textContent ?? '').replace(/\s+/g, ' ');

beforeEach(() => {
  sessionStorage.clear();
  h.mockHook = true;
  h.landing = { state: 'idle', claimedNames: [], claimedElsewhereApps: [], failureMessage: null };
  h.user = null;
  h.mode = 'local';
});
afterEach(() => cleanup());

describe('the banner\'s states (hook mocked)', () => {
  it('claiming: info, "Verifying invitation…", the frame\'s Dismiss', () => {
    h.landing.state = 'claiming';
    h.user = { uid: 'u1' };
    render(<InvitationBanner />);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--info']);
    expect(said()).toContain('Verifying invitation…');
    expect(Array.from(root().querySelectorAll('button')).map(b => [b.textContent, b.className])).toEqual([['Dismiss', 'sf-notice-dismiss']]);
  });

  it('pre_auth with a signed-in user is shown as claiming (R10), never the old "couldn\'t match"', () => {
    h.landing.state = 'pre_auth';
    h.user = { uid: 'u1' };
    render(<InvitationBanner />);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--info']);
    expect(said()).toContain('Verifying invitation…');
    expect(said()).not.toContain("couldn't match");
  });

  it('claimed_elsewhere: success, naming the other app', () => {
    h.landing.state = 'claimed_elsewhere';
    h.landing.claimedElsewhereApps = ['SPERT Forecaster'];
    render(<InvitationBanner />);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--success']);
    expect(said()).toContain('Your invitation was accepted in SPERT Forecaster, not in SPERT Story Map. Open SPERT Forecaster to see it.');
  });

  it('failed: caution, with the hook\'s sentence', () => {
    h.landing.state = 'failed';
    h.landing.failureMessage = 'The hook says so.';
    render(<InvitationBanner />);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(said()).toContain('The hook says so.');
  });

  it('one root, one live region: invited → signed in → claiming → failed (R10)', () => {
    h.landing.state = 'pre_auth';
    const r = render(<InvitationBanner />);
    const first = root();
    expect(first.getAttribute('role')).toBe('status');
    expect(first.getAttribute('aria-live')).toBe('polite');
    expect(said()).toContain('Sign in to accept the invitation.');

    h.user = { uid: 'u1' };
    r.rerender(<InvitationBanner />);
    expect(root()).toBe(first);
    expect(said()).toContain('Verifying invitation…');

    h.landing = { ...h.landing, state: 'claiming' };
    r.rerender(<InvitationBanner />);
    expect(root()).toBe(first);
    expect(said()).toContain('Verifying invitation…');

    h.landing = { ...h.landing, state: 'failed', failureMessage: 'Refused.' };
    r.rerender(<InvitationBanner />);
    expect(root()).toBe(first);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(first.getAttribute('role')).toBe('status');
    expect(first.getAttribute('aria-live')).toBe('polite');
    expect(said()).toContain('Refused.');
  });
});

describe('the banner with the real hook', () => {
  it('keeps one root from the invitation to the claim\'s answer, and says each step', () => {
    h.mockHook = false;
    sessionStorage.setItem('spert_invite_token', 'tok');
    const r = render(<InvitationBanner />);
    const first = root();
    expect(said()).toContain('Sign in to accept the invitation.');

    h.user = { uid: 'u1' };
    r.rerender(<InvitationBanner />);
    expect(root()).toBe(first);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--info']);
    expect(said()).toContain('Verifying invitation…');

    act(() => {
      window.dispatchEvent(new CustomEvent(INVITE_CLAIM_SETTLED_EVENT, { detail: { outcome: 'none', email: 's@ufl.edu' } }));
    });
    expect(root()).toBe(first);
    expect(classes()).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(said()).toContain(
      'No pending invitation was found for s@ufl.edu. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.');
  });

  it('this app\'s rows: the claimed sentence as before, with the Local hint', () => {
    h.mockHook = false;
    sessionStorage.setItem('spert_invite_token', 'tok');
    h.user = { uid: 'u1' };
    render(<InvitationBanner />);
    act(() => {
      window.dispatchEvent(new CustomEvent('spert:models-changed', {
        detail: { claimed: [{ appId: 'spertstorymap', modelId: 'm1', modelName: 'Alpha' }, { appId: 'spertforecaster', modelId: 'f', modelName: 'Fore' }] },
      }));
    });
    expect(classes()).toEqual(['sf-notice', 'sf-notice--success']);
    expect(said()).toContain('You now have access to: Alpha');
    expect(said()).not.toContain('Fore');
    expect(said()).toContain('Switch to Cloud Storage in Settings to view it.');
  });
});

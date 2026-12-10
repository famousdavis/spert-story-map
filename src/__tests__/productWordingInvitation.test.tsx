// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
// v0.55.9 (BRIEF_product-rename-v3 D3, D10, D10a): the invitation banner, through the real component
// with the landing state and sign-in mocked (never a real sign-in). v0.62.0 (ACCOUNT-CONTRACT §10): the
// signed-out words are the account module's, and the claimed line has no local-mode tail.
import { describe, it, expect, vi, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, cleanup } from '@testing-library/react';

const state = vi.hoisted(() => ({
  landing: { state: 'idle', claimedNames: [] } as { state: string; claimedNames: string[]; failureMessage?: string },
  user: null as { uid: string } | null,
}));
vi.mock('../hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ ...state.landing, dismiss: () => {} }),
}));
vi.mock('../lib/AuthProvider', () => ({
  useAuth: () => ({ user: state.user, status: state.user ? 'signedIn' : 'signedOut', firebaseAvailable: true, signingIn: null }),
}));

import InvitationBanner from '../components/ui/InvitationBanner';

afterEach(() => { cleanup(); state.user = null; });

const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');

describe('the invitation banner', () => {
  it('signed out: the account module\'s invitation line, the product noun, and the two sign-in buttons (§10)', () => {
    state.landing = { state: 'pre_auth', claimedNames: [] };
    render(<InvitationBanner />);
    expect(text()).toContain("You've been invited to a SPERT® Story Map product. Sign in with the email address that received this invitation.");
    expect(screen.getByRole('button', { name: /Sign in with Google/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign in with Microsoft/ })).toBeInTheDocument();
    expect(text()).not.toContain('Sign in to accept the invitation.');
  });

  it('claimed, one name: the claim line, and no local-mode tail (§10: every local-mode tail is deleted)', () => {
    state.landing = { state: 'claimed', claimedNames: ['Alpha'] };
    render(<InvitationBanner />);
    expect(text()).toContain('You now have access to: Alpha');
    expect(text()).not.toContain('Switch to Cloud Storage');
  });

  it('claimed, two names: both named, and no local-mode tail', () => {
    state.landing = { state: 'claimed', claimedNames: ['Alpha', 'Beta'] };
    render(<InvitationBanner />);
    expect(text()).toContain('You now have access to: Alpha, Beta');
    expect(text()).not.toContain('Switch to Cloud Storage');
  });

  // v0.59.3 (WI-3): "We couldn't match this invitation… ask the person who invited you to resend" is gone. It showed
  // while the claim was still running, and Resend re-sends the same pending invitation. A claim that finds nothing
  // now says so, and still asks the person who invited you (D3, A58), for a new one.
  it('signed in, claim in flight: verifying, never the old "couldn\'t match"', () => {
    state.landing = { state: 'pre_auth', claimedNames: [] };
    state.user = { uid: 'me' };
    render(<InvitationBanner />);
    expect(text()).toContain('Verifying invitation…');
    expect(text()).not.toContain("couldn't match");
  });

  it('signed in, no invitation found: ask the person who invited you (D3, A58)', () => {
    state.landing = { state: 'failed', claimedNames: [], failureMessage:
      'No pending invitation was found for s@ufl.edu. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.' };
    state.user = { uid: 'me' };
    render(<InvitationBanner />);
    expect(text()).toContain('or ask the person who invited you to send a new one.');
  });
});

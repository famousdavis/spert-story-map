// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * N6 (FRAME26, v0.57.0, D12): every notice is the frame's `.sf-notice`, in the variant that matches what it says, and
 * its "Got it" or "Dismiss" is the frame's `.sf-notice-dismiss` (28 px, outlined). Its other buttons keep their own
 * look: the invitation's two sign-in buttons and the teardown's "Try again". The notice root carries no ground, border,
 * padding or margin of its own, so the variant's colours are the ones that show; the product's notice (a part of the
 * product left out on load) adds only `.sf-below`, because it sits under the product's heading row, not in the slot.
 * v0.62.0 (ACCOUNT-CONTRACT §11.1): the account's notices (Terms sign-out, signed out elsewhere, the moved line, the
 * candidates line) replace the Terms banner and the Local store's fold banner.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import type { ReactElement } from 'react';

const inv = vi.hoisted(() => ({
  state: 'idle' as 'idle' | 'pre_auth' | 'claiming' | 'claimed' | 'claimed_elsewhere' | 'failed',
  user: null as null | { uid: string },
  firebase: true,
  notice: null as null | { kind: 'terms' | 'elsewhere'; held: boolean; lost: boolean },
}));
const teardown = vi.hoisted(() => ({ pending: null as string | null }));
const store = vi.hoisted(() => ({ value: { mode: 'local', driver: { loadPreferences: () => Promise.resolve({}) } } }));
vi.mock('../hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({
    state: inv.state, claimedNames: ['Alpha'], claimedElsewhereApps: ['SPERT Forecaster'],
    failureMessage: inv.state === 'failed' ? 'No pending invitation was found for s@ufl.edu.' : null, dismiss: () => {},
  }),
}));
vi.mock('../lib/AuthProvider', () => ({
  useAuth: () => ({
    user: inv.user, status: inv.user ? 'signedIn' : 'signedOut', firebaseAvailable: inv.firebase, signingIn: null,
    notice: inv.notice, dismissNotice: () => {},
  }),
}));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => store.value }));
vi.mock('../lib/aiSessionTeardown', () => ({
  AI_TEARDOWN_CHANGED_EVENT: 'spert:ai-teardown-changed',
  getPendingAiTeardownSessionId: () => teardown.pending,
  getPendingSessionEnds: () => [],
  retryPendingAiTeardown: () => Promise.resolve(false),
  clearPendingAiTeardown: () => {},
}));

import FirstRunBanner from '../components/ui/FirstRunBanner';
import LocalStorageCaution from '../components/ui/LocalStorageCaution';
import InvitationBanner from '../components/ui/InvitationBanner';
import AiTeardownBanner from '../components/ui/AiTeardownBanner';
import CloudLoadNotice from '../components/ui/CloudLoadNotice';
import { CandidatesLine, MovedLineNotice, SignOutNotice } from '../components/account/AccountNotices';
import { AccountContext, useAccount, type AccountContextValue } from '../contexts/accountContext';
import { resetLocalCaution } from '../lib/localCaution';
import { addMovedLine } from '../account/records';
import { reportGuardedLoad, dismissGuardedLoad } from '../lib/cloudLoadNotices';
import type { Candidate } from '../account/perAccount';
import { req } from './testHelpers';

beforeEach(() => {
  localStorage.clear();
  resetLocalCaution();
  inv.state = 'idle';
  inv.user = null;
  inv.firebase = true;
  inv.notice = null;
  teardown.pending = null;
});

afterEach(() => {
  cleanup();
  dismissGuardedLoad('p1');
});

/** The candidates line, signed in, with one counted candidate (the provider stood in for). */
function WithCandidates() {
  const base = useAccount();
  const c = { key: 'local:a', counted: true, mayAlready: false, dismissed: false, src: 'local', id: 'a', name: 'A', fp: 'f' } as unknown as Candidate;
  const value: AccountContextValue = {
    ...base, accountLoad: 'ready',
    phase: { candidates: [c], counted: 1, mayAlready: [], held: [], openOffer: null, pending: [], unreadable: [] },
  };
  return <AccountContext.Provider value={value}><CandidatesLine /></AccountContext.Provider>;
}

const OWN_BOX = /^(?:bg-|border|rounded|p[xytrbl]?-|m[xytrbl]?-|-m|shadow|max-w-|mx-)/;

/** Render one notice and read it: its root, its classes, and which buttons are the frame's dismiss. */
async function notice(el: ReactElement, text: RegExp) {
  render(el);
  const root = req((await screen.findByText(text)).closest<HTMLElement>('.sf-notice'), 'the notice root');
  const cls = root.className.split(/\s+/);
  const buttons = Array.from(root.querySelectorAll('button'));
  return {
    cls,
    own: cls.filter(c => OWN_BOX.test(c)),
    dismiss: buttons.filter(b => b.className === 'sf-notice-dismiss').map(b => b.textContent),
    others: buttons.filter(b => b.className !== 'sf-notice-dismiss').map(b => b.textContent?.trim()),
  };
}

describe('the notices (contract §3, §6; D12)', () => {
  it('the terms notice: info; "Got it" is the frame\'s dismiss', async () => {
    const n = await notice(<FirstRunBanner />, /SPERT® Suite web apps are free to use/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--info']);
    expect(n.dismiss).toEqual(['Got it']);
  });

  it('the local-storage caution: caution; "Got it" is the frame\'s dismiss', async () => {
    const n = await notice(<LocalStorageCaution />, /Your data exists only in this browser/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(n.dismiss).toEqual(['Got it']);
  });

  it('the invitation before sign-in: info; the sign-in buttons keep their own look', async () => {
    inv.state = 'pre_auth';
    const n = await notice(<InvitationBanner />, /been invited to a SPERT/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--info']);
    expect(n.dismiss).toEqual(['Dismiss']);
    expect(n.others).toEqual(['Sign in with Google', 'Sign in with Microsoft']);
  });

  it('the invitation claimed: success', async () => {
    inv.state = 'claimed';
    const n = await notice(<InvitationBanner />, /You now have access to/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--success']);
    expect(n.dismiss).toEqual(['Dismiss']);
  });

  // v0.59.3 (WI-3): "the invitation unmatched" (pre_auth signed in, caution, "couldn't match") is gone; that state is
  // now the claim in flight, info. A claim that settles without access is `failed`, caution.
  it('the invitation verifying, signed in or claiming: info', async () => {
    inv.state = 'pre_auth';
    inv.user = { uid: 'u1' };
    const n = await notice(<InvitationBanner />, /Verifying invitation/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--info']);
    expect(n.dismiss).toEqual(['Dismiss']);
    cleanup();
    inv.state = 'claiming';
    expect((await notice(<InvitationBanner />, /Verifying invitation/)).cls).toEqual(['sf-notice', 'sf-notice--info']);
  });

  it('the invitation accepted in another app: success', async () => {
    inv.state = 'claimed_elsewhere';
    inv.user = { uid: 'u1' };
    const n = await notice(<InvitationBanner />, /accepted in SPERT Forecaster/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--success']);
    expect(n.dismiss).toEqual(['Dismiss']);
  });

  it('the invitation failed, and with no Firebase: caution', async () => {
    inv.state = 'failed';
    inv.user = { uid: 'u1' };
    expect((await notice(<InvitationBanner />, /No pending invitation was found/)).cls).toEqual(['sf-notice', 'sf-notice--caution']);
    cleanup();
    inv.state = 'pre_auth';
    inv.firebase = false;
    expect((await notice(<InvitationBanner />, /Sign-in isn't available in this build/)).cls).toEqual(['sf-notice', 'sf-notice--caution']);
  });

  it('the Connect AI teardown: caution, an alert; "Try again" keeps its look, "Dismiss" is the frame\'s', async () => {
    teardown.pending = 's1';
    const n = await notice(<AiTeardownBanner />, /Your AI assistant may still be connected/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(n.dismiss).toEqual(['Dismiss']);
    expect(n.others).toEqual(['Try again']);
  });

  it('the Terms sign-out (§8.2): caution, the module\'s words; "Got it" is the frame\'s dismiss', async () => {
    inv.notice = { kind: 'terms', held: false, lost: false };
    const n = await notice(<SignOutNotice />, /You were signed out because the Terms of Service or Privacy Policy changed/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(n.dismiss).toEqual(['Got it']);
  });

  it('signed out elsewhere (§8.3): caution, with the kept line when something was held', async () => {
    inv.notice = { kind: 'elsewhere', held: true, lost: false };
    const n = await notice(<SignOutNotice />, /You were signed out. Sign in again to see the products in your account./);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--caution']);
    expect(n.dismiss).toEqual(['Got it']);
    expect(screen.getByText(/are kept in this browser for you/)).toBeTruthy();
  });

  it('the moved line (§7.4): info, signed out; "Got it" is the frame\'s dismiss', async () => {
    addMovedLine(2);
    const n = await notice(<MovedLineNotice />, /2 products were moved from this browser into an account on/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--info']);
    expect(n.dismiss).toEqual(['Got it']);
  });

  it('the candidates line (§7.2): info; "Review…" keeps its own look, "Don\'t show again for these" is the frame\'s', async () => {
    inv.user = { uid: 'u1' };
    const n = await notice(<WithCandidates />, /This browser has 1 product that isn't in your account/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--info']);
    expect(n.dismiss).toEqual(["Don't show again for these"]);
    expect(n.others).toEqual(['Review…']);
  });

  it('the product\'s notice (part of it left out on load): caution, below the product\'s heading row', async () => {
    reportGuardedLoad('p1', ['releases'], true);
    const n = await notice(<CloudLoadNotice productId="p1" productName="Alpha" />, /could not be read and was left out/);
    expect(n.cls).toEqual(['sf-notice', 'sf-notice--caution', 'sf-below']);
    expect(n.dismiss).toEqual(['Dismiss']);
  });

  it('no notice root paints a ground, border, padding or margin of its own', async () => {
    const cases: [ReactElement, RegExp, () => void][] = [
      [<FirstRunBanner />, /free to use/, () => {}],
      [<LocalStorageCaution />, /exists only in this browser/, () => {}],
      [<InvitationBanner />, /been invited to a SPERT/, () => { inv.state = 'pre_auth'; }],
      [<AiTeardownBanner />, /may still be connected/, () => { teardown.pending = 's1'; }],
      [<SignOutNotice />, /signed out because/, () => { inv.notice = { kind: 'terms', held: false, lost: false }; }],
      [<MovedLineNotice />, /were moved from this browser/, () => { addMovedLine(2); }],
    ];
    for (const [el, text, arrange] of cases) {
      arrange();
      expect((await notice(el, text)).own, String(text)).toEqual([]);
      cleanup();
    }
  });
});

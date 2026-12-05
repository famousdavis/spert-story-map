// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.59.3 (WI-3): every sentence the invitation banner can show about a claim, written out.
import { describe, it, expect } from 'vitest';
import {
  THIS_APP_ID,
  UNTITLED,
  appDisplayName,
  listNames,
  claimedElsewhereMessage,
  claimNoneMessage,
  claimErrorMessage,
  describeClaimFailure,
  CLAIM_TIMEOUT_MESSAGE,
} from '../lib/claimWording';

const TIMEOUT =
  "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again.";
const TEMPORARY =
  'A temporary problem stopped the invitation from being accepted. Open the link from your invitation email to try again — the invitation is still pending.';

describe('claim wording', () => {
  it('filters on the callable id, not the consent id', () => {
    expect(THIS_APP_ID).toBe('spertstorymap');
    expect(UNTITLED).toBe('Untitled');
  });

  it('names every app as the invitation email does; an unknown id shows raw (R5)', () => {
    expect(appDisplayName('spertforecaster')).toBe('SPERT Forecaster');
    expect(appDisplayName('spertstorymap')).toBe('SPERT Story Map');
    expect(appDisplayName('myscrumbudget')).toBe('MyScrumBudget');
    expect(appDisplayName('ganttapp')).toBe('GanttApp');
    expect(appDisplayName('spert-story-map')).toBe('spert-story-map');
    expect(appDisplayName('constructor')).toBe('constructor');
  });

  it('joins names "A", "A and B", "A, B and C"', () => {
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A and B');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
  });

  it('outcome 2, one app and several', () => {
    expect(claimedElsewhereMessage(['SPERT Forecaster'])).toBe(
      'Your invitation was accepted in SPERT Forecaster, not in SPERT Story Map. Open SPERT Forecaster to see it.');
    expect(claimedElsewhereMessage(['SPERT Forecaster', 'MyScrumBudget'])).toBe(
      'Your invitation was accepted in SPERT Forecaster and MyScrumBudget, not in SPERT Story Map. Open those apps to see them.');
  });

  it('outcome 3, with an address, and with a null or empty one', () => {
    expect(claimNoneMessage('s@ufl.edu')).toBe(
      'No pending invitation was found for s@ufl.edu. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.');
    const none = 'No pending invitation was found for the account you signed in with. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.';
    expect(claimNoneMessage(null)).toBe(none);
    expect(claimNoneMessage('')).toBe(none);
  });

  it('outcome 4, by code, each with its prefix', () => {
    expect(claimErrorMessage('functions/failed-precondition')).toBe(
      "Invitations can't be accepted with this sign-in method because its email address isn't verified. Sign in with Google or Microsoft instead.");
    expect(claimErrorMessage('functions/unauthenticated')).toBe(
      'Your session expired before the invitation could be accepted. Sign in again, then open the link from your invitation email.');
    expect(claimErrorMessage('functions/unavailable')).toBe(TEMPORARY);
    expect(claimErrorMessage('functions/internal')).toBe(TEMPORARY);
    expect(claimErrorMessage('functions/deadline-exceeded')).toBe(TEMPORARY);
  });

  it('an unmapped code, a bare code and a prototype key all get the timeout wording (W6)', () => {
    expect(CLAIM_TIMEOUT_MESSAGE).toBe(TIMEOUT);
    for (const code of ['unknown', 'internal', 'functions/permission-denied', 'constructor', 'toString']) {
      expect(claimErrorMessage(code), code).toBe(TIMEOUT);
    }
  });

  it('describeClaimFailure: the timer, none and error', () => {
    expect(describeClaimFailure(null)).toBe(TIMEOUT);
    expect(describeClaimFailure({ outcome: 'none', email: 'a@b.c' })).toBe(claimNoneMessage('a@b.c'));
    expect(describeClaimFailure({ outcome: 'error', code: 'functions/internal' })).toBe(TEMPORARY);
  });
});

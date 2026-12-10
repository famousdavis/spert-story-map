// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The invitation token an emailed link leaves in this tab (sessionStorage `spert_invite_token`), shared by the
 * invitation banner and the account (ACCT26 §10). The account clears it at a sign-out by choice and at a change of
 * person, and only there; every other sign-out keeps it (WI-3 R2, narrowed in v0.62.0).
 */
export const INVITE_TOKEN_KEY = 'spert_invite_token';

export function hasInviteToken(): boolean {
  try {
    return sessionStorage.getItem(INVITE_TOKEN_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Whether a token was present when the last sign-in settled. The claim starts at the settle and the banner consumes the
 * token when the claim answers, which can be before the account's first list arrives; the per-account phase and the
 * offer must still treat that settle as an invitation (R5: the claim result shows first; D10 is neither opened nor
 * consumed).
 */
let tokenAtSettle = false;

export function noteInviteTokenAtSettle(): void {
  tokenAtSettle = hasInviteToken();
}

export function inviteTokenAtSettle(): boolean {
  return tokenAtSettle || hasInviteToken();
}

export function clearInviteToken(): void {
  try {
    sessionStorage.removeItem(INVITE_TOKEN_KEY);
  } catch {
    // sessionStorage unavailable: nothing to clear.
  }
}

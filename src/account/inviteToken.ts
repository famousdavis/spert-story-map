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

export function clearInviteToken(): void {
  try {
    sessionStorage.removeItem(INVITE_TOKEN_KEY);
  } catch {
    // sessionStorage unavailable: nothing to clear.
  }
}

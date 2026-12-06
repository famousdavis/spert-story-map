// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useAuth } from '../../lib/AuthProvider';
import { useAccount } from '../../contexts/accountContext';
import { CHIP_LOCAL_ONLY, CHIP_RESTORING_TEXT, CHIP_SIGN_IN, chipAccessibleName, chipFirstName } from '../../lib/spert-account';

/** The avatar's fill: white initials on it measure 4.55 : 1. Used only as the avatar's background. */
const BRAND = '#0070f3';

function CloudIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path
        d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"
        fill="currentColor"
      />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"
      className="text-[color:var(--sf-text-muted)]"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/*
 * The account chip (ACCOUNT-CONTRACT §4; FRAME §3, §6, §7 fix its geometry), on the frame's `.sf-chip`, last in the
 * brand row on every screen. Its colours are the frame's: the state segment muted, the action segment the link colour.
 *
 *   Restoring   the box, muted "Account", no icon, no action; named "Account, checking sign-in"; aria-disabled
 *   Signed out  lock · "Local only" │ "Sign in"; named "Sign in"; opens the Account dialog
 *   Signed in   22 px avatar · first name │ cloud; named "Signed in as ‹first›. Open account."; opens the Account dialog
 *
 * With no Firebase in the build it is Signed out at once. It never navigates. `data-sf-account="1"` is the adoption
 * marker frame-check looks for.
 */
export default function AccountChip() {
  const { user, status } = useAuth();
  const { openAccountDialog, chipRef } = useAccount();

  if (status === 'restoring') {
    return (
      <button
        type="button"
        ref={chipRef}
        aria-disabled="true"
        aria-label={chipAccessibleName('restoring', '')}
        className="sf-chip"
        data-sf="chip"
        data-sf-account="1"
        onClick={e => e.preventDefault()}
      >
        <span className="sf-chip-state">{CHIP_RESTORING_TEXT}</span>
      </button>
    );
  }

  if (status === 'signedIn' && user) {
    const first = chipFirstName(user.displayName, user.email);
    return (
      <button
        type="button"
        ref={chipRef}
        onClick={openAccountDialog}
        aria-haspopup="dialog"
        aria-label={chipAccessibleName('signedIn', first)}
        className="sf-chip"
        data-sf="chip"
        data-sf-account="1"
      >
        <span className="sf-chip-state">
          <span
            className="flex items-center justify-center rounded-full text-white shrink-0"
            style={{ width: 22, height: 22, backgroundColor: BRAND, fontSize: 11, fontWeight: 500 }}
          >
            {(first[0] ?? '?').toUpperCase()}
          </span>
          <span className="font-medium">{first}</span>
        </span>
        <span className="sf-chip-act"><CloudIcon /></span>
      </button>
    );
  }

  return (
    <button
      type="button"
      ref={chipRef}
      onClick={openAccountDialog}
      aria-haspopup="dialog"
      aria-label={chipAccessibleName('signedOut', '')}
      className="sf-chip"
      data-sf="chip"
      data-sf-account="1"
    >
      <span className="sf-chip-state">
        <LockIcon />
        <span>{CHIP_LOCAL_ONLY}</span>
      </span>
      <span className="sf-chip-act">{CHIP_SIGN_IN}</span>
    </button>
  );
}

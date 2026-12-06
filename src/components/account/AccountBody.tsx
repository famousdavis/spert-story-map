// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useAuth } from '../../lib/AuthProvider';
import { SM_WORDS } from '../../account/words';
import { CONTINUE_WITHOUT_SIGNING_IN, RESTORE_TIMEOUT_TEXT, TRY_AGAIN, unreachableText } from '../../lib/spert-account';
import Segments from './Segments';
import { BTN_SECONDARY } from './styles';

/**
 * §9.1: past the 8 s bound on a restore, the body (never the frame) shows "Couldn't check your sign-in." with "Try
 * again" and "Continue without signing in" (a sign-out by choice that keeps the invite token).
 */
export function RestoreTimeoutBody() {
  const { retryRestore, continueWithoutSigningIn } = useAuth();
  return (
    <div className="sf-col sf-below space-y-3" role="alert" data-account-body="timeout">
      <p className="text-sm">{RESTORE_TIMEOUT_TEXT}</p>
      <div className="flex gap-2">
        <button type="button" onClick={retryRestore} className={BTN_SECONDARY}>{TRY_AGAIN}</button>
        <button type="button" onClick={() => void continueWithoutSigningIn()} className={BTN_SECONDARY}>
          {CONTINUE_WITHOUT_SIGNING_IN}
        </button>
      </div>
    </div>
  );
}

/**
 * §9.4 (I11, K7): signed in, settled, and the account's list (or a product) could not be read. Never an empty list.
 * The caller keeps retrying by itself (`useAutoRetry`), so "will keep trying" is true; "Try again" retries at once.
 */
export function UnreachableBody({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="sf-below sf-notice sf-notice--error" role="alert" data-account-body="unreachable">
      <p className="flex-1"><Segments value={unreachableText(SM_WORDS)} /></p>
      <button type="button" onClick={onRetry} className="sf-notice-dismiss">{TRY_AGAIN}</button>
    </div>
  );
}

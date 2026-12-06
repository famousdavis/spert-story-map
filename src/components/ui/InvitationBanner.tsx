// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { ReactNode } from 'react';
import { useInvitationLanding, type InvitationState } from '../../hooks/useInvitationLanding';
import { useAuth } from '../../lib/AuthProvider';
import { claimedElsewhereMessage } from '../../lib/claimWording';
import { GoogleIcon, MicrosoftIcon } from '../auth/AuthProviderLogos';
import { useSignIn } from '../account/useSignIn';
import Segments from '../account/Segments';
import { SM_WORDS } from '../../account/words';
import {
  NO_FIREBASE_TEXT, SIGN_IN_WITH_GOOGLE, SIGN_IN_WITH_MICROSOFT, SIGNING_IN, invitationSignedOutText,
} from '../../lib/spert-account';

const CLAIMING_MESSAGE = 'Verifying invitation…';

/**
 * What the banner shows. `pre_auth` with a signed-in user is shown as
 * `claiming` (WI-3 ruling R10): it lasts one commit, between AuthProvider's
 * `setUser` and the hook's edge to `claiming`, and showing nothing there would
 * unmount the notice, so its live region would mount with "Verifying
 * invitation…" already in place and announce nothing.
 */
type Shown = 'unavailable' | 'invited' | 'claiming' | 'claimed' | 'claimed_elsewhere' | 'failed';

function shownFor(state: Exclude<InvitationState, 'idle'>, signedIn: boolean, firebaseAvailable: boolean): Shown {
  if (!firebaseAvailable) return 'unavailable';
  if (state === 'pre_auth') return signedIn ? 'claiming' : 'invited';
  return state;
}

const COLOR: Record<Shown, BannerColor> = {
  unavailable: 'amber',
  invited: 'blue',
  claiming: 'blue',
  claimed: 'green',
  claimed_elsewhere: 'green',
  failed: 'amber',
};

/**
 * Invitation landing banner — mounted once in the frame's notices slot (AppShell), first.
 * Renders on every route; returns null in the idle state.
 *
 * One frame notice for every visible state (v0.59.3, WI-3), its variant following the state:
 *
 *   unavailable        — `--caution`, no Firebase in this build (the module's NO_FIREBASE_TEXT)
 *   invited            — `--info`, `pre_auth` signed out: the module's `invitationSignedOutText` and the two
 *                        sign-in buttons, through the ONE sign-in hook the Account dialog uses (T11: the Terms
 *                        gate and every failure's words from the module)
 *   claiming           — `--info`, "Verifying invitation…" (also `pre_auth` signed in, R10)
 *   claimed            — `--success`, "You now have access to: …"
 *   claimed_elsewhere  — `--success`, the claim landed in another SPERT app
 *   failed             — `--caution`, the hook's `failureMessage`
 *
 * The root element stays the same node from the first visible state to the last, so its
 * `role="status"` live region announces each transition: a claim's result arrives without
 * any page change.
 */
export default function InvitationBanner() {
  const { state, claimedNames, claimedElsewhereApps, failureMessage, dismiss } = useInvitationLanding();
  const { user, firebaseAvailable, status } = useAuth();
  const signIn = useSignIn();

  // While a session restores, a waiting invitation shows nothing until the account settles.
  if (state === 'idle' || (state === 'pre_auth' && status === 'restoring')) return null;

  const shown = shownFor(state, user !== null, firebaseAvailable);
  let content: ReactNode;
  switch (shown) {
    case 'unavailable':
      content = <p>{NO_FIREBASE_TEXT}</p>;
      break;
    case 'invited':
      content = (
        <>
          <p className="mb-3"><Segments value={invitationSignedOutText(SM_WORDS)} /></p>
          {/* max-w-md prevents expansion in wide containers (Lesson 34) */}
          <div className="max-w-md flex gap-3">
            <button
              type="button"
              onClick={() => void signIn.signIn('google')}
              disabled={signIn.busy !== null}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors disabled:opacity-50"
            >
              <GoogleIcon /> {signIn.busy === 'google' ? SIGNING_IN : SIGN_IN_WITH_GOOGLE}
            </button>
            <button
              type="button"
              onClick={() => void signIn.signIn('microsoft')}
              disabled={signIn.busy !== null}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors disabled:opacity-50"
            >
              <MicrosoftIcon /> {signIn.busy === 'microsoft' ? SIGNING_IN : SIGN_IN_WITH_MICROSOFT}
            </button>
          </div>
          {signIn.error && (
            <p role="alert" className="text-xs mt-2"><Segments value={signIn.error} /></p>
          )}
        </>
      );
      break;
    case 'claiming':
      content = <p>{CLAIMING_MESSAGE}</p>;
      break;
    case 'claimed':
      content = (
        <p className="font-medium">
          You now have access to: {claimedNames.join(', ')}
        </p>
      );
      break;
    case 'claimed_elsewhere':
      content = <p>{claimedElsewhereMessage(claimedElsewhereApps)}</p>;
      break;
    case 'failed':
      content = <p>{failureMessage}</p>;
      break;
  }

  return (
    <BannerShell color={COLOR[shown]} onDismiss={dismiss}>
      {content}
    </BannerShell>
  );
}

// ── Internal layout helper ────────────────────────────────────────────────────
// The frame's notice (FRAME26, v0.57.0), full width in its notices slot: the variant gives the ground, border and
// text colours, so no text colour is set inside it; links inherit and underline. "Dismiss" is `.sf-notice-dismiss`;
// the sign-in buttons keep their own look.
type BannerColor = 'blue' | 'green' | 'amber';

const variant: Record<BannerColor, string> = {
  blue: 'sf-notice--info',
  green: 'sf-notice--success',
  amber: 'sf-notice--caution',
};

function BannerShell({
  color,
  onDismiss,
  children,
}: {
  color: BannerColor;
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  return (
    // role="status" + aria-live="polite": announces state transitions to screen readers
    <div className={`sf-notice ${variant[color]}`} role="status" aria-live="polite">
      <div className="flex-1">{children}</div>
      <button type="button" onClick={onDismiss} className="sf-notice-dismiss">
        Dismiss
      </button>
    </div>
  );
}

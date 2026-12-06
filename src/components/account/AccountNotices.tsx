// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState } from 'react';
import { useAuth } from '../../lib/AuthProvider';
import { useAccount } from '../../contexts/accountContext';
import { clearMovedLine, readMovedLine } from '../../account/records';
import { SM_WORDS } from '../../account/words';
import {
  DONT_SHOW_AGAIN, GOT_IT, REVIEW, UNSENT_KEPT_ADDENDUM, UNSENT_LOST_ADDENDUM, candidatesText, movedLine,
  signedOutElsewhereNotice, termsSignOutNotice,
} from '../../lib/spert-account';

/**
 * Notices 3 and 4 of §11.1: the Terms sign-out (§8.2) and the sign-out this page did not start (§8.3), with "Got it".
 * The held line says what was kept for the account; the lost line says what could not be.
 */
export function SignOutNotice() {
  const { notice, dismissNotice, status } = useAuth();
  if (!notice || status === 'signedIn') return null;
  const text = notice.kind === 'terms' ? termsSignOutNotice(SM_WORDS) : signedOutElsewhereNotice(SM_WORDS);
  return (
    <div className="sf-notice sf-notice--caution" role="status" data-account-notice={notice.kind}>
      <p className="flex-1">
        {text}
        {notice.held && <> {UNSENT_KEPT_ADDENDUM}</>}
        {notice.lost && <> {UNSENT_LOST_ADDENDUM}</>}
      </p>
      <button type="button" onClick={dismissNotice} className="sf-notice-dismiss">{GOT_IT}</button>
    </div>
  );
}

/**
 * Notice 6 of §11.1 (D19.1, P3): signed out, after a move removed at least one product from this browser and did not
 * keep it. Names no product and no account. Dismissed with "Got it".
 */
export function MovedLineNotice() {
  const { status } = useAuth();
  const [line, setLine] = useState(readMovedLine);
  const [lastStatus, setLastStatus] = useState(status);
  if (lastStatus !== status) {
    setLastStatus(status);
    setLine(readMovedLine());
  }
  if (status !== 'signedOut' || !line) return null;
  return (
    <div className="sf-notice sf-notice--info" role="status" data-account-notice="moved">
      <p className="flex-1">{movedLine(line.n, new Date(line.at).toLocaleDateString(), SM_WORDS)}</p>
      <button type="button" onClick={() => { clearMovedLine(); setLine(null); }} className="sf-notice-dismiss">{GOT_IT}</button>
    </div>
  );
}

/** Notice 7 of §11.1 (§7.2): signed in, on the Products page only, while counted candidates exist. */
export function CandidatesLine() {
  const { status } = useAuth();
  const { phase, openUpload, dismissCandidates, accountLoad } = useAccount();
  if (status !== 'signedIn' || !phase || phase.counted === 0 || accountLoad === 'unreachable') return null;
  const counted = phase.candidates.filter(c => c.counted).map(c => c.key);
  return (
    <div className="sf-notice sf-notice--info" role="status" data-account-notice="candidates">
      <p className="flex-1">
        {candidatesText(phase.counted, SM_WORDS)}{' '}
        <button type="button" onClick={openUpload} className="underline">{REVIEW}</button>
      </p>
      <button type="button" onClick={() => dismissCandidates(counted)} className="sf-notice-dismiss">{DONT_SHOW_AGAIN}</button>
    </div>
  );
}

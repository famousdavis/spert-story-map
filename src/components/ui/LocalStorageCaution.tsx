// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useSyncExternalStore } from 'react';
import { useAuth } from '../../lib/AuthProvider';
import { loadPreferences } from '../../lib/storage';
import {
  dismissLocalCaution,
  getLocalCaution,
  subscribeLocalCaution,
} from '../../lib/localCaution';

/**
 * The amber caution shown while products are stored only in this browser.
 *
 * Shows on each page load once the app has SETTLED SIGNED OUT (ACCOUNT-CONTRACT §9.2, v0.62.0): never while restoring
 * and never signed in. Settings can turn it off; "Got it" hides it until the next page load (see `localCaution.ts`).
 * The switch is a browser setting, read here from `rp:local:preferences` directly in every state (§11.2): the account's
 * settings never hold it. The frame's caution notice, in its notices slot; "Got it" is `.sf-notice-dismiss`.
 */
export default function LocalStorageCaution() {
  const { status } = useAuth();
  const { dismissed, suppressed } = useSyncExternalStore(subscribeLocalCaution, getLocalCaution);
  if (status !== 'signedOut' || dismissed) return null;
  // The switch's latest value wins: the saved preferences catch up after their debounce.
  const off = suppressed ? suppressed.value : !!loadPreferences('local').suppressLocalStorageWarning;
  if (off) return null;

  return (
    <div className="sf-notice sf-notice--caution">
      <p>
        <strong>Your data exists only in this browser</strong> and can be lost
        without warning. Export at the end of every session to protect your work.
      </p>
      <button type="button" onClick={dismissLocalCaution} className="sf-notice-dismiss">
        Got it
      </button>
    </div>
  );
}

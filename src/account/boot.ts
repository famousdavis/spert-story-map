// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { TOS_VERSION } from '../lib/tosConstants';
import {
  ACCEPTANCE_KEY, BOOT_KEY, HINT_KEY, LEGACY_FOLD_LOCK_KEY, LEGACY_MODE_KEY, OLD_MODE_KEY, TOS_PENDING_KEY,
  type OldMode,
} from './keys';

/** The fold's fallback lock expired after 30 s (v0.56.1's foldFallbackLock.ts, deleted in v0.62.0); an older one is a lock no tab still holds. */
const FOLD_LOCK_TIMEOUT_MS = 30_000;

/** Removes v0.56.1's fold lock only when it is a readable `{ts}` older than 30 s. A fresh one is left alone. */
function removeExpiredFoldLock(now: number): void {
  const raw = localStorage.getItem(LEGACY_FOLD_LOCK_KEY);
  if (raw === null) return;
  let ts: unknown;
  try {
    ts = (JSON.parse(raw) as { ts?: unknown } | null)?.ts;
  } catch {
    return;
  }
  if (typeof ts === 'number' && now - ts > FOLD_LOCK_TIMEOUT_MS) localStorage.removeItem(LEGACY_FOLD_LOCK_KEY);
}

/** Writes `value` at `key` only when the key is absent: a second tab, or a retried run, never changes it. */
function setIfAbsent(key: string, value: string): void {
  if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
}

/**
 * The boot phase (ACCT26, BUILD-SPEC §2). Runs in main.tsx before the first render, with no account, once per
 * browser. It identifies only what is certain without one, from v0.61.0's keys:
 *
 * - `oldMode`: 'cloud' if the stored mode is 'cloud'; else 'local-signed-in' if a Terms acceptance is stored (any
 *   non-empty value: v0.61.0 stored one at every sign-in and cleared it at every sign-out); else 'local'.
 * - the hint, when an acceptance is stored (K6; false positives cost one bounded Restoring wait).
 * - `tosPending = '*'` when the stored acceptance is the current Terms version: verify once at the first settle,
 *   never a pass.
 *
 * Order: the MARKER FIRST (L2-03), then each record only if absent. If the marker cannot be written the run stops,
 * the next load retries, and records an earlier run wrote are never changed. Nothing is deleted: `spert-storage-mode`
 * stays (R6, so a rollback to v0.61.0 still sees a cloud user as cloud), and two tabs booting together read the same
 * inputs. On a later run only an EXPIRED fold lock is removed. The whole body is in one `try`: a failure is logged,
 * the app renders, and the marker stays unwritten when it was the marker that failed (L-07).
 */
export function runBootPhase(now: number = Date.now()): void {
  try {
    if (localStorage.getItem(BOOT_KEY) !== null) {
      removeExpiredFoldLock(now);
      return;
    }
    const mode = localStorage.getItem(LEGACY_MODE_KEY);
    const acceptance = localStorage.getItem(ACCEPTANCE_KEY);
    const accepted = acceptance !== null && acceptance !== '';
    localStorage.setItem(BOOT_KEY, '1');
    const old: OldMode = mode === 'cloud' ? 'cloud' : accepted ? 'local-signed-in' : 'local';
    setIfAbsent(OLD_MODE_KEY, old);
    if (accepted) setIfAbsent(HINT_KEY, '1');
    if (acceptance === TOS_VERSION) setIfAbsent(TOS_PENDING_KEY, '*');
  } catch (e) {
    console.error('[spert-account] boot phase failed; it runs again on the next load', e);
  }
}

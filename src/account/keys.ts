// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The browser keys of the account contract (ACCT26, v0.62.0; BUILD-SPEC §1), and safe localStorage helpers that
 * never throw. Every new key is under `spert_acct:`.
 *
 * | Key | Holds |
 * |---|---|
 * | `spert_acct:boot` | `'1'`, the boot phase's run-once marker |
 * | `spert_acct:oldMode` | `'cloud'` \| `'local-signed-in'` \| `'local'`; consumed at the first signed-in settle |
 * | `spert_acct:hint` | `'1'` while a session lives here (no identity in it) |
 * | `spert_acct:tosPending` | JSON `{uid, version}`, or the string `'*'` (verify once; never a pass) |
 * | `spert_acct:upload:{uid}:{src}:{id}` | JSON upload record `{accountId, at, fp, state, name}`, no payload |
 * | `spert_acct:unsent:{uid}:{heldId}` | JSON `{sourceId, name, shared, heldAt, product}` |
 * | `spert_acct:dismissed:{uid}` | JSON array of candidate keys (`{src}:{id}`) |
 * | `spert_acct:movedLine` | JSON `{n, at}` |
 * | `spert_acct:lockfallback:{uid}` | JSON `{ts}`, the 30 s lock where Web Locks are missing |
 */

import { TOS_ACCEPTED_VERSION_KEY } from '../lib/tosConstants';

export const ACCT_PREFIX = 'spert_acct:';
export const BOOT_KEY = 'spert_acct:boot';
export const OLD_MODE_KEY = 'spert_acct:oldMode';
export const HINT_KEY = 'spert_acct:hint';
export const TOS_PENDING_KEY = 'spert_acct:tosPending';
export const MOVED_LINE_KEY = 'spert_acct:movedLine';
export const UPLOAD_PREFIX = 'spert_acct:upload:';
export const UNSENT_PREFIX = 'spert_acct:unsent:';
export const DISMISSED_PREFIX = 'spert_acct:dismissed:';
export const LOCK_FALLBACK_PREFIX = 'spert_acct:lockfallback:';

/** Where an upload candidate lives: an rp:local product, this uid's held rp:{uid} product, or a held unsent record. */
export type UploadSource = 'local' | 'held' | 'unsent';
export type OldMode = 'cloud' | 'local-signed-in' | 'local';
export type TosPending = '*' | { uid: string; version: string };

export const uploadKey = (uid: string, src: UploadSource, id: string): string => `${UPLOAD_PREFIX}${uid}:${src}:${id}`;
/** Every upload record of one account: `uploadPrefix(uid)` then `{src}:{id}`. */
export const uploadPrefix = (uid: string): string => `${UPLOAD_PREFIX}${uid}:`;
export const unsentKey = (uid: string, heldId: string): string => `${UNSENT_PREFIX}${uid}:${heldId}`;
export const unsentPrefix = (uid: string): string => `${UNSENT_PREFIX}${uid}:`;
export const dismissedKey = (uid: string): string => `${DISMISSED_PREFIX}${uid}`;
export const lockFallbackKey = (uid: string): string => `${LOCK_FALLBACK_PREFIX}${uid}`;
/** A candidate's key in the dismissed list. */
export const candidateKey = (src: UploadSource, id: string): string => `${src}:${id}`;

// ── Keys earlier releases wrote, which this one reads ──────────────────────────────────────────────────────────

/** v0.61.0's stored storage mode ('local' | 'cloud'). Read by the boot phase; kept until v0.63.0 (R6: rollback). */
export const LEGACY_MODE_KEY = 'spert-storage-mode';
/** The stored Terms acceptance (`spert_tos_accepted_version`): lib/tosConstants.ts's key, not restated. */
export const ACCEPTANCE_KEY = TOS_ACCEPTED_VERSION_KEY;
/** v0.56.1's local-store fold fallback lock (`{ts}`); the boot phase removes it only when expired. */
export const LEGACY_FOLD_LOCK_KEY = '_rp:local-fold-in-progress';

// ── Safe localStorage (never throws) ───────────────────────────────────────────────────────────────────────────

export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Writes a value; false when storage refused (full or unavailable). */
export function lsSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function lsRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing to remove
  }
}

/** Every localStorage key starting with `prefix`, from a snapshot (safe to remove while walking). */
export function lsKeys(prefix: string): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null && k.startsWith(prefix)) out.push(k);
    }
  } catch {
    // unavailable
  }
  return out;
}

/** The parsed JSON at `key`, or null when absent, unreadable or not JSON. The caller checks the shape. */
export function lsJSON<T>(key: string): T | null {
  const raw = lsGet(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Writes `value` as JSON; false when it cannot be serialised or storage refused. */
export function lsSetJSON(key: string, value: unknown): boolean {
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return false;
  }
  return lsSet(key, raw);
}

// ── Typed reads ────────────────────────────────────────────────────────────────────────────────────────────────

export function hasHint(): boolean {
  return lsGet(HINT_KEY) === '1';
}

export function readOldMode(): OldMode | null {
  const v = lsGet(OLD_MODE_KEY);
  return v === 'cloud' || v === 'local-signed-in' || v === 'local' ? v : null;
}

/** `'*'`, a `{uid, version}` pair of strings, or null for anything else. */
export function readTosPending(): TosPending | null {
  const raw = lsGet(TOS_PENDING_KEY);
  if (raw === null) return null;
  if (raw === '*') return '*';
  try {
    const v = JSON.parse(raw) as { uid?: unknown; version?: unknown } | null;
    return v !== null && typeof v === 'object' && typeof v.uid === 'string' && typeof v.version === 'string'
      ? { uid: v.uid, version: v.version }
      : null;
  } catch {
    return null;
  }
}

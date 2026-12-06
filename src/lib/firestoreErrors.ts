// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Reading a Firestore error's code (v0.62.0). The SDK rejects with a `FirestoreError` whose `code` is a string; a
 * stand-in or a wrapped error may carry the same field, so this reads the field and nothing else.
 */

/** The error's `code`, when it is a string. */
export function firestoreCode(e: unknown): string | undefined {
  const c = (e as { code?: unknown } | null | undefined)?.code;
  return typeof c === 'string' ? c : undefined;
}

/**
 * True when the server could not be reached (`unavailable`, `deadline-exceeded`): the account page shows "couldn't
 * reach your account" (§9.4) and retries, never "not found" and never an empty list.
 */
export function isUnavailableError(e: unknown): boolean {
  const c = firestoreCode(e);
  return c === 'unavailable' || c === 'deadline-exceeded';
}

/** True for a refusal by the rules. A `get` of a product that does not exist is refused the same way. */
export function isPermissionDenied(e: unknown): boolean {
  return firestoreCode(e) === 'permission-denied';
}

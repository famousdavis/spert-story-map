// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The browser products created or edited in THIS page while signed out (ACCOUNT-CONTRACT §7.2): after an interactive
 * sign-in the upload offer opens by itself only for these and for items held for the account, so other people's
 * leftovers on a shared computer never open it. Page memory only: a reload forgets it. The local driver reports every
 * write here.
 */
const touched = new Set<string>();

export function markTouched(productId: string): void {
  touched.add(productId);
}

export function touchedIds(): ReadonlySet<string> {
  return touched;
}

/** A page load, for tests. */
export function resetTouched(): void {
  touched.clear();
}

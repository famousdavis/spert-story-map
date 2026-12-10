// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The browser products created or edited in THIS page while signed out (ACCOUNT-CONTRACT §7.2): after an interactive
 * sign-in the upload offer opens by itself only for these and for items held for the account, so other people's
 * leftovers on a shared computer never open it. Page memory only: a reload forgets it, and so does every sign-out
 * and signed-in settle (`forgetTouched`). The local driver reports every write here.
 */
const touched = new Set<string>();

export function markTouched(productId: string): void {
  touched.add(productId);
}

export function touchedIds(): ReadonlySet<string> {
  return touched;
}

/**
 * The page forgets the set (ACCOUNT-CONTRACT §7.2; Story Map's blind PR review -01): at every sign-out, of every kind,
 * and at every signed-in settle once the offer has read it. Otherwise, on a shared computer, the next person to sign
 * in on this tab would get the offer opened by itself for the previous person's products.
 */
export function forgetTouched(): void {
  touched.clear();
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * State the local-storage caution shares across pages, read through
 * `useSyncExternalStore` (see `LocalStorageCaution`).
 *
 * Module memory on purpose. Each page mounts its own caution, so component state
 * would bring it back on every navigation; module memory survives navigation and
 * resets on a page load, which is exactly when the caution should return. It
 * writes no storage key, so sign-out has nothing to clean up.
 *
 * - `dismissed`: "Got it" was pressed during this page load.
 * - `suppressed`: the Settings switch's latest value, or `null` until the switch
 *   is used. The caution needs it because preferences save after a 200 ms
 *   debounce, so re-reading them straight after a toggle returns the old value.
 *   Since v0.62.0 the switch is a browser setting (`rp:local:preferences`) in
 *   every state, so one value serves every page.
 */

export interface LocalCautionState {
  dismissed: boolean;
  suppressed: { value: boolean } | null;
}

const INITIAL: LocalCautionState = { dismissed: false, suppressed: null };

let state: LocalCautionState = INITIAL;
const listeners = new Set<() => void>();

function set(next: Partial<LocalCautionState>): void {
  const merged = { ...state, ...next };
  if (merged.dismissed === state.dismissed && merged.suppressed === state.suppressed) return;
  state = merged;
  for (const l of listeners) l();
}

export function subscribeLocalCaution(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getLocalCaution(): LocalCautionState {
  return state;
}

/** "Got it": hide the caution until the next page load. */
export function dismissLocalCaution(): void {
  set({ dismissed: true });
}

/** The Settings switch changed: `true` turns the caution off. */
export function setLocalCautionSuppressed(value: boolean): void {
  set({ suppressed: { value } });
}

/** A page load, for tests. */
export function resetLocalCaution(): void {
  state = INITIAL;
  for (const l of listeners) l();
}

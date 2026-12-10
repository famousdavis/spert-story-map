// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * When the account session ends (ACCOUNT-CONTRACT §7.1, §8 step 2; Story Map's blind PR review -02 and -06). The
 * shared steps call `endSession()` first, at every kind of sign-out and at a change of person.
 *
 * - **-02:** a step that holds the account's lock and waits on the network races each wait against its session's end
 *   (`untilSessionEnds`). A write of an ended Firestore instance never settles (R7 M3), and Web Locks are
 *   origin-wide, so without this a move in flight at a sign-out would hold the lock for every tab, for good. When the
 *   session ends first, the step gives up and releases the lock; its record stays `pending` for the retry.
 * - **-06:** an acceptance write caches the acceptance only while the session that started it is current
 *   (`sessionGeneration`), so a write that resolves after a sign-out cannot store it again.
 *
 * Page memory only.
 */

let generation = 0;
let resolveEnded: () => void = () => {};
let ended: Promise<void> = new Promise<void>(r => { resolveEnded = r; });

/** Rises by one at every session end. */
export function sessionGeneration(): number {
  return generation;
}

/** The current session's end: resolves when `endSession()` next runs. */
export function currentSessionEnd(): Promise<void> {
  return ended;
}

/** The session ends: everything racing it gives up, and the next session gets a new signal. */
export function endSession(): void {
  generation++;
  const done = resolveEnded;
  ended = new Promise<void>(r => { resolveEnded = r; });
  done();
}

/** What `untilSessionEnds` resolves with when the session ended first. */
export const SESSION_ENDED: unique symbol = Symbol('session-ended');

/**
 * `p`'s value, or `SESSION_ENDED` if `end` (a session's `currentSessionEnd()`, read when its step began) resolves
 * first. A later rejection of `p` is handled here, so it never surfaces as unhandled.
 */
export function untilSessionEnds<T>(p: Promise<T>, end: Promise<void>): Promise<T | typeof SESSION_ENDED> {
  return Promise.race<T | typeof SESSION_ENDED>([p, end.then((): typeof SESSION_ENDED => SESSION_ENDED)]);
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Product } from '../types';

/**
 * The write registry (ACCT26 K8, C11; BUILD-SPEC §7): every write the Firestore driver hands to the SDK is reported
 * here, with its kind, its product and, for a product write, the product it sends. A sign-out by choice flushes it
 * (≤ 5 s) and, if anything failed or is still unsettled, asks before signing out; "Keep" holds every product with an
 * unsettled write from the payload recorded here.
 *
 * What stays in the registry:
 * - an entry until it settles; one that resolves leaves at once;
 * - a FAILED entry until a later write of the same kind and product resolves (a product's later save sends the whole
 *   product, so it supersedes an earlier failed one), or until `reset()`. A failed settings, delete or member write
 *   is never superseded: nothing resends it.
 *
 * ⚠️ `reset()` at every session boundary (sign-out, change of person), AFTER any hold and BEFORE the Firestore
 * instance is replaced: a terminated instance's write promise never settles (R7 M3), so an entry from the old session
 * would otherwise stay unsettled for good and be counted at the next person's sign-out.
 */

export type WriteKind = 'product' | 'settings' | 'delete' | 'member' | 'other';

export interface WriteEntry {
  kind: WriteKind;
  productId?: string;
  /** For a product write: the product as the app sent it (before the driver's strip). */
  payload?: Product;
  promise: Promise<unknown>;
  state: 'pending' | 'failed';
  error?: unknown;
}

export interface FlushResult {
  /** Writes that were outstanding when the flush began and resolved by its end. */
  settled: number;
  failed: WriteEntry[];
  unsettled: WriteEntry[];
}

/** Bumped at each `reset()`, so a write of an earlier session that settles later changes nothing. */
let generation = 0;
const entries = new Set<WriteEntry>();
let debounceFlusher: (() => void) | null = null;
let pendingPeek: (() => Product | null) | null = null;

const sameTarget = (a: WriteEntry, b: WriteEntry) => a.kind === b.kind && a.productId === b.productId;

/**
 * Reports a write and returns the SAME promise, so the caller awaits it as before. Registering never changes what the
 * caller sees: a rejection still reaches the caller's own `catch`.
 */
export function trackWrite<T>(
  meta: { kind: WriteKind; productId?: string; payload?: Product },
  promise: Promise<T>,
): Promise<T> {
  const entry: WriteEntry = { ...meta, promise, state: 'pending' };
  const gen = generation;
  entries.add(entry);
  promise.then(
    () => {
      if (gen !== generation) return;
      entries.delete(entry);
      if (entry.kind === 'product') {
        for (const e of entries) if (e.state === 'failed' && sameTarget(e, entry)) entries.delete(e);
      }
    },
    (error: unknown) => {
      if (gen !== generation) return;
      entry.state = 'failed';
      entry.error = error;
    },
  );
  return promise;
}

/**
 * The driver's debounce flush (`flushPendingSaves`), run first by `flush()` so a save still waiting out its 200 ms
 * is handed to the SDK and counted. One slot: the Firestore driver registers itself when created (one Firestore
 * driver is live at a time); `reset()` clears it.
 */
export function setDebounceFlusher(fn: (() => void) | null): void {
  debounceFlusher = fn;
}

/**
 * The driver's product save still waiting out its debounce, WITHOUT sending it (v0.62.0). A sign-out this page did
 * not start (§8.3), a Terms sign-out (§8.2) and a change of person hold it for the account: the session that would
 * send it is gone or is someone else's, so it is read, never flushed. One slot, registered with the debounce flusher;
 * `reset()` clears it.
 */
export function setPendingPeek(fn: (() => Product | null) | null): void {
  pendingPeek = fn;
}

/** The product whose save is still debounced, or null. Never throws. */
export function pendingDebounced(): Product | null {
  try {
    return pendingPeek?.() ?? null;
  } catch {
    return null;
  }
}

/** Every entry not yet resolved: pending and failed. */
export function outstanding(): WriteEntry[] {
  return [...entries];
}

/**
 * Flush (BUILD-SPEC §7): trigger the driver's debounce, then wait until every outstanding write settles or
 * `timeoutMs` passes. Never rejects. Logs `[spert-account] flush settled in <ms> ms (<n> writes, <k> failed)`.
 */
export async function flush(timeoutMs: number): Promise<FlushResult> {
  const started = Date.now();
  try {
    debounceFlusher?.();
  } catch (e) {
    console.error('[spert-account] the debounce flush threw', e);
  }
  const waiting = [...entries].filter(e => e.state === 'pending');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); });
  await Promise.race([Promise.allSettled(waiting.map(e => e.promise)), timeout]);
  clearTimeout(timer);
  // The settle handlers above run as microtasks queued before ours, so `entries` is current here.
  await Promise.resolve();
  const now = [...entries];
  const failed = now.filter(e => e.state === 'failed');
  const unsettled = now.filter(e => e.state === 'pending');
  const settled = waiting.filter(e => !entries.has(e)).length;
  console.info(`[spert-account] flush settled in ${Date.now() - started} ms (${waiting.length} writes, ${failed.length} failed)`);
  return { settled, failed, unsettled };
}

/**
 * The product writes among `list` that can be held in this browser: those with a payload, one per product (the
 * latest registered, which is the newest content).
 */
export function holdable(list: readonly WriteEntry[]): WriteEntry[] {
  const byProduct = new Map<string, WriteEntry>();
  for (const e of list) {
    if (e.kind !== 'product' || !e.payload || !e.productId) continue;
    byProduct.delete(e.productId);
    byProduct.set(e.productId, e);
  }
  return [...byProduct.values()];
}

/** The entries among `list` that cannot be held (deletes, settings, member writes, other): K8's lost writes. */
export function unholdable(list: readonly WriteEntry[]): WriteEntry[] {
  const held = new Set(list.filter(e => e.kind === 'product' && e.payload && e.productId).map(e => e.productId));
  return list.filter(e => !(e.kind === 'product' && e.productId !== undefined && held.has(e.productId)));
}

/** Forget every write (C11): a session boundary. Writes still in flight settle unseen. */
export function reset(): void {
  generation++;
  entries.clear();
  debounceFlusher = null;
  pendingPeek = null;
}

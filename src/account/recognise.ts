// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Product } from '../types';
import {
  indexCloud, logEntries, matchByHistory, matchByOrigin, sharedOriginKeys, type CloudIndex, type CloudRow,
} from '../lib/uploadRecognition';
import { candidateKey } from './keys';
import type { BrowserItem } from './browserItems';

/**
 * Is a browser item already in the account? (ACCT26, BUILD-SPEC §5 step 2; L-09, L-10, L-11, R2.) Read against the
 * server list of this load. Each rung finds the account item; each then asks whether the browser item is UNCHANGED
 * since it was last in step with that account item, so an item edited here afterwards is offered (uncounted) instead
 * of silently skipped (R17's old residual):
 *
 * - (a) its id is in the list (any role) and it is unchanged since it ARRIVED here: `arrival` is the `t` of its LAST
 *   `import` or `local-migration` change-log entry (a re-imported cloud export keeps the id; v0.14.x copied account
 *   products down with `local-migration`). No such entry: never recognised by (a), only "may" (R2).
 * - (b) an owned row holds this uid's `cloud-migration` entry whose lineage names the item (uploadRecognition.ts), and
 *   the item is unchanged since that entry's `t`.
 * - (c) today's origin rule (same `_originRef` and `createdAt`, unshared), and the item is unchanged since the row's
 *   latest `cloud-migration` `t` by this uid.
 *
 * "Unchanged since t" is `Date.parse(updatedAt) < (t + 1) * 1000`: `t` is whole seconds (appendChangeLogEntry floors
 * it), so a save in the same second as the entry still counts as the same moment (L-11). An unreadable `updatedAt` is
 * never unchanged.
 *
 * Any rung recognising wins (with that rung's account id). Otherwise, if any rung found an account item, the item
 * "may already be in your account" (listed, uncounted). Otherwise none.
 */

export type Rung = 'a' | 'b' | 'c';
export type Recognition =
  | { kind: 'recognised'; cloudId: string; rung: Rung }
  | { kind: 'may'; cloudId: string; rung: Rung }
  | { kind: 'none' };

const ARRIVAL_OPS = new Set(['import', 'local-migration']);

/** The `t` of the item's last `import` or `local-migration` entry, or null when it has none (R2). */
export function arrivalTime(product: unknown): number | null {
  const log = logEntries(product);
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (e && ARRIVAL_OPS.has(e.op as string)) return typeof e.t === 'number' && Number.isFinite(e.t) ? e.t : null;
  }
  return null;
}

/** True when `updatedAt` is before the end of second `t` (L-11). False for no `t` or an unreadable date. */
export function unchangedSince(updatedAt: unknown, t: number | null): boolean {
  if (t === null || typeof updatedAt !== 'string') return false;
  return Date.parse(updatedAt) < (t + 1) * 1000;
}

type Found = { rung: Rung; cloudId: string; unchanged: boolean };

function rungs(item: Pick<BrowserItem, 'id' | 'product'>, index: CloudIndex, shared: ReadonlySet<string>): Found[] {
  const product = item.product as Product;
  const updatedAt = product.updatedAt;
  const found: Found[] = [];
  const byId = index.byId.get(item.id);
  if (byId) found.push({ rung: 'a', cloudId: byId.id, unchanged: unchangedSince(updatedAt, arrivalTime(product)) });
  const b = matchByHistory(product, index);
  if (b) found.push({ rung: 'b', cloudId: b.row.id, unchanged: unchangedSince(updatedAt, b.t) });
  const c = matchByOrigin(product, index, shared);
  if (c) found.push({ rung: 'c', cloudId: c.row.id, unchanged: unchangedSince(updatedAt, c.t) });
  return found;
}

/** One item's answer, against an index of the server list and the origin keys shared by browser items. */
export function recogniseItem(
  item: Pick<BrowserItem, 'id' | 'product'>, index: CloudIndex, shared: ReadonlySet<string>,
): Recognition {
  const found = rungs(item, index, shared);
  const hit = found.find(f => f.unchanged);
  if (hit) return { kind: 'recognised', cloudId: hit.cloudId, rung: hit.rung };
  const first = found[0];
  return first ? { kind: 'may', cloudId: first.cloudId, rung: first.rung } : { kind: 'none' };
}

/**
 * Every `local` and `held` item's answer, keyed by candidate key (`{src}:{id}`). `unsent` items are not recognised:
 * they are changes, offered as such. The origin rung's "shared" keys are computed over every local and held item.
 */
export function recogniseItems(items: readonly BrowserItem[], rows: readonly CloudRow[], uid: string): Map<string, Recognition> {
  const index = indexCloud(rows, uid);
  const products = items.filter(i => i.src !== 'unsent');
  const shared = sharedOriginKeys(products.map(i => i.product as Product));
  const out = new Map<string, Recognition>();
  for (const item of products) out.set(candidateKey(item.src, item.id), recogniseItem(item, index, shared));
  return out;
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { KNOWN_PRODUCT_FIELDS } from './validateProduct';

/**
 * The fields a product carries in memory or in an export that a create never writes (ACCT26 K5, P4). ONE list, used
 * by the Firestore driver's `createProduct` and by the account move (BUILD-SPEC §6.1), so the two cannot disagree:
 *
 * - `id`: the document's id is its path, not a field.
 * - `_owner`, `_members`: in-memory aliases the Firestore driver re-attaches on every read. Written at create they
 *   became stored keys that an unmerged replace could never remove (pattern #64).
 * - `_storageRef`, `_exportedBy`, `_exportedById`: export-time fields, injected by `exportProduct`.
 * - `owner`, `members`: authorisation state. Every create sets both itself (`allow create` binds against them), so a
 *   value carried in the product must never reach the write.
 *
 * ⚠️ NOT `_changeLog`: a create writes it for real, and the driver then records those entries as already on the
 * server, so removing it here would lose the create-time entry for good (pattern #64(a)). This is not
 * `doSaveProduct`'s strip, which also removes `_changeLog` and does so for a different reason.
 */
export const TRANSIENT_FIELDS = [
  'id', '_owner', '_members', '_storageRef', '_exportedBy', '_exportedById', 'owner', 'members',
] as const;
export type TransientField = (typeof TRANSIENT_FIELDS)[number];

/** A NEW object without the transient fields; the input is not changed. Shallow: nested values are shared. */
export function stripTransient<T extends object>(product: T): Omit<T, TransientField> {
  const out = { ...product } as Record<string, unknown>;
  for (const k of TRANSIENT_FIELDS) delete out[k];
  return out as Omit<T, TransientField>;
}

/**
 * Import's top-level field rule: keeps only the product fields `validateProduct` keeps (its `KNOWN_PRODUCT_FIELDS`,
 * reused, not restated), and names the rest. A NEW object; the input is not changed. Own enumerable keys only, so a
 * prototype member such as `constructor` is never "kept".
 */
export function applyImportFieldRule<T extends object>(obj: T): { kept: Partial<T>; dropped: string[] } {
  const kept: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (KNOWN_PRODUCT_FIELDS.has(k)) kept[k] = v;
    else dropped.push(k);
  }
  return { kept: kept as Partial<T>, dropped };
}

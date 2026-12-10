// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { applyImportFieldRule, stripTransient } from '../lib/productStrip';

/**
 * The fingerprint of a browser item (ACCT26 K1, R1; BUILD-SPEC §6.8): it decides only whether an item was edited
 * since its upload record was written, so a moved item is removed from this browser only while it is unchanged.
 *
 * Computed over the canonical form of what the move would send: transient fields stripped (`stripTransient`, the
 * create's own strip), import's field rule applied, keys sorted at every depth. `updatedAt` is included (L-12), so a
 * save that changed nothing else still counts as an edit. The caller passes `loadProduct`'s result (after schema
 * migration), or an unsent record's stored product.
 */

/** cyrb53: a fast 53-bit string hash (as AHP's records.ts). Content equality, not security. */
export function cyrb53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** A copy with every plain object's keys in sorted order, at every depth. Arrays keep their order. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(src).sort()) out[k] = sortKeys(src[k]);
  return out;
}

/** JSON with sorted keys at every depth: two values equal as data give the same text, whatever their key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value)) ?? 'undefined';
}

/** The fingerprint of a product as the move would send it. */
export function productFingerprint(product: object): string {
  return cyrb53(canonicalJson(applyImportFieldRule(stripTransient(product)).kept));
}

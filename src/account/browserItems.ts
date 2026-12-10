// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Product } from '../types';
import { loadProduct, loadProductIndex, removeLocalProducts } from '../lib/storage';
import { productFingerprint } from './fingerprint';
import { getUnsent, listUnsent, removeUnsent, type HeldProduct } from './records';
import { lsGet, lsKeys, lsRemove, lsSet, type UploadSource } from './keys';

/**
 * The items in this browser that could go to an account (ACCT26 K4, BUILD-SPEC §5 step 4), from three sources:
 * - `local`: `rp:local` products, through the index (as the Products page lists them);
 * - `held`: this uid's `rp:{uid}:product_*`, found by a PREFIX scan, not the index (S-d: a product its index does not
 *   list). `rp:{uid}:unreadable_product_*` (the fold's set-aside) has another prefix and is never scanned;
 * - `unsent`: this uid's held unsent changes (`spert_acct:unsent:{uid}:*`).
 * An item that cannot be read (an index entry with no product, a product that will not parse) is reported in
 * `unreadable` and is never an item: it is neither listed nor counted (L-13), and nothing here changes it.
 *
 * Read only: nothing is written, except what `loadProduct` itself does for a product stored before schema 2 (it saves
 * the migrated form once, as on every read). Never another uid's stores.
 */

export interface BrowserItem {
  src: UploadSource;
  /** The product id (`local`, `held`) or the held id (`unsent`). */
  id: string;
  name: string;
  updatedAt?: string;
  /** `loadProduct`'s result (after schema migration), or an unsent record's stored product (already K5-stripped). */
  product: Product | HeldProduct;
  /** `productFingerprint(product)` now (K1, L-12). */
  fp: string;
  /** `unsent` only: the account product the changes were made to. */
  sourceId?: string;
  /** `unsent` only: it was someone else's product. */
  shared?: boolean;
  /** `unsent` only: when it was held. */
  heldAt?: number;
}

export interface UnreadableItem { src: UploadSource; id: string }

export interface BrowserItems { items: BrowserItem[]; unreadable: UnreadableItem[] }

/** `rp:{ns}:product_` (storage.ts's key shape). */
const productPrefix = (ns: string) => `rp:${ns}:product_`;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const optText = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function productItem(src: 'local' | 'held', id: string, product: Product): BrowserItem {
  return { src, id, name: text(product.name), updatedAt: optText(product.updatedAt), product, fp: productFingerprint(product) };
}

/** A product of `ns`, or null when it is missing or will not parse. `loadProduct` never throws for either. */
function readProduct(id: string, ns: string): Product | null {
  try {
    return loadProduct(id, ns, false);
  } catch {
    return null;
  }
}

/** The `rp:local` index's ids, in its order; an index that is not a list holds none. */
function localIndexIds(): string[] {
  const index: unknown = loadProductIndex('local');
  if (!Array.isArray(index)) return [];
  const ids: string[] = [];
  for (const entry of index) {
    const id = (entry as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id !== '' && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** `rp:local`'s products, through its index. */
export function localItems(): BrowserItems {
  const out: BrowserItems = { items: [], unreadable: [] };
  for (const id of localIndexIds()) {
    const product = readProduct(id, 'local');
    if (product) out.items.push(productItem('local', id, product));
    else out.unreadable.push({ src: 'local', id });
  }
  return out;
}

/** This uid's held products (`rp:{uid}:product_*`), by prefix. Never another uid's. */
export function heldItems(uid: string): BrowserItems {
  const out: BrowserItems = { items: [], unreadable: [] };
  const prefix = productPrefix(uid);
  for (const key of lsKeys(prefix).sort()) {
    const id = key.slice(prefix.length);
    if (id === '') continue;
    const product = readProduct(id, uid);
    if (product) out.items.push(productItem('held', id, product));
    else out.unreadable.push({ src: 'held', id });
  }
  return out;
}

function unsentItem(heldId: string, rec: NonNullable<ReturnType<typeof getUnsent>>): BrowserItem {
  return {
    src: 'unsent', id: heldId, name: rec.name, updatedAt: optText(rec.product.updatedAt), product: rec.product,
    fp: productFingerprint(rec.product), sourceId: rec.sourceId, shared: rec.shared, heldAt: rec.heldAt,
  };
}

/** This uid's held unsent changes. An unreadable record is not listed (records.ts drops it). */
export function unsentItems(uid: string): BrowserItems {
  return { items: listUnsent(uid).map(({ heldId, rec }) => unsentItem(heldId, rec)), unreadable: [] };
}

/** All three sources for this uid: rp:local, then this uid's held products, then this uid's unsent changes. */
export function browserItems(uid: string): BrowserItems {
  const parts = [localItems(), heldItems(uid), unsentItems(uid)];
  return { items: parts.flatMap(p => p.items), unreadable: parts.flatMap(p => p.unreadable) };
}

/**
 * One item read again now (for a move or a Close: its fingerprint must be today's), or null when it is gone or
 * unreadable. A `local` item counts only while the rp:local index still lists it.
 */
export function readItem(uid: string, src: UploadSource, id: string): BrowserItem | null {
  if (src === 'unsent') {
    const rec = getUnsent(uid, id);
    return rec ? unsentItem(id, rec) : null;
  }
  if (src === 'local' && !localIndexIds().includes(id)) return null;
  const product = readProduct(id, src === 'local' ? 'local' : uid);
  return product ? productItem(src, id, product) : null;
}

/** Removes this uid's held product and its held index entry; creates no index where there was none (S-d). */
function removeHeld(uid: string, id: string): void {
  lsRemove(`${productPrefix(uid)}${id}`);
  const indexKey = `rp:${uid}:products_index`;
  const raw = lsGet(indexKey);
  if (raw === null) return;
  try {
    const index: unknown = JSON.parse(raw);
    if (!Array.isArray(index)) return;
    const kept = index.filter(e => (e as { id?: unknown } | null)?.id !== id);
    if (kept.length !== index.length) lsSet(indexKey, JSON.stringify(kept));
  } catch {
    // an unreadable index is left as it is
  }
}

/**
 * Removes a browser item (a Close after a move, or a `moved` record resolved at load; BUILD-SPEC §6.6): the rp:local
 * product and its index entry (through storage.ts, which also drops a save of it still waiting), or this uid's held
 * product and its held index entry, or the unsent record. The CALLER checks the fingerprint first (R1).
 */
export function removeBrowserItem(uid: string, src: UploadSource, id: string): void {
  if (src === 'local') removeLocalProducts([id], 'local');
  else if (src === 'held') removeHeld(uid, id);
  else removeUnsent(uid, id);
}

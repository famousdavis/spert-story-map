// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Product } from '../types';
import { stripTransient, type TransientField } from '../lib/productStrip';
import {
  MOVED_LINE_KEY, UPLOAD_PREFIX, dismissedKey, lsJSON, lsKeys, lsRemove, lsSetJSON, unsentKey, unsentPrefix,
  uploadKey, uploadPrefix, type UploadSource,
} from './keys';

/**
 * The account's records in this browser (ACCT26, BUILD-SPEC §1, §5, §6): upload records, held unsent changes,
 * dismissals and the moved line. Every read checks the shape and treats anything else as absent; every write
 * reports whether storage took it (a full store is `REASON_FAILED` for a move, L-14). Nothing here touches Firestore.
 */

const SOURCES: readonly UploadSource[] = ['local', 'held', 'unsent'];
const isSource = (v: unknown): v is UploadSource => typeof v === 'string' && (SOURCES as readonly string[]).includes(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ── Upload records: `spert_acct:upload:{uid}:{src}:{id}` ───────────────────────────────────────────────────────────

export type UploadState = 'pending' | 'moved' | 'kept';

/**
 * One browser item's upload to one account (P1: no payload; a Story Map product is one document, so a retry re-reads
 * the browser item and creates only while it still matches `fp`).
 * - `accountId`: the id this browser minted for the account copy (or, for a recognised earlier upload, its id);
 * - `fp`: the browser item's fingerprint when the record was written (`fingerprint.ts`);
 * - `name`: the item's name then, for a result line after the item is gone.
 */
export interface UploadRecord { accountId: string; at: number; fp: string; state: UploadState; name: string }

export interface ListedRecord { uid: string; src: UploadSource; id: string; rec: UploadRecord }

function asRecord(v: unknown): UploadRecord | null {
  if (!isObj(v)) return null;
  const { accountId, at, fp, state, name } = v;
  if (typeof accountId !== 'string' || accountId === '' || typeof at !== 'number' || typeof fp !== 'string') return null;
  if (state !== 'pending' && state !== 'moved' && state !== 'kept') return null;
  return { accountId, at, fp, state, name: typeof name === 'string' ? name : '' };
}

export function getRecord(uid: string, src: UploadSource, id: string): UploadRecord | null {
  return asRecord(lsJSON(uploadKey(uid, src, id)));
}

/** False when storage refused the write (full or unavailable). */
export function putRecord(uid: string, src: UploadSource, id: string, rec: UploadRecord): boolean {
  return lsSetJSON(uploadKey(uid, src, id), rec);
}

export function removeRecord(uid: string, src: UploadSource, id: string): void {
  lsRemove(uploadKey(uid, src, id));
}

/**
 * `{uid}:{src}:{id}` after the prefix, split at the first two colons: a uid holds none (Firebase uids are letters and
 * digits) and `src` is one of three words, so an id may hold any character, a colon included.
 */
function parseUploadKey(key: string): { uid: string; src: UploadSource; id: string } | null {
  const rest = key.slice(UPLOAD_PREFIX.length);
  const a = rest.indexOf(':');
  const b = a < 0 ? -1 : rest.indexOf(':', a + 1);
  if (a <= 0 || b < 0) return null;
  const src = rest.slice(a + 1, b);
  const id = rest.slice(b + 1);
  return isSource(src) && id !== '' ? { uid: rest.slice(0, a), src, id } : null;
}

function listUnder(prefix: string): ListedRecord[] {
  const out: ListedRecord[] = [];
  for (const key of lsKeys(prefix)) {
    const parsed = parseUploadKey(key);
    const rec = parsed && asRecord(lsJSON(key));
    if (parsed && rec) out.push({ ...parsed, rec });
  }
  return out;
}

/** Every readable upload record of this account. Never another account's. */
export function listRecords(uid: string): ListedRecord[] {
  return listUnder(uploadPrefix(uid)).filter(r => r.uid === uid);
}

/** Every readable upload record of every account (§9.3 reads it to drop `kept` records whose item is gone). */
export function listAllRecords(): ListedRecord[] {
  return listUnder(UPLOAD_PREFIX);
}

/** The records of every account for one browser item (each account's own record of it). */
export function recordsForItem(src: UploadSource, id: string): ListedRecord[] {
  return listUnder(UPLOAD_PREFIX).filter(r => r.src === src && r.id === id);
}

/**
 * True when ANY account has a `pending` record for this browser item (L-05): its move may have landed in that account,
 * so no other account is offered it until that one resolves.
 */
export function pendingForAnyUid(src: UploadSource, id: string): boolean {
  return recordsForItem(src, id).some(r => r.rec.state === 'pending');
}

// ── Held unsent changes: `spert_acct:unsent:{uid}:{heldId}` ───────────────────────────────────────────────────────

/** A product as held: K5-stripped (no id, no owner or member fields, no export fields). */
export type HeldProduct = Omit<Product, TransientField>;

/**
 * Changes to an account product that had not reached the account when its person signed out (K8): held for that
 * person only, offered at their next sign-in as "Unsent changes to ‹name›", moved under a new id.
 * - `sourceId`: the account product they were made to;
 * - `shared`: it was someone else's product (`_owner !== uid`, computed before the strip removed `_owner`).
 */
export interface UnsentRecord { sourceId: string; name: string; shared: boolean; heldAt: number; product: HeldProduct }

function asUnsent(v: unknown): UnsentRecord | null {
  if (!isObj(v) || !isObj(v.product)) return null;
  const { sourceId, name, shared, heldAt } = v;
  if (typeof sourceId !== 'string' || typeof shared !== 'boolean' || typeof heldAt !== 'number') return null;
  return { sourceId, name: typeof name === 'string' ? name : '', shared, heldAt, product: v.product as HeldProduct };
}

/** A new held id: `h-` and a CSPRNG uuid (G2). */
export function newHeldId(): string {
  return `h-${crypto.randomUUID()}`;
}

/**
 * Holds `product` for `uid` (K5, K8). `shared` is read from `_owner` BEFORE the strip (which removes it); a product
 * with no `_owner` counts as shared, because only the owner field proves it was this person's. Returns the held id,
 * or null when storage refused it.
 */
export function holdUnsent(uid: string, product: Product, now: number = Date.now()): string | null {
  const shared = (product as Product & { _owner?: unknown })._owner !== uid;
  const heldId = newHeldId();
  const rec: UnsentRecord = { sourceId: product.id, name: product.name, shared, heldAt: now, product: stripTransient(product) };
  return lsSetJSON(unsentKey(uid, heldId), rec) ? heldId : null;
}

export function getUnsent(uid: string, heldId: string): UnsentRecord | null {
  return asUnsent(lsJSON(unsentKey(uid, heldId)));
}

/** This account's readable held changes. An unreadable one is not listed (L-13). */
export function listUnsent(uid: string): { heldId: string; rec: UnsentRecord }[] {
  const prefix = unsentPrefix(uid);
  const out: { heldId: string; rec: UnsentRecord }[] = [];
  for (const key of lsKeys(prefix)) {
    const rec = asUnsent(lsJSON(key));
    if (rec) out.push({ heldId: key.slice(prefix.length), rec });
  }
  return out;
}

export function removeUnsent(uid: string, heldId: string): void {
  lsRemove(unsentKey(uid, heldId));
}

// ── Dismissals: `spert_acct:dismissed:{uid}`, candidate keys `{src}:{id}` ────────────────────────────────────────────

export function getDismissed(uid: string): Set<string> {
  const v = lsJSON<unknown>(dismissedKey(uid));
  return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []);
}

/** Adds candidate keys to this account's dismissed list ("Don't show again for these"). False if storage refused. */
export function addDismissed(uid: string, keys: readonly string[]): boolean {
  const all = getDismissed(uid);
  keys.forEach(k => all.add(k));
  return lsSetJSON(dismissedKey(uid), [...all]);
}

/** Removes candidate keys from the dismissed list (an item that is no longer a candidate). */
export function removeDismissed(uid: string, keys: readonly string[]): void {
  const all = getDismissed(uid);
  if (!keys.some(k => all.delete(k))) return;
  if (all.size === 0) lsRemove(dismissedKey(uid));
  else lsSetJSON(dismissedKey(uid), [...all]);
}

// ── The moved line: `spert_acct:movedLine` = `{n, at}` (D19.1, P3) ───────────────────────────────────────────────────

export interface MovedLine { n: number; at: number }

export function readMovedLine(): MovedLine | null {
  const v = lsJSON<unknown>(MOVED_LINE_KEY);
  if (!isObj(v) || typeof v.n !== 'number' || !Number.isInteger(v.n) || v.n < 1 || typeof v.at !== 'number') return null;
  return { n: v.n, at: v.at };
}

/**
 * Records that `n` products were moved out of this browser. A line not yet dismissed is added to (one line for every
 * move since the last Got it), dated by the latest move. Names no product and no account.
 */
export function addMovedLine(n: number, now: number = Date.now()): boolean {
  if (!Number.isInteger(n) || n < 1) return true;
  const prev = readMovedLine();
  return lsSetJSON(MOVED_LINE_KEY, { n: (prev?.n ?? 0) + n, at: now });
}

export function clearMovedLine(): void {
  lsRemove(MOVED_LINE_KEY);
}

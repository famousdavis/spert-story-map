// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, getDoc, getDocFromServer, setDoc, deleteField, FieldPath } from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { PROJECTS_COL, SETTINGS_COL } from '../lib/firestoreCollections';
import { sanitizeForFirestore } from '../lib/firestoreUtils';
import { appendChangeLogEntry } from '../lib/storage';
import { applyImportFieldRule, stripTransient } from '../lib/productStrip';
import { isPermissionDenied, isUnavailableError } from '../lib/firestoreErrors';
import { REASON_FAILED, REASON_UNREACHABLE, REASON_UNREADABLE } from '../lib/spert-account';
import type { Product } from '../types';
import { readItem, removeBrowserItem, type BrowserItem } from './browserItems';
import { fieldsOutsideAllowlist } from './projectFields';
import { addMovedLine, getRecord, listRecords, putRecord, removeRecord, type UploadRecord } from './records';
import { settingsEntriesFor } from './uploadSettings';
import { candidateKey, type UploadSource } from './keys';
import { withAccountLock } from './lock';
import { buildMaskedWrite } from '../lib/prefEntries';
import { SESSION_ENDED, currentSessionEnd, sessionGeneration, untilSessionEnds } from './sessionEnd';

/**
 * The move into the account (ACCT26, BUILD-SPEC §6; K1, K3, K5, P1, P4, R1, L-14, L-15, L-21). One item at a time,
 * each under the account's lock:
 *
 * 1. Content: `stripTransient` (the create's own strip), then import's field rule (dropped names are logged), then
 *    `owner`, `members`, `updatedAt` and a `{op: 'cloud-migration', uid, source: <browser id>}` entry. A field still
 *    outside the rules' allowlist fails the item (`REASON_FAILED`) with nothing written.
 * 2. The record, re-read: `pending` → resume its account id; an unchanged `kept` → skipped; an unchanged `moved` →
 *    already moved. Otherwise a `pending` record with a new id (a failed record write → `REASON_FAILED`, L-14).
 * 3. `getDoc(accountId)`: refused (`permission-denied`: the rules refuse a get of a missing product) → absent → create
 *    if the item still matches the record's fingerprint, else drop the record (P1: nothing written, the item stays a
 *    candidate). Found → an earlier attempt's create landed: never a second create (L-15). Any other error → the record
 *    stays `pending`, `REASON_UNREACHABLE`.
 * 4. One masked settings write (`uploadSettings.ts`), read fresh first: the item's colour, archive and order slot, and
 *    D19.3's export name and identifier. A colour or archive the 1,000 cap refuses does not block the move (W-8).
 * 5. `moved`. Nothing leaves this browser here: `closeResult` removes each moved item only if it still matches (R1).
 *
 * Every network wait inside the lock races the session's end (`sessionEnd.ts`, review -02): when the session ends
 * first, the item fails `REASON_UNREACHABLE` with its record left `pending` for the retry, and the lock is released.
 * A move whose session has already ended starts nothing: before it asks for the lock, and again when its turn comes.
 */

export type MoveResult =
  | { status: 'moved'; src: UploadSource; id: string; key: string; name: string; accountId: string; prefsRefused: boolean }
  | { status: 'skipped'; src: UploadSource; id: string; key: string; name: string; why: 'kept-unchanged' | 'changed-since-attempt' }
  | { status: 'failed'; src: UploadSource; id: string; key: string; name: string; reason: string };

export interface MoveOptions {
  now?: () => number;
  /** A new account id (G2: `crypto.randomUUID()`). */
  mintId?: () => string;
  /**
   * The account session the move belongs to; the current one unless given. ⚠️ A window gives the one it was opened in:
   * from a session's end until its page goes, the current one is already the next.
   */
  session?: number;
}

interface Ctx {
  uid: string; now: () => number; mintId: () => string;
  /** The session the move belongs to: its number and, while it is the current one, its end. */
  gen: number; end: Promise<void>;
}
type Base = { src: UploadSource; id: string; key: string; name: string };

const failed = (b: Base, reason: string): MoveResult => ({ status: 'failed', ...b, reason });

function requireDb() {
  const db = getDb();
  if (!db) throw Object.assign(new Error('Cloud storage unavailable.'), { code: 'unavailable' });
  return db;
}

/** Step 1: what the create writes, or the names the rules would refuse. Exported for tests. */
export function accountContent(uid: string, item: Pick<BrowserItem, 'id' | 'product'>, now: number):
  { data: Record<string, unknown>; outside: string[] } {
  const { kept, dropped } = applyImportFieldRule(stripTransient(item.product));
  if (dropped.length > 0) console.warn('[spert-account] fields not moved (unknown to this app):', dropped.join(', '));
  const content = kept as Partial<Product>;
  const data: Record<string, unknown> = {
    ...sanitizeForFirestore(content),
    _changeLog: sanitizeForFirestore(appendChangeLogEntry(content, { op: 'cloud-migration', uid, source: item.id })),
    owner: uid,
    members: { [uid]: 'owner' },
    updatedAt: new Date(now).toISOString(),
  };
  return { data, outside: fieldsOutsideAllowlist(data) };
}

/** Step 2: the record to work with, or the answer without touching the account. */
function claimRecord(ctx: Ctx, b: Base, item: BrowserItem): { rec: UploadRecord } | { result: MoveResult } {
  const rec = getRecord(ctx.uid, b.src, b.id);
  if (rec?.state === 'pending') return { rec };
  if (rec?.state === 'kept' && rec.fp === item.fp) return { result: { status: 'skipped', ...b, why: 'kept-unchanged' } };
  if (rec?.state === 'moved' && rec.fp === item.fp) {
    return { result: { status: 'moved', ...b, accountId: rec.accountId, prefsRefused: false } };
  }
  const fresh: UploadRecord = { accountId: ctx.mintId(), at: ctx.now(), fp: item.fp, state: 'pending', name: b.name };
  return putRecord(ctx.uid, b.src, b.id, fresh) ? { rec: fresh } : { result: failed(b, REASON_FAILED) };
}

/** Step 3. 'ready' when the account copy exists (created now or earlier); otherwise the answer. */
async function ensureCreated(ctx: Ctx, b: Base, item: BrowserItem, rec: UploadRecord): Promise<'ready' | MoveResult> {
  const ref = doc(requireDb(), PROJECTS_COL, rec.accountId);
  try {
    if ((await untilSessionEnds(getDoc(ref), ctx.end)) === SESSION_ENDED) return failed(b, REASON_UNREACHABLE);
    return 'ready'; // it exists: an earlier attempt's create landed (L-15)
  } catch (e) {
    if (!isPermissionDenied(e)) return failed(b, REASON_UNREACHABLE);
  }
  if (item.fp !== rec.fp) {
    removeRecord(ctx.uid, b.src, b.id); // P1: no account copy, and the item changed since: start again later
    return { status: 'skipped', ...b, why: 'changed-since-attempt' };
  }
  const { data, outside } = accountContent(ctx.uid, item, ctx.now());
  if (outside.length > 0) {
    console.warn('[spert-account] not moved: fields the account does not accept:', outside.join(', '));
    removeRecord(ctx.uid, b.src, b.id);
    return failed(b, REASON_FAILED);
  }
  try {
    const wrote = await untilSessionEnds(setDoc(doc(requireDb(), PROJECTS_COL, rec.accountId), data), ctx.end);
    // The session ended first: the create may still land, so the record stays `pending` and the retry's get decides.
    return wrote === SESSION_ENDED ? failed(b, REASON_UNREACHABLE) : 'ready';
  } catch (e) {
    if (isUnavailableError(e)) return failed(b, REASON_UNREACHABLE);
    // Refused by the rules: nothing landed, so the record goes and nothing blocks the item elsewhere (L-05).
    if (isPermissionDenied(e)) removeRecord(ctx.uid, b.src, b.id);
    return failed(b, REASON_FAILED);
  }
}

/** Step 4. True when written; the cap's refusal is reported, not a failure (L-21). */
async function writeSettings(ctx: Ctx, item: BrowserItem, accountId: string): Promise<{ prefsRefused: boolean } | string> {
  const ref = doc(requireDb(), SETTINGS_COL, ctx.uid);
  try {
    const snap = await untilSessionEnds(getDocFromServer(ref), ctx.end);
    if (snap === SESSION_ENDED) return REASON_UNREACHABLE;
    const fresh = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
    const { entries, prefsRefused } = settingsEntriesFor(ctx.uid, item, accountId, fresh);
    if (entries.length > 0) {
      const { data, fields } = buildMaskedWrite(entries, sanitizeForFirestore, deleteField, segs => new FieldPath(...segs));
      const wrote = await untilSessionEnds(setDoc(doc(requireDb(), SETTINGS_COL, ctx.uid), data, { mergeFields: fields }), ctx.end);
      if (wrote === SESSION_ENDED) return REASON_UNREACHABLE;
    }
    return { prefsRefused };
  } catch (e) {
    return isUnavailableError(e) ? REASON_UNREACHABLE : REASON_FAILED;
  }
}

/** What an answer says of the item: its own name, or the one its record kept. */
const baseOf = (uid: string, src: UploadSource, id: string, item: BrowserItem | null): Base =>
  ({ src, id, key: candidateKey(src, id), name: item?.name ?? getRecord(uid, src, id)?.name ?? '' });

const isOver = (ctx: Ctx): boolean => sessionGeneration() !== ctx.gen;

async function moveOne(ctx: Ctx, src: UploadSource, id: string): Promise<MoveResult> {
  const item = readItem(ctx.uid, src, id);
  const b = baseOf(ctx.uid, src, id, item);
  if (!item) return failed(b, REASON_UNREADABLE);
  // Its session ended while it waited for the lock: start nothing (no record written, nothing sent).
  if (isOver(ctx)) return failed(b, REASON_UNREACHABLE);
  const claimed = claimRecord(ctx, b, item);
  if ('result' in claimed) return claimed.result;
  const { rec } = claimed;
  const created = await ensureCreated(ctx, b, item, rec);
  if (created !== 'ready') return created;
  const settings = await writeSettings(ctx, item, rec.accountId);
  if (typeof settings === 'string') return failed(b, settings);
  putRecord(ctx.uid, src, id, { ...rec, state: 'moved' });
  return { status: 'moved', ...b, accountId: rec.accountId, prefsRefused: settings.prefsRefused };
}

/** `end` is `gen`'s own when `gen` is the current session. When it is not, that session is over and nothing waits on it. */
function context(uid: string, opts: MoveOptions): Ctx {
  return {
    uid, now: opts.now ?? Date.now, mintId: opts.mintId ?? (() => crypto.randomUUID()),
    gen: opts.session ?? sessionGeneration(), end: currentSessionEnd(),
  };
}

/**
 * Moves the ticked items, in the order given (the page's tile order), one at a time, each under the lock. Once the
 * session has ended, the items not yet begun are answered without asking for the lock.
 */
export async function moveItems(
  uid: string, items: readonly { src: UploadSource; id: string }[], opts: MoveOptions = {},
): Promise<MoveResult[]> {
  const ctx = context(uid, opts);
  const results: MoveResult[] = [];
  for (const { src, id } of items) {
    results.push(isOver(ctx)
      ? failed(baseOf(uid, src, id, readItem(uid, src, id)), REASON_UNREACHABLE)
      : await withAccountLock(uid, () => moveOne(ctx, src, id)));
  }
  return results;
}

/**
 * P1's retry (BUILD-SPEC §5 step 3) for this uid's `pending` records, after the per-account phase (which returns
 * them, and must not call this inside its own lock). A record whose item is gone is dropped: nothing in this browser
 * is left to protect. Returns the outcome of each retried move.
 */
export async function retryPendingMoves(uid: string, opts: MoveOptions = {}): Promise<MoveResult[]> {
  const ctx = context(uid, opts);
  const results: MoveResult[] = [];
  for (const r of listRecords(uid)) {
    if (r.rec.state !== 'pending') continue;
    results.push(await withAccountLock(uid, () => {
      const rec = getRecord(uid, r.src, r.id);
      if (rec?.state !== 'pending') return { status: 'skipped', src: r.src, id: r.id, key: candidateKey(r.src, r.id), name: r.rec.name, why: 'changed-since-attempt' } as const;
      if (!readItem(uid, r.src, r.id)) {
        removeRecord(uid, r.src, r.id);
        return failed({ src: r.src, id: r.id, key: candidateKey(r.src, r.id), name: r.rec.name }, REASON_UNREADABLE);
      }
      return moveOne(ctx, r.src, r.id);
    }));
  }
  return results;
}

export interface CloseOutcome { removed: number; kept: number; stayed: number }

function closeOne(uid: string, r: Extract<MoveResult, { status: 'moved' }>, keep: boolean): keyof CloseOutcome | null {
  const rec = getRecord(uid, r.src, r.id);
  if (rec?.state !== 'moved') return null;
  const item = readItem(uid, r.src, r.id);
  if (keep && item) {
    // §7.4: the fingerprint of what the move sent, so an edit made during the move makes the copy a candidate again.
    putRecord(uid, r.src, r.id, { ...rec, state: 'kept', at: Date.now() });
    return 'kept';
  }
  removeRecord(uid, r.src, r.id);
  if (!item) return null;
  if (keep || item.fp !== rec.fp) return 'stayed'; // edited since its move (R1): it stays, a candidate again
  removeBrowserItem(uid, r.src, r.id);
  return 'removed';
}

/**
 * The result screen's Close (BUILD-SPEC §6.6, §6.7). Each `moved` item leaves this browser ONLY if it still matches
 * its record's fingerprint (R1); one edited since stays, a candidate again (its record is dropped). An item whose key
 * is in `keepKeys` ("Keep a copy") stays where it is and its record becomes `kept`, with the fingerprint of what the
 * move sent (§7.4; a held copy stays held, C8); nothing is written back. Writes the moved line when at least one product left.
 */
export async function closeResult(
  uid: string, results: readonly MoveResult[], keepKeys: ReadonlySet<string> = new Set(),
): Promise<CloseOutcome> {
  return withAccountLock(uid, () => {
    const out: CloseOutcome = { removed: 0, kept: 0, stayed: 0 };
    for (const r of results) {
      if (r.status !== 'moved') continue;
      const what = closeOne(uid, r, keepKeys.has(r.key));
      if (what) out[what]++;
    }
    if (out.removed > 0) addMovedLine(out.removed);
    return out;
  });
}

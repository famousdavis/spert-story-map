// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { CloudRow } from '../lib/uploadRecognition';
import { browserItems, readItem, removeBrowserItem, type BrowserItem, type UnreadableItem } from './browserItems';
import { recogniseItems, type Recognition } from './recognise';
import {
  addMovedLine, getDismissed, getRecord, listRecords, pendingForAnyUid, putRecord, removeRecord, type ListedRecord,
} from './records';
import { BOOT_KEY, OLD_MODE_KEY, candidateKey, lsGet, lsKeys, lsRemove, readOldMode } from './keys';
import { withAccountLock } from './lock';

/**
 * The per-account phase (ACCT26, BUILD-SPEC §5), at each settle signed in, after the Terms check, with the rows of
 * that load's server read of the members query (K7, C-22). The caller does not run it when that read failed (§9.4:
 * nothing recognised, counted or resolved). Under the account's lock (K3), so two tabs never run it at once.
 *
 * 1. Recognise every rp:local and held item with no record for this uid (recognise.ts); a recognised one gets a `kept`
 *    record for this uid (fingerprint now).
 * 2. Resolve this uid's records: a `moved` one whose item is present removes the item ONLY on a fingerprint match (K1,
 *    R1), and adds it to the moved line (D19.1), else the record goes and the item is a candidate again; an item gone drops its `moved` or `kept` record
 *    (L-20); a `pending` one is left for the move's retry (`upload.ts` `retryPendingMoves`), returned in `pending`.
 * 3. Candidates from all three sources alike (K4): readable (L-13); no `pending` record for ANY uid (L-05); no
 *    unchanged `kept` record for this uid; not recognised. "May already be in your account" and dismissed ones are
 *    listed, uncounted.
 * 4. D10 (K2, R5): see `d10`.
 *
 * Never reads or writes another uid's stores or records (other uids' records are only READ for L-05).
 */

export interface Candidate extends BrowserItem {
  /** `{src}:{id}`: the dismissed list's key. */
  key: string;
  /** Counted in the candidates line and opens the offer. False for "may already" and dismissed. */
  counted: boolean;
  mayAlready: boolean;
  dismissed: boolean;
}

export interface PerAccountInput {
  uid: string;
  /** This load's server read of the members query (raw rows). */
  rows: readonly CloudRow[];
  /** The account settled by restoring a session the boot phase hinted at (C2-07). */
  settledByRestoreWithHint: boolean;
  /** An invitation token is waiting: D10 neither opens nor is consumed (L2-04). */
  inviteTokenPresent: boolean;
  now?: number;
}

export interface PerAccountResult {
  /** Every listed candidate, counted or not, in source order (rp:local, held, unsent). */
  candidates: Candidate[];
  /** How many are counted (the candidates line's number). */
  counted: number;
  /** The listed ones that may already be in the account. */
  mayAlready: Candidate[];
  /** The listed held ones (`held` and `unsent` sources): "Saved here while you were signed in" / "Unsent changes". */
  held: Candidate[];
  /** 'd10' when the offer opens by itself with `firstVisitText`. */
  openOffer: 'd10' | null;
  /** This uid's `pending` records, for the move's retry (P1), which takes the lock itself. */
  pending: ListedRecord[];
  /** Browser items that could not be read: never listed or counted (L-13). */
  unreadable: UnreadableItem[];
}

/** Step 1: a `kept` record for each item recognised as already in the account. */
function recordRecognised(uid: string, items: BrowserItem[], rows: readonly CloudRow[], now: number): Map<string, Recognition> {
  const fresh = items.filter(i => i.src !== 'unsent' && getRecord(uid, i.src, i.id) === null);
  const found = recogniseItems(fresh, rows, uid);
  for (const item of fresh) {
    const r = found.get(candidateKey(item.src, item.id));
    if (r?.kind !== 'recognised') continue;
    putRecord(uid, item.src, item.id, { accountId: r.cloudId, at: now, fp: item.fp, state: 'kept', name: item.name });
  }
  return found;
}

/**
 * Step 2. Returns the `pending` records left for the retry. A `moved` record that removes its item here (a page that
 * closed before the result screen's Close) adds to the moved line, as a Close does (D19.1, P3: any removal by a move
 * that did not keep it).
 */
function resolveRecords(uid: string, now: number): ListedRecord[] {
  const pending: ListedRecord[] = [];
  let removed = 0;
  for (const r of listRecords(uid)) {
    if (r.rec.state === 'pending') {
      pending.push(r);
      continue;
    }
    const item = readItem(uid, r.src, r.id);
    if (r.rec.state === 'moved' && item && item.fp === r.rec.fp) {
      removeBrowserItem(uid, r.src, r.id);
      removed++;
    }
    if (r.rec.state === 'moved' || !item) removeRecord(uid, r.src, r.id);
  }
  if (removed > 0) addMovedLine(removed, now);
  return pending;
}

/** Step 3. */
function toCandidates(uid: string, items: BrowserItem[], found: Map<string, Recognition>): Candidate[] {
  const dismissed = getDismissed(uid);
  const out: Candidate[] = [];
  for (const item of items) {
    const key = candidateKey(item.src, item.id);
    if (pendingForAnyUid(item.src, item.id)) continue;
    const rec = getRecord(uid, item.src, item.id);
    if (rec && rec.state !== 'kept') continue; // a `moved` left standing (fingerprint mismatch was dropped above)
    if (rec?.state === 'kept' && rec.fp === item.fp) continue;
    const recognition = rec ? undefined : found.get(key);
    if (recognition?.kind === 'recognised') continue;
    const mayAlready = recognition?.kind === 'may';
    const isDismissed = dismissed.has(key);
    out.push({ ...item, key, mayAlready, dismissed: isDismissed, counted: !mayAlready && !isDismissed });
  }
  return out;
}

/** True when this uid owns any `rp:{uid}:*` key (it was signed in here with v0.33.0–v0.56.0's namespaced store). */
function ownsUidStore(uid: string): boolean {
  return lsKeys(`rp:${uid}:`).length > 0;
}

/**
 * Step 4, D10 (K2, R5). `oldMode` is consumed at the first signed-in settle after the boot marker exists, whether or
 * not the offer opens, and BEFORE it opens; except with an invitation token waiting (neither opened nor consumed,
 * L2-04) or no boot marker (neither, L2-03). It opens only if `oldMode` was 'local-signed-in' AND something can be
 * offered (a counted candidate, or a held item that is not dismissed) AND this account settled by restoring with the
 * boot hint or owns an `rp:{uid}:*` key (C2-07).
 */
function d10(input: PerAccountInput, candidates: Candidate[]): 'd10' | null {
  if (lsGet(BOOT_KEY) === null || input.inviteTokenPresent) return null;
  const oldMode = readOldMode();
  if (lsGet(OLD_MODE_KEY) === null) return null;
  lsRemove(OLD_MODE_KEY);
  if (oldMode !== 'local-signed-in') return null;
  const offerable = candidates.some(c => c.counted || (c.src !== 'local' && !c.dismissed));
  if (!offerable) return null;
  return input.settledByRestoreWithHint || ownsUidStore(input.uid) ? 'd10' : null;
}

export async function runPerAccountPhase(input: PerAccountInput): Promise<PerAccountResult> {
  const { uid } = input;
  const now = input.now ?? Date.now();
  return withAccountLock(uid, () => {
    const first = browserItems(uid);
    const found = recordRecognised(uid, first.items, input.rows, now);
    const pending = resolveRecords(uid, now);
    const { items, unreadable } = browserItems(uid); // again: step 2 may have removed items
    const candidates = toCandidates(uid, items, found);
    return {
      candidates,
      counted: candidates.filter(c => c.counted).length,
      mayAlready: candidates.filter(c => c.mayAlready),
      held: candidates.filter(c => c.src !== 'local'),
      openOffer: d10(input, candidates),
      pending,
      unreadable,
    };
  });
}

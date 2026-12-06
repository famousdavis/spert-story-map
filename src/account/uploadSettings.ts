// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { loadPreferences } from '../lib/storage';
import { addEntry, type PrefEntry } from '../lib/prefEntries';
import { hasRoomFor, prefEntries, prefOf, sanitizeProjectPrefs, type ProjectPref } from '../lib/projectPrefs';
import type { UserSettings } from '../types';
import type { BrowserItem } from './browserItems';
import { lsGet } from './keys';

/**
 * The settings a move carries into the account (ACCT26, BUILD-SPEC §6.4; L-21, L-24, D19.3), as entries for ONE
 * masked write, built from the account's settings as just read (R63, R89):
 *
 * - The item's colour and archive, under its new account id, from the item's own settings (L-24): a held item's from
 *   this person's held settings (`rp:{uid}:preferences`); an rp:local item's from this person's held settings first,
 *   unless a held product of the same id exists, then from `rp:local:preferences` (Step 1 §3.4's order, kept). An
 *   unsent change has none. Refused, not written, when the account already holds 1,000 entries (`prefsRefused`, W-8).
 * - Its order slot: the new id after every id the account's order already holds (moved one at a time in the page's
 *   tile order, so a batch keeps that order).
 * - D19.3: when this person has held settings, each of the export name and identifier that is EMPTY in the account
 *   is filled from them. Never replaces a value, never from `rp:local:preferences` or another uid.
 * Nothing else account-wide (the caution switch is the browser's).
 */

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const hasPref = (p: ProjectPref) => Boolean(p.color || p.archived);

/** The settings an item's colour and archive come from, in order (L-24). */
function prefSources(uid: string, item: BrowserItem): UserSettings[] {
  const held = lsGet(`rp:${uid}:preferences`) !== null ? loadPreferences(uid) : null;
  if (item.src === 'unsent') return [];
  if (item.src === 'held') return held ? [held] : [];
  const heldTwin = lsGet(`rp:${uid}:product_${item.id}`) !== null;
  return [...(held && !heldTwin ? [held] : []), loadPreferences('local')];
}

function itemPref(uid: string, item: BrowserItem): ProjectPref {
  for (const s of prefSources(uid, item)) {
    const p = prefOf(sanitizeProjectPrefs(s.projectPrefs), item.id);
    if (hasPref(p)) return p;
  }
  return {};
}

function orderEntry(account: Record<string, unknown>, accountId: string): PrefEntry | null {
  const stored = Array.isArray(account.projectOrder) ? account.projectOrder : [];
  const order: string[] = [];
  for (const v of stored) if (typeof v === 'string' && !order.includes(v)) order.push(v);
  if (order.includes(accountId)) return null;
  return { path: ['projectOrder'], value: [...order, accountId] };
}

function attributionEntries(uid: string, account: Record<string, unknown>): PrefEntry[] {
  if (lsGet(`rp:${uid}:preferences`) === null) return [];
  const held = loadPreferences(uid);
  const out: PrefEntry[] = [];
  for (const key of ['exportName', 'exportId'] as const) {
    if (isBlank(account[key]) && !isBlank(held[key])) out.push({ path: [key], value: held[key] });
  }
  return out;
}

/** The entries for one item's move; `account` is the settings document as just read (`{}` when it has none). */
export function settingsEntriesFor(
  uid: string, item: BrowserItem, accountId: string, account: Record<string, unknown>,
): { entries: PrefEntry[]; prefsRefused: boolean } {
  let entries: PrefEntry[] = [];
  let prefsRefused = false;
  const pref = itemPref(uid, item);
  if (hasPref(pref)) {
    if (hasRoomFor(sanitizeProjectPrefs(account.projectPrefs), accountId)) {
      for (const e of prefEntries(accountId, {}, pref)) entries = addEntry(entries, e);
    } else {
      prefsRefused = true;
    }
  }
  const order = orderEntry(account, accountId);
  if (order) entries = addEntry(entries, order);
  for (const e of attributionEntries(uid, account)) entries = addEntry(entries, e);
  return { entries, prefsRefused };
}

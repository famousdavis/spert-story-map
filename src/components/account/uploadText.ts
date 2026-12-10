// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { pluralNoun } from '../../lib/spert-account';
import { SM_WORDS } from '../../account/words';
import { UNTITLED } from '../../lib/claimWording';
import type { Candidate } from '../../account/perAccount';
import type { MoveResult } from '../../account/upload';

/**
 * Story Map's own line on the move's result screen (W-8, D19.2; approved): the colour and archive the account's
 * 1,000-entry cap refused (P7, L-21). It never blocks the move.
 */
export function prefsNotCarriedText(n: number): string {
  return `The color and archive of ${n} ${pluralNoun(n, SM_WORDS.noun, SM_WORDS.nouns)} didn't come along: your account has reached its limit of 1,000.`;
}

/** A row's name: the product's own, or Story Map's existing "Untitled" for an empty one. */
export function displayName(name: string): string {
  return name.trim() === '' ? UNTITLED : name;
}

/** §7.3: "were saved in this browser for ‹email› only" only when every row is this person's own held product. */
export function allOwnHeld(candidates: readonly Candidate[]): boolean {
  return candidates.length > 0 && candidates.every(c => c.src === 'held' || (c.src === 'unsent' && c.shared === false));
}

/** The result screen's figures. */
export interface MoveSummary {
  moved: number;
  prefsRefused: number;
  failed: { name: string; reason: string }[];
}

export function summarise(results: readonly MoveResult[], failedReason: (r: MoveResult) => string | null): MoveSummary {
  const out: MoveSummary = { moved: 0, prefsRefused: 0, failed: [] };
  for (const r of results) {
    if (r.status === 'moved') {
      out.moved++;
      if (r.prefsRefused) out.prefsRefused++;
      continue;
    }
    const reason = failedReason(r);
    if (reason) out.failed.push({ name: displayName(r.name), reason });
  }
  return out;
}

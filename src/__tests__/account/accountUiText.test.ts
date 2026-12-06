// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The account UI's small pure rules (v0.62.0): the retry's backoff (R3), Story Map's own W-8 line (D19.2), and when
 * the upload dialog may say every row is the person's own (§7.3).
 */
import { describe, it, expect } from 'vitest';
import { backoffMs, RETRY_CAP_MS } from '../../account/retry';
import { allOwnHeld, displayName, prefsNotCarriedText, summarise } from '../../components/account/uploadText';
import type { Candidate } from '../../account/perAccount';
import type { MoveResult } from '../../account/upload';

const cand = (src: Candidate['src'], shared?: boolean) => ({ src, shared } as unknown as Candidate);

describe('the backoff (BUILD-SPEC §9, R3)', () => {
  it('2, 4, 8 … s, capped at 60 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(backoffMs)).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    expect(RETRY_CAP_MS).toBe(60_000);
  });
});

describe('W-8 (D19.2), Story Map\'s approved words', () => {
  it('one product and several', () => {
    expect(prefsNotCarriedText(1)).toBe("The color and archive of 1 product didn't come along: your account has reached its limit of 1,000.");
    expect(prefsNotCarriedText(3)).toBe("The color and archive of 3 products didn't come along: your account has reached its limit of 1,000.");
  });
});

describe('allOwnHeld (§7.3)', () => {
  it('only when every row is held for this account and none is shared', () => {
    expect(allOwnHeld([cand('held'), cand('unsent', false)])).toBe(true);
    expect(allOwnHeld([cand('held'), cand('local')])).toBe(false);
    expect(allOwnHeld([cand('unsent', true)])).toBe(false);
    expect(allOwnHeld([])).toBe(false);
  });
});

describe('the result screen\'s figures', () => {
  it('counts moved and refused colours, and names each failure with its reason', () => {
    const results = [
      { status: 'moved', src: 'local', id: 'a', key: 'local:a', name: 'A', accountId: 'x', prefsRefused: true },
      { status: 'moved', src: 'local', id: 'b', key: 'local:b', name: 'B', accountId: 'y', prefsRefused: false },
      { status: 'failed', src: 'held', id: 'c', key: 'held:c', name: '', reason: "couldn't reach your account" },
    ] as MoveResult[];
    expect(summarise(results, r => (r.status === 'failed' ? r.reason : null))).toEqual({
      moved: 2, prefsRefused: 1, failed: [{ name: displayName(''), reason: "couldn't reach your account" }],
    });
    expect(displayName('')).toBe('Untitled');
  });
});

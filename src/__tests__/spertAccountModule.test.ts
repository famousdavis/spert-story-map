// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 (v0.62.0): the SPERT® Suite account module is vendored byte for byte.
 *
 * `src/lib/spert-account.ts` is a copy of `spert-suite-docs/suite/frame/spert-account.ts` (ACCOUNT-CONTRACT §13,
 * §15.1). It is never edited here: a change goes to the canonical copy, raises its `ACCOUNT_VERSION`, and is
 * re-vendored by every app, one PR each, checked with `md5 -q`. This file pins the md5, so an edit in this repo alone
 * fails here first.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ACCOUNT_VERSION } from '../lib/spert-account';

const MODULE = resolve(__dirname, '../lib/spert-account.ts');
/** The canonical copy's md5 at spert-suite-docs ca52dc4, ACCOUNT_VERSION "2". */
const MD5 = '92b4b85e8e0f9dc1933775d96ffab478';

describe('the vendored account module (contract §13)', () => {
  it('is byte-identical to the canonical copy: md5 92b4b85e…', () => {
    expect(createHash('md5').update(readFileSync(MODULE)).digest('hex')).toBe(MD5);
  });

  it('declares ACCOUNT_VERSION "2"', () => {
    expect(ACCOUNT_VERSION).toBe('2');
  });
});

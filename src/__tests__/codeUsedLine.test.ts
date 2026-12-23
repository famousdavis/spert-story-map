// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The panel's "code was used" line (v0.63.0): William's three sentences, 2026-12-22. The browser may put a narrow
// no-break space (U+202F) before "PM".
import { describe, expect, it } from 'vitest';
import { codeUsedLine } from '../components/ConnectAI/codeUsedLine';

const at = new Date(2026, 11, 22, 12, 41, 37);
const TAIL = 'If you didn\'t give it the code, press Disconnect.';
const plain = (s: string) => s.replace(/\u202f/g, ' ');

describe('codeUsedLine', () => {
  it('used today: the time, no seconds, no date', () => {
    expect(plain(codeUsedLine(at, new Date(2026, 11, 22, 23, 59)))).toBe(`An AI assistant used your code at 12:41 PM. ${TAIL}`);
  });

  it('used on an earlier day: the day and the time, no year', () => {
    expect(plain(codeUsedLine(at, new Date(2026, 11, 23, 0, 0)))).toBe(`An AI assistant used your code on Dec 22 at 12:41 PM. ${TAIL}`);
  });

  it('the same day of another month is another day', () => {
    expect(plain(codeUsedLine(at, new Date(2027, 0, 22, 12, 41)))).toBe(`An AI assistant used your code on Dec 22 at 12:41 PM. ${TAIL}`);
  });

  it('no time known: the sentence without one', () => {
    expect(codeUsedLine(null, at)).toBe(`An AI assistant has used your code. ${TAIL}`);
  });

  it('minutes keep two digits', () => {
    expect(plain(codeUsedLine(new Date(2026, 11, 22, 9, 5), at))).toContain('at 9:05 AM.');
  });
});

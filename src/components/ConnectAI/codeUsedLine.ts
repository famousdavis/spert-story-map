// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The panel's line that says an AI assistant used the session's code (the words are William's, 2026-12-22).

const NOT_YOU = 'If you didn\'t give it the code, press Disconnect.';

/**
 * `at` is when this page saw the code used, or null when that was before the page began watching. The time and the date
 * are in the browser's own language, without seconds or a year; the day is named only when it is not today.
 */
export function codeUsedLine(at: Date | null, now: Date = new Date()): string {
  if (!at) return `An AI assistant has used your code. ${NOT_YOU}`;
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(at);
  if (at.toDateString() === now.toDateString()) return `An AI assistant used your code at ${time}. ${NOT_YOU}`;
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(at);
  return `An AI assistant used your code on ${day} at ${time}. ${NOT_YOU}`;
}

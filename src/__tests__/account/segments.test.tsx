// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, BUILD-SPEC §0, D17): every ® or ™ the account module produces for Story Map renders as the frame's
 * INLINE mark, `.sf-mark.sf-mark--inline`. A bare `.sf-mark` is the brand title's 12 px / 9 px mark, which in running
 * text sits far above the line. Each legal link opens in a new tab, at the module's own address.
 *
 * Every module function that takes the app's words and returns segments is called here; a must-cover check fails if
 * the module gains a function this table neither calls nor lists as returning something else.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import * as M from '../../lib/spert-account';
import Segments from '../../components/account/Segments';
import { SM_WORDS } from '../../account/words';

const w = SM_WORDS;

/** Every call that returns segments, for Story Map's words. Several calls per function where the words differ. */
const SEGMENT_CALLS: [string, () => M.Segments][] = [
  ['markSegments', () => M.markSegments(w.title)],
  ['accountSignedOutText', () => M.accountSignedOutText(w)],
  ['signOutHint', () => M.signOutHint(w)],
  ['termsSentence', () => M.termsSentence(w)],
  ['signInErrorMessage', () => M.signInErrorMessage(M.SETUP_FAILED, 'google', w) ?? []],
  ['signInErrorMessage', () => M.signInErrorMessage('auth/popup-closed-by-user', 'microsoft', w) ?? []],
  ['firstVisitText', () => M.firstVisitText(w)],
  ['unreachableText', () => M.unreachableText(w)],
  ['invitationSignedOutText', () => M.invitationSignedOutText(w)],
  ['aboutUntilSignInText', () => M.aboutUntilSignInText(w, true)],
  ['aboutUntilSignInText', () => M.aboutUntilSignInText(w, false)],
  ['aboutWhenSignedInText', () => M.aboutWhenSignedInText(w)],
  ['helpCenterLine', () => M.helpCenterLine('December 6, 2026', w)],
];

/** Exported functions that return a plain string (or a number check), never segments. */
const NOT_SEGMENTS = new Set([
  'plainText', 'pluralNoun', 'reorderName', 'chipFirstName', 'accountFullName', 'chipAccessibleName',
  'accountSavedText', 'candidatesText', 'uploadTitle', 'uploadText', 'lastEdited', 'createdOn', 'unsentChangesTo',
  'fromSharedItem', 'moveButton', 'movedText', 'settingChangedText', 'couldNotMoveText', 'movedLine',
  'signedOutAnnouncement', 'termsSignOutNotice', 'signedOutElsewhereNotice', 'aboutHeldText',
]);

const marksIn = (segs: M.Segments) => segs.filter(s => typeof s === 'object' && 'mark' in s).length;
const linksIn = (segs: M.Segments) => segs.filter(s => typeof s === 'object' && 'link' in s) as { link: M.LegalLink; text: string }[];

afterEach(cleanup);

describe('<Segments> renders the account module for Story Map', () => {
  it('covers every exported function (must-cover: a new function is either called above or listed as plain text)', () => {
    const fns = Object.entries(M).filter(([, v]) => typeof v === 'function').map(([k]) => k);
    const called = new Set(SEGMENT_CALLS.map(([k]) => k));
    expect(fns.filter(k => !called.has(k) && !NOT_SEGMENTS.has(k))).toEqual([]);
    expect([...NOT_SEGMENTS].filter(k => !fns.includes(k))).toEqual([]);
    expect([...called].filter(k => !fns.includes(k))).toEqual([]);
  });

  it('the calls produce marks at all (control: Story Map\'s title carries ®)', () => {
    const total = SEGMENT_CALLS.reduce((n, [, f]) => n + marksIn(f()), 0);
    expect(total).toBeGreaterThanOrEqual(10);
  });

  it.each(SEGMENT_CALLS.map(([name, f], i) => [`${name} #${i}`, f] as const))('%s: every mark is .sf-mark.sf-mark--inline', (_n, f) => {
    const segs = f();
    const { container } = render(<p><Segments value={segs} /></p>);
    const spans = container.querySelectorAll('span.sf-mark');
    expect(spans.length).toBe(marksIn(segs));
    spans.forEach(s => {
      expect(s.classList.contains('sf-mark')).toBe(true);
      expect(s.classList.contains('sf-mark--inline')).toBe(true);
      expect(s.textContent === '®' || s.textContent === '™').toBe(true);
    });
    // The rendered text is the module's plain text exactly: nothing lost, nothing added.
    expect(container.textContent).toBe(M.plainText(segs));
  });

  it('the Terms sentence\'s two links open the module\'s legal addresses in a new tab', () => {
    const segs = M.termsSentence(w);
    expect(linksIn(segs).map(l => l.link)).toEqual(['tos', 'privacy']);
    const { container } = render(<p><Segments value={segs} /></p>);
    const links = Array.from(container.querySelectorAll('a'));
    expect(links.map(a => [a.getAttribute('href'), a.textContent])).toEqual([
      [M.LEGAL_URLS.tos, 'Terms of Service'],
      [M.LEGAL_URLS.privacy, 'Privacy Policy'],
    ]);
    links.forEach(a => {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    });
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * N4 (FRAME26, v0.57.0), with the account contract's chip (v0.62.0, ACCOUNT-CONTRACT §4): the frame's `.sf-chip` in
 * its three states, Restoring, Signed out and Signed in. Its two segments are the frame's state (muted) and act (link
 * colour). Every state carries `data-sf="chip"` and the adoption marker `data-sf-account="1"`; Restoring is
 * aria-disabled with no action segment and no popup; the other two open the Account dialog and never navigate. The
 * avatar keeps #0070f3 with a white initial (4.55 : 1) and is 22 px, to fit the 30 px chip. The colours' contrast is
 * pinned against the vendored tokens in `frameStage0Contrast.test.tsx`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import AccountChip from '../components/account/AccountChip';
import { AccountContext, useAccount, type AccountContextValue } from '../contexts/accountContext';
import { req } from './testHelpers';

const state = vi.hoisted(() => ({
  user: null as null | { displayName: string; email: string },
  status: 'signedOut' as 'restoring' | 'signedOut' | 'signedIn',
}));
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => ({ user: state.user, status: state.status, firebaseAvailable: true }) }));

afterEach(() => {
  cleanup();
  state.user = null;
  state.status = 'signedOut';
});

function Host({ open }: { open: () => void }) {
  const base = useAccount();
  const value: AccountContextValue = { ...base, openAccountDialog: open };
  return <AccountContext.Provider value={value}><AccountChip /></AccountContext.Provider>;
}

function chip(open = () => {}) {
  render(<Host open={open} />);
  const el = req(document.querySelector<HTMLElement>('[data-sf="chip"]'), 'the chip');
  const seg = (cls: string) => el.querySelector<HTMLElement>(`:scope > .${cls}`);
  return { el, state: req(seg('sf-chip-state'), 'state'), act: seg('sf-chip-act') };
}

const ANA = { displayName: 'Ana Lima', email: 'ana@example.com' };

describe('the account chip (ACCOUNT-CONTRACT §4; FRAME §3, §7)', () => {
  it('restoring: the box, muted "Account", no icon, no action; named "Account, checking sign-in"; aria-disabled', () => {
    state.status = 'restoring';
    const open = vi.fn();
    const c = chip(open);
    expect(c.el.className).toBe('sf-chip');
    expect(c.el.getAttribute('data-sf-account')).toBe('1');
    expect(c.el.getAttribute('aria-label')).toBe('Account, checking sign-in');
    expect(c.el.getAttribute('aria-disabled')).toBe('true');
    expect(c.el.hasAttribute('aria-haspopup')).toBe(false);
    expect(c.state.textContent).toBe('Account');
    expect(c.el.querySelector('svg')).toBeNull();
    expect(c.act).toBeNull();
    fireEvent.click(c.el);
    expect(open).not.toHaveBeenCalled();
  });

  it('signed out: "Local only" with the lock in the state segment, "Sign in" in the act segment; named "Sign in"', () => {
    const c = chip();
    expect(c.el.tagName).toBe('BUTTON');
    expect(c.el.getAttribute('type')).toBe('button');
    expect(c.el.className).toBe('sf-chip');
    expect(c.el.getAttribute('data-sf-account')).toBe('1');
    expect(c.el.getAttribute('aria-haspopup')).toBe('dialog');
    expect(c.el.getAttribute('aria-label')).toBe('Sign in');
    expect(c.state.textContent).toBe('Local only');
    expect(c.state.querySelector('svg rect')).toBeTruthy();
    expect(req(c.act, 'act').textContent).toBe('Sign in');
    expect(c.el.children).toHaveLength(2);
  });

  it('signed in: the avatar and first name, then the cloud in currentColor; named "Signed in as Ana. Open account."', () => {
    state.user = ANA;
    state.status = 'signedIn';
    const c = chip();
    expect(c.el.getAttribute('aria-label')).toBe('Signed in as Ana. Open account.');
    expect(c.el.getAttribute('aria-haspopup')).toBe('dialog');
    expect(c.state.textContent).toBe('AAna');
    const cloud = req(c.act?.querySelector('svg path') ?? null, 'the cloud');
    expect(cloud.getAttribute('fill')).toBe('currentColor');
    expect(c.act?.querySelector('rect')).toBeNull();
  });

  it('a Microsoft "Last, First" name is put in reading order for the first name', () => {
    state.user = { displayName: 'Lima, Ana', email: 'ana@example.com' };
    state.status = 'signedIn';
    expect(chip().el.getAttribute('aria-label')).toBe('Signed in as Ana. Open account.');
  });

  it('the avatar is 22 px, #0070f3 with a white initial: the only inline colour in the chip', () => {
    state.user = ANA;
    state.status = 'signedIn';
    const c = chip();
    const styled = Array.from(c.el.querySelectorAll<HTMLElement>('[style]'));
    expect(styled).toHaveLength(1);
    const avatar = req(styled[0], 'avatar');
    expect([avatar.style.width, avatar.style.height]).toEqual(['22px', '22px']);
    expect(avatar.style.backgroundColor).toBe('rgb(0, 112, 243)');
    expect(avatar.className).toContain('text-white');
    expect(avatar.textContent).toBe('A');
  });

  it('signed out and signed in open the Account dialog on click, once', () => {
    for (const [user, status] of [[null, 'signedOut'], [ANA, 'signedIn']] as const) {
      state.user = user;
      state.status = status;
      const open = vi.fn();
      fireEvent.click(chip(open).el);
      expect(open).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * S1 of the FRAME26 follow-ups (v0.59.1), under the account contract (v0.62.0, ACCOUNT-CONTRACT §4, §5): the chip's
 * accessible name says what it opens. In the real frame, the chip named "Signed in as Ana. Open account." opens the
 * dialog titled "Account" (`data-sf="account"`), and the chip named "Sign in" opens the dialog titled "Sign in". Focus
 * starts on the title at every opening, and goes back to the chip on close. The Settings dialog is the navigation row's
 * "Settings", never the chip's.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const state = vi.hoisted(() => ({
  signedIn: true,
  storage: { driver: { loadPreferences: () => Promise.resolve({}), writePreferences: () => {}, onSaveError: () => () => {} }, storageReady: true, mode: 'local' },
}));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => state.storage }));
vi.mock('../lib/AuthProvider', () => ({
  useAuth: () => ({
    user: state.signedIn ? { uid: 'u1', displayName: 'Ana Lima', email: 'ana@example.com' } : null,
    status: state.signedIn ? 'signedIn' : 'signedOut',
    firebaseAvailable: false,
    signingIn: null,
    signingOut: false,
    unsent: null,
  }),
}));

import AppShell from '../components/layout/AppShell';
import { AccountProvider } from '../contexts/AccountProvider';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); state.signedIn = true; });

function renderFrame() {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  render(
    <MemoryRouter>
      <AccountProvider>
        <Routes><Route element={<AppShell />}><Route path="/" element={<p>Products</p>} /></Route></Routes>
      </AccountProvider>
    </MemoryRouter>,
  );
}

describe('the account chip opens the dialog its name says (S1, §5)', () => {
  it.each([
    [true, 'Signed in as Ana. Open account.', 'Account'],
    [false, 'Sign in', 'Sign in'],
  ] as const)('signed in %s: the chip named "%s" opens the Account dialog titled "%s", focus on the title', async (signedIn, chipName, title) => {
    state.signedIn = signedIn;
    renderFrame();
    const chip = screen.getByRole('button', { name: chipName });
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(chip);
    const dialog = screen.getByRole('dialog', { name: title });
    expect(dialog.getAttribute('data-sf')).toBe('account');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const heading = within(dialog).getByRole('heading', { level: 2 });
    expect(heading.textContent).toBe(title);
    expect(document.activeElement).toBe(heading);

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(chip);

    // A second opening moves focus to the title again (§5: every opening).
    await userEvent.click(chip);
    await act(async () => {});
    expect(document.activeElement).toBe(within(screen.getByRole('dialog', { name: title })).getByRole('heading', { level: 2 }));
  });
});

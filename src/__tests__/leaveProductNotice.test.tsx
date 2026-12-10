// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * After Leave product (v0.60.3): Products says "You left “‹name›”." from the router state the Sharing
 * section sends, once, with a Dismiss, and not the "no longer have access" banner. The product is gone
 * from the list because the list asks for the person's memberships; nothing is deleted. The wording of a
 * refusal is checked here too, for every reason the panel can give.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const storage = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => storage.value }));
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => ({ user: null, status: 'signedOut' }) }));

import ProductList from '../pages/ProductList';
import AppShell from '../components/layout/AppShell';
import { createLocalStorageDriver } from '../lib/storageDriver';
import { flushPendingSaves } from '../lib/storage';
import { resetLocalCaution } from '../lib/localCaution';
import { resetAppAnnouncer } from '../lib/appAnnouncer';
import { installPageEnv } from './fixtures/projectsPage';
import { CollaboratorRefusal, LEAVE_IS_OWNER, LEAVE_NOT_A_MEMBER } from '../lib/collaboratorRefusal';
import { leaveRefusal } from '../lib/leaveProductText';

function renderProducts(state: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/', state }]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<ProductList />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  resetLocalCaution();
  storage.value = { driver: createLocalStorageDriver(), mode: 'local', storageReady: true };
  installPageEnv(vi);
});

afterEach(() => {
  cleanup();
  resetAppAnnouncer();
  flushPendingSaves();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Products after a Leave', () => {
  it('says "You left “Alpha”." with a Dismiss, and not the access-denied banner', async () => {
    renderProducts({ leftProduct: 'Alpha' });
    const text = await screen.findByText('You left “Alpha”.');
    expect(text.closest('div')).toHaveAttribute('role', 'status');
    expect(screen.queryByText('You no longer have access to that product.')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('You left “Alpha”.')).not.toBeInTheDocument();
  });

  it('says nothing without that state', async () => {
    renderProducts(null);
    await screen.findByRole('heading', { name: 'Products' });
    expect(screen.queryByText(/You left/)).not.toBeInTheDocument();
  });
});

describe('the refusal line, for each reason', () => {
  const code = (c: string) => Object.assign(new Error('x'), { code: c });
  it.each([
    [new CollaboratorRefusal(LEAVE_NOT_A_MEMBER), 'you are no longer a member of it'],
    [new CollaboratorRefusal(LEAVE_IS_OWNER), 'you are its owner'],
    [code('permission-denied'), 'the server refused it'],
    [code('unavailable'), 'the server could not be reached'],
    [new Error('boom'), 'something went wrong'],
    ['not even an error', 'something went wrong'],
  ])('%s', (error, reason) => {
    expect(leaveRefusal('Alpha', error)).toBe(`You couldn’t leave “Alpha”: ${reason}. Nothing was changed.`);
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * Leave from a Products tile (v0.60.4, A-01): the tile reaches the in-product Leave's write,
 * dialog and words, through the real page. The cloud is the real local driver's reads, as a
 * signed-in member sees them, with `leaveProduct` stood in: a success takes the product off the
 * list (as the memberships query does), a refusal throws what the real driver throws.
 *
 * ⚠️ jsdom does not enforce `inert` or CSS. Whether Leave sits clear of the name is the release's
 * browser check (rect intersections at the 340px column).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, cleanup, act, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const storage = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => storage.value }));
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'me' } }) }));

import { createLocalStorageDriver } from '../lib/storageDriver';
import { flushPendingSaves } from '../lib/storage';
import { resetLocalCaution } from '../lib/localCaution';
import { sanitizeProjectPrefs } from '../lib/projectPrefs';
import { CollaboratorRefusal } from '../lib/collaboratorRefusal';
import { req } from './testHelpers';
import { installPageEnv, makeProject, renderPage, seedLocal, tileNames, tiles } from './fixtures/projectsPage';
import type { Product, StorageDriver } from '../types';

const local = createLocalStorageDriver();
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

/** A member's tile: owner 'boss', the person 'me' an editor. */
const member = (id: string, name: string) => makeProject({ id, name, owner: 'boss', members: { boss: 'owner', me: 'editor' } });

let listed: Product[] = [];
let leaveImpl: (id: string) => Promise<void> = () => Promise.resolve();
const leaveCalls: string[] = [];

beforeEach(() => {
  localStorage.clear();
  resetLocalCaution();
  installPageEnv(vi);
  leaveCalls.length = 0;
  leaveImpl = id => { listed = listed.filter(p => p.id !== id); return Promise.resolve(); };
  const cloud: StorageDriver = {
    ...local,
    loadProductIndex: () => Promise.resolve(listed),
    leaveProduct: id => { leaveCalls.push(id); return leaveImpl(id); },
  };
  storage.value = { driver: cloud, mode: 'cloud', storageReady: true };
});

afterEach(() => {
  cleanup();
  flushPendingSaves();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function show(products: Product[], projectPrefs: Record<string, unknown> = {}) {
  listed = products;
  seedLocal(products);
  localStorage.setItem('rp:local:preferences', JSON.stringify({ projectPrefs }));
  renderPage();
  await screen.findByRole('list', { name: 'Products' });
  await settle();
}

const tileOf = (name: string) => req(tiles().find(t => t.querySelector('h3')?.textContent === name), `tile ${name}`);
const leaveOf = (name: string) => within(tileOf(name)).getByRole('button', { name: `Leave ${name}` });
const storedPrefs = () => {
  flushPendingSaves();
  return sanitizeProjectPrefs((JSON.parse(localStorage.getItem('rp:local:preferences') ?? '{}') as { projectPrefs?: unknown }).projectPrefs);
};

describe('Leave from the tile', () => {
  it('opens the in-product Leave\'s confirmation, in its words', async () => {
    await show([member('p0', 'Alpha'), member('p1', 'Beta')]);
    await userEvent.click(leaveOf('Beta'));
    const dialog = screen.getByRole('dialog', { name: 'Leave this product?' });
    expect(within(dialog).getByText('You will no longer see “Beta” or be able to open it. Its owner can add you back at any time, without asking you.')).toBeTruthy();
    expect(within(dialog).getAllByRole('button').map(b => b.textContent)).toEqual(['×', 'Cancel', 'Leave product']);
    expect(leaveCalls).toEqual([]);
  });

  it('Cancel: nothing is written, the tile stays, and focus goes back to its Leave', async () => {
    await show([member('p0', 'Alpha'), member('p1', 'Beta'), member('p2', 'Gamma')]);
    await userEvent.click(leaveOf('Beta'));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(leaveCalls).toEqual([]);
    expect(tileNames()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(document.activeElement).toBe(leaveOf('Beta'));
  });

  it('confirmed: the driver\'s Leave for that id; the tile goes; "You left"; its colour entry goes; focus as after a Delete', async () => {
    await show([member('p0', 'Alpha'), member('p1', 'Beta'), member('p2', 'Gamma')], { p1: { color: 'pink' }, p2: { color: 'teal' } });
    await userEvent.click(leaveOf('Beta'));
    await userEvent.click(screen.getByRole('button', { name: 'Leave product' }));
    await waitFor(() => expect(tileNames()).toEqual(['Alpha', 'Gamma']));
    await settle();
    expect(leaveCalls).toEqual(['p1']);
    const notice = screen.getAllByRole('status').find(el => el.textContent?.includes('You left'));
    expect(req(notice, 'notice').querySelector('p')?.textContent).toBe('You left “Beta”.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Products' })).toBeTruthy();
    expect(storedPrefs()).toEqual({ p2: { color: 'teal' } });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open Structure for Gamma (Shared)' }));
  });

  it('confirmed, the last tile: focus to the previous tile\'s open button', async () => {
    await show([member('p0', 'Alpha'), member('p1', 'Beta')]);
    await userEvent.click(leaveOf('Beta'));
    await userEvent.click(screen.getByRole('button', { name: 'Leave product' }));
    await waitFor(() => expect(tileNames()).toEqual(['Alpha']));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open Structure for Alpha (Shared)' }));
  });

  it.each([
    ['the server refused it', Object.assign(new Error('denied'), { code: 'permission-denied' })],
    ['you are not a member of this product', new CollaboratorRefusal('you are not a member of this product')],
  ])('refused (%s): shown in its words as an alert, nothing changed, focus back to its Leave', async (reason, error) => {
    leaveImpl = () => Promise.reject(error);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await show([member('p0', 'Alpha'), member('p1', 'Beta'), member('p2', 'Gamma')], { p1: { color: 'pink' } });
    await userEvent.click(leaveOf('Beta'));
    await userEvent.click(screen.getByRole('button', { name: 'Leave product' }));
    const alert = await screen.findByRole('alert');
    await settle();
    expect(alert.querySelector('p')?.textContent).toBe(`You couldn’t leave “Beta”: ${reason}. Nothing was changed.`);
    expect(tileNames()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(storedPrefs()).toEqual({ p1: { color: 'pink' } });
    expect(screen.queryByText(/You left/)).toBeNull();
    expect(document.activeElement).toBe(leaveOf('Beta'));
    await userEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('while a Leave is out, that tile\'s Leave is off and a second press writes nothing', async () => {
    let release: () => void = () => {};
    leaveImpl = id => new Promise<void>(r => { release = () => { listed = listed.filter(p => p.id !== id); r(); }; });
    await show([member('p0', 'Alpha'), member('p1', 'Beta')]);
    await userEvent.click(leaveOf('Beta'));
    await userEvent.click(screen.getByRole('button', { name: 'Leave product' }));
    await settle();
    expect((leaveOf('Beta') as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(leaveOf('Beta'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(leaveCalls).toEqual(['p1']);
    await act(async () => { release(); });
    await waitFor(() => expect(tileNames()).toEqual(['Alpha']));
  });
});

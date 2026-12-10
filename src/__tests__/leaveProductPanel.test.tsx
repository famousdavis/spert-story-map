// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
//
// v0.60.3 (A-01): Leave product, through the real Sharing section (Product Settings), the real panel
// and the real Firestore driver over a stand-in that keeps ONE stored document. Also the open
// product's own listener, through the real useProduct: as the Leave lands that listener reports
// permission-denied, and the person must not be sent to the "no longer have access" banner.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const ME = 'me';
const OWNER = 'owner-uid';
const DELETE = { _deleteField: true };

let stored: Record<string, unknown> | null = null;
let txGate: Promise<void> | null = null;
let txFailure: unknown = null;
const deleteDocCalls: unknown[] = [];
const listenerErrors: Array<(e: unknown) => void> = [];

function applyUpdate(data: Record<string, unknown>) {
  if (!stored) throw new Error('no document');
  for (const [key, value] of Object.entries(data)) {
    const [top, sub] = key.split('.');
    if (top === undefined) continue;
    if (sub === undefined) { stored[top] = structuredClone(value); continue; }
    const map = { ...(stored[top] as Record<string, unknown> ?? {}) };
    if (value === DELETE) delete map[sub]; else map[sub] = value;
    stored[top] = map;
  }
}

const snap = () => ({
  id: 'p1',
  exists: () => stored !== null,
  data: () => (stored ? structuredClone(stored) : undefined),
});

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ col, id }),
  collection: (_db: unknown, col: string) => ({ col }),
  query: (...a: unknown[]) => a,
  where: (...a: unknown[]) => a,
  limit: (...a: unknown[]) => a,
  getDoc: async (ref: { col: string }) =>
    (ref.col === 'spertstorymap_projects' ? snap() : { exists: () => false, data: () => undefined }),
  getDocs: async () => ({ empty: true, docs: [], forEach: () => {} }),
  setDoc: vi.fn(),
  deleteDoc: async (ref: unknown) => { deleteDocCalls.push(ref); stored = null; },
  updateDoc: async (_ref: unknown, data: Record<string, unknown>) => { applyUpdate(data); },
  deleteField: () => DELETE,
  onSnapshot: (_ref: unknown, _next: unknown, error: (e: unknown) => void) => {
    // A detached listener reports nothing, as the SDK's does not.
    let live = true;
    listenerErrors.push((e) => { if (live) error(e); });
    return () => { live = false; };
  },
  arrayUnion: (...a: unknown[]) => ({ _arrayUnion: a }),
  FieldPath: class { constructor(..._s: string[]) {} },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const writes: Record<string, unknown>[] = [];
    const result = await fn({
      get: async () => snap(),
      update: (_ref: unknown, data: Record<string, unknown>) => { writes.push(data); },
    });
    if (txGate) await txGate;
    if (txFailure) throw txFailure;
    writes.forEach(applyUpdate);
    return result;
  },
}));
vi.mock('../lib/firebase', () => ({ getDb: (() => { const d = {}; return () => d; })(), isFirebaseAvailable: true, auth: null, functionsInstance: null }));
vi.mock('../lib/callables', () => ({
  callSendInvitationEmail: vi.fn(), callRevokeInvite: vi.fn(), callResendInvite: vi.fn(),
}));
// ONE user object, as AuthProvider's state is (see sharingStaleMembers.test.tsx).
const AUTH = { user: { uid: ME } };
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => AUTH }));

let storage: { mode: 'cloud' | 'local'; driver: unknown; storageReady: boolean };
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => storage }));

const { createFirestoreDriver } = await import('../lib/firestoreDriver');
const { default: SharingSection } = await import('../components/settings/SharingSection');
const { useProduct } = await import('../hooks/useProduct');

const members = () => (stored?.members ?? null) as Record<string, string> | null;

function storedDoc(m: Record<string, string>, owner = OWNER): Record<string, unknown> {
  return {
    name: 'Alpha', description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    schemaVersion: 2, sizeMapping: [], releases: [], sprints: [], themes: [], _changeLog: [],
    owner, members: m,
  };
}

/** Where the app is, and the router state it was sent with. */
function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname} ${JSON.stringify(location.state)}`}</p>;
}

function ProductHost() {
  const { product } = useProduct('p1');
  return <><Where /><p>{product ? `open: ${product.name}` : 'loading'}</p></>;
}

function renderSettings() {
  return render(
    <MemoryRouter initialEntries={['/product/p1/settings']}>
      <Routes>
        <Route path="/product/p1/settings" element={<><Where /><SharingSection productId="p1" productName="Alpha" /></>} />
        <Route path="/" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const where = () => screen.getByTestId('where').textContent;
const leaveButton = () => screen.findByRole('button', { name: 'Leave product' });

/** Open the confirm, check its words, and press its Leave product. */
async function confirmLeave() {
  await userEvent.click(await leaveButton());
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Leave this product?');
  expect(dialog).toHaveTextContent(
    'You will no longer see “Alpha” or be able to open it. Its owner can add you back at any time, without asking you.',
  );
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  const buttons = screen.getAllByRole('button', { name: 'Leave product' });
  await userEvent.click(buttons[buttons.length - 1]!);
}

beforeEach(() => {
  stored = storedDoc({ [OWNER]: 'owner', [ME]: 'editor' });
  storage = { mode: 'cloud', driver: createFirestoreDriver(ME), storageReady: true };
  txGate = null;
  txFailure = null;
  deleteDocCalls.length = 0;
  listenerErrors.length = 0;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('who is offered Leave product', () => {
  it.each([['editor'], ['viewer']])('a member with the role %s, with the shared-with-you line', async (role) => {
    stored = storedDoc({ [OWNER]: 'owner', [ME]: role });
    renderSettings();
    expect(await leaveButton()).toBeInTheDocument();
    expect(screen.getByText('This product was shared with you.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sharing' })).toBeInTheDocument();
  });

  it('someone holding the role owner who is not the owner field (the gate is the owner field)', async () => {
    stored = storedDoc({ [OWNER]: 'owner', [ME]: 'owner' });
    renderSettings();
    expect(await leaveButton()).toBeInTheDocument();
  });

  it('not the owner field: the owner sees the members list and no Leave', async () => {
    stored = storedDoc({ [ME]: 'owner', other: 'editor' }, ME);
    renderSettings();
    expect(await screen.findByText('other')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave product' })).not.toBeInTheDocument();
  });

  it('not someone the members list does not name', async () => {
    stored = storedDoc({ [OWNER]: 'owner' });
    renderSettings();
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByRole('button', { name: 'Leave product' })).not.toBeInTheDocument();
  });

  it('never in local mode', async () => {
    storage = { mode: 'local', driver: createFirestoreDriver(ME), storageReady: true };
    renderSettings();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'Leave product' })).not.toBeInTheDocument();
    expect(screen.queryByText('This product was shared with you.')).not.toBeInTheDocument();
  });
});

describe('leaving', () => {
  it('removes only my key, deletes nothing in the cloud, and leaves for Products with the name', async () => {
    renderSettings();
    await confirmLeave();
    await waitFor(() => expect(where()).toBe('/ {"leftProduct":"Alpha"}'));
    expect(members()).toEqual({ [OWNER]: 'owner' });
    expect(deleteDocCalls).toHaveLength(0);
    expect(stored).not.toBeNull();
  });

  it('shows "Leaving…" while the write is out', async () => {
    let release: () => void = () => {};
    txGate = new Promise<void>(r => { release = r; });
    renderSettings();
    await confirmLeave();
    expect(await screen.findByRole('button', { name: 'Leaving…' })).toBeDisabled();
    release();
    await waitFor(() => expect(where()).toContain('leftProduct'));
  });

  it('a refusal is shown, the person stays, and nothing changes', async () => {
    txFailure = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    renderSettings();
    await confirmLeave();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You couldn’t leave “Alpha”: the server refused it. Nothing was changed.',
    );
    expect(where()).toBe('/product/p1/settings null');
    expect(members()).toEqual({ [OWNER]: 'owner', [ME]: 'editor' });
    expect(deleteDocCalls).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Leave product' })).toBeEnabled();
  });
});

describe('the open product, as its own listener reports the Leave', () => {
  const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

  function renderProduct() {
    return render(
      <MemoryRouter initialEntries={['/product/p1']}>
        <Routes>
          <Route path="/product/p1" element={<ProductHost />} />
          <Route path="/" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('a denial while the Leave is out does not navigate', async () => {
    let release: () => void = () => {};
    txGate = new Promise<void>(r => { release = r; });
    renderProduct();
    await screen.findByText('open: Alpha');
    const leaving = (storage.driver as { leaveProduct: (id: string) => Promise<void> }).leaveProduct('p1');
    await act(async () => { listenerErrors[0]?.(denied); });
    release();
    await act(async () => { await leaving; });
    expect(where()).toBe('/product/p1 null');
  });

  it('a denial 1-2 ms after the Leave lands (as measured) does not navigate either', async () => {
    renderProduct();
    await screen.findByText('open: Alpha');
    await act(async () => {
      await (storage.driver as { leaveProduct: (id: string) => Promise<void> }).leaveProduct('p1');
      listenerErrors[0]?.(denied);
    });
    expect(where()).toBe('/product/p1 null');
  });

  it('a refused Leave after a denial was seen goes to the access-denied banner, as before', async () => {
    let release: () => void = () => {};
    txGate = new Promise<void>(r => { release = r; });
    txFailure = denied;
    renderProduct();
    await screen.findByText('open: Alpha');
    const leaving = (storage.driver as { leaveProduct: (id: string) => Promise<void> }).leaveProduct('p1');
    await act(async () => { listenerErrors[0]?.(denied); });
    expect(where()).toBe('/product/p1 null');
    release();
    await act(async () => { await leaving.catch(() => {}); });
    await waitFor(() => expect(where()).toBe('/ {"productAccessDenied":true}'));
  });
});

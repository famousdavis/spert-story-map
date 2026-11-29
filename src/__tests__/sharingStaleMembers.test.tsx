// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
//
// v0.59.2 (deletion residuals, S1): the Sharing panel holds the members it read when it opened. Until
// v0.59.2 a role change wrote that whole cached map back over `members`, so someone removed since the
// panel opened (by the owner in another tab, or by an account deletion) came back, and someone added
// since (an accepted invitation) was dropped. The rules let an owner change `members` freely, so nothing
// on the server caught it.
//
// Now a role change, and the legacy add behind the invitation flag, is a transaction that reads the
// document fresh, checks ownership and membership there, and writes only `members.<uid>`. The panel then
// shows the map the transaction read.
//
// The real panel and the real Firestore driver over a stand-in that keeps ONE stored document: a
// transaction reads it and commits its updates only if its callback resolves, as Firestore does; a
// dotted path writes one key; a top-level field replaces the field.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const OWNER = 'owner-uid';
const M = 'member-m';
const R = 'member-r';
const N = 'member-n';

const DELETE = { _deleteField: true };
let stored: Record<string, unknown> | null = null;

/** Apply an update the way Firestore does: a dotted key writes one nested key, a plain key the field. */
function applyUpdate(data: Record<string, unknown>) {
  if (!stored) throw new Error('no document');
  for (const [key, value] of Object.entries(data)) {
    const [top, sub] = key.split('.');
    if (top === undefined) continue;
    if (sub === undefined) {
      stored[top] = structuredClone(value);
      continue;
    }
    const map = { ...(stored[top] as Record<string, unknown> ?? {}) };
    if (value === DELETE) delete map[sub]; else map[sub] = value;
    stored[top] = map;
  }
}

const snap = () => ({
  exists: () => stored !== null,
  data: () => (stored ? structuredClone(stored) : undefined),
});

const mockUpdateDoc = vi.fn(async (_ref: unknown, data: Record<string, unknown>) => { applyUpdate(data); });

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
  deleteDoc: vi.fn(),
  updateDoc: (ref: unknown, data: Record<string, unknown>) => mockUpdateDoc(ref, data),
  deleteField: () => DELETE,
  onSnapshot: () => () => {},
  arrayUnion: (...a: unknown[]) => ({ _arrayUnion: a }),
  FieldPath: class { constructor(..._s: string[]) {} },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const writes: Record<string, unknown>[] = [];
    const result = await fn({
      get: async () => snap(),
      update: (_ref: unknown, data: Record<string, unknown>) => { writes.push(data); },
    });
    // Committed only once the callback has resolved: a throw inside it writes nothing.
    writes.forEach(applyUpdate);
    return result;
  },
}));
vi.mock('../lib/firebase', () => ({ db: {}, isFirebaseAvailable: true, auth: null, functionsInstance: null }));
vi.mock('../lib/callables', () => ({
  callSendInvitationEmail: vi.fn(), callRevokeInvite: vi.fn(), callResendInvite: vi.fn(),
}));
// ONE user object, as AuthProvider's state is: a new object per render re-runs the panel's load effect
// (its deps hold `user`), so the panel would re-read on every render and never be stale.
const AUTH = { user: { uid: OWNER } };
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => AUTH }));

let storage: { mode: 'cloud'; driver: unknown };
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => storage }));

const { createFirestoreDriver } = await import('../lib/firestoreDriver');
const { default: ProjectSharingPanel } = await import('../components/settings/ProjectSharingPanel');

const members = () => (stored?.members ?? null) as Record<string, string> | null;

/** The role select in the row showing `uid` (no profile exists, so the row shows the uid). */
function roleSelect(uid: string): HTMLSelectElement {
  const row = screen.getByText(uid).parentElement?.parentElement;
  const select = row?.querySelector('select');
  if (!(select instanceof HTMLSelectElement)) throw new Error(`no role select for ${uid}`);
  return select;
}

/** Mount the panel and wait for its one read of the document. */
async function openPanel() {
  render(<ProjectSharingPanel productId="p1" />);
  await screen.findByText(M);
}

beforeEach(() => {
  stored = { owner: OWNER, members: { [OWNER]: 'owner', [M]: 'editor', [R]: 'viewer' } };
  storage = { mode: 'cloud', driver: createFirestoreDriver(OWNER) };
  mockUpdateDoc.mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a role change from a panel opened before the members changed', () => {
  it('keeps a member removed meanwhile out, and a member added meanwhile in (P1)', async () => {
    await openPanel();
    // Meanwhile: R removed (another tab, or an account deletion), N added (an accepted invitation).
    stored = { ...stored, members: { [OWNER]: 'owner', [M]: 'editor', [N]: 'editor' } };

    await userEvent.selectOptions(roleSelect(M), 'viewer');

    await waitFor(() => expect(members()?.[M]).toBe('viewer'));
    expect(members()).toEqual({ [OWNER]: 'owner', [M]: 'viewer', [N]: 'editor' });
  });

  it('then shows the members the change read, not the ones it opened with', async () => {
    await openPanel();
    stored = { ...stored, members: { [OWNER]: 'owner', [M]: 'editor', [N]: 'editor' } };

    await userEvent.selectOptions(roleSelect(M), 'viewer');

    expect(await screen.findByText(N)).toBeInTheDocument();
    expect(screen.queryByText(R)).not.toBeInTheDocument();
  });

  it('refuses a role change for someone removed meanwhile, and does not add them back (P2)', async () => {
    await openPanel();
    stored = { ...stored, members: { [OWNER]: 'owner', [M]: 'editor' } };

    await userEvent.selectOptions(roleSelect(R), 'editor');

    expect(await screen.findByText('This person is no longer a member of this product.')).toBeInTheDocument();
    expect(members()).toEqual({ [OWNER]: 'owner', [M]: 'editor' });
    // The list now shows what the refusal read.
    expect(screen.queryByText(R)).not.toBeInTheDocument();
  });

  it('refuses when the user is no longer the owner, and writes nothing', async () => {
    await openPanel();
    // Ownership moved to M meanwhile.
    stored = { owner: M, members: { [M]: 'owner', [OWNER]: 'editor', [R]: 'viewer' } };

    await userEvent.selectOptions(roleSelect(R), 'editor');

    expect(await screen.findByText('Only the owner can change roles.')).toBeInTheDocument();
    expect(members()).toEqual({ [M]: 'owner', [OWNER]: 'editor', [R]: 'viewer' });
  });

  it('writes only inside the transaction that read the members, never by a separate update', async () => {
    await openPanel();
    await userEvent.selectOptions(roleSelect(M), 'viewer');
    await waitFor(() => expect(members()?.[M]).toBe('viewer'));
    // Neither the whole map nor a check made by one read and written by another update.
    expect(mockUpdateDoc).not.toHaveBeenCalled();
  });
});

describe('the driver\'s collaborator writes', () => {
  const driver = () => createFirestoreDriver(OWNER);

  it('a role change returns the map it read, with the change', async () => {
    stored = { ...stored, members: { [OWNER]: 'owner', [M]: 'editor', [N]: 'viewer' } };
    await expect(driver().changeCollaboratorRole('p1', M, 'viewer'))
      .resolves.toEqual({ [OWNER]: 'owner', [M]: 'viewer', [N]: 'viewer' });
  });

  it('a role change on a product that is gone', async () => {
    stored = null;
    await expect(driver().changeCollaboratorRole('p1', M, 'viewer')).rejects.toThrow(/^Product not found\.$/);
  });

  it('a role change never touches the owner\'s own entry', async () => {
    await expect(driver().changeCollaboratorRole('p1', OWNER, 'viewer'))
      .resolves.toEqual({ [OWNER]: 'owner', [M]: 'editor', [R]: 'viewer' });
    expect(members()?.[OWNER]).toBe('owner');
  });

  it('the legacy add keeps a member added meanwhile (P6)', async () => {
    // The panel opened with OWNER, M, R; N joined since.
    stored = { ...stored, members: { [OWNER]: 'owner', [M]: 'editor', [R]: 'viewer', [N]: 'viewer' } };
    await expect(driver().addCollaborator('p1', 'x-uid', 'editor')).resolves.toEqual({
      [OWNER]: 'owner', [M]: 'editor', [R]: 'viewer', [N]: 'viewer', 'x-uid': 'editor',
    });
    expect(members()).toEqual({ [OWNER]: 'owner', [M]: 'editor', [R]: 'viewer', [N]: 'viewer', 'x-uid': 'editor' });
  });

  it('the legacy add refuses someone already a member, by the fresh read, and keeps their role', async () => {
    stored = { ...stored, members: { [OWNER]: 'owner', [N]: 'viewer' } };
    await expect(driver().addCollaborator('p1', N, 'editor')).rejects.toThrow(/^This user is already a member\.$/);
    expect(members()).toEqual({ [OWNER]: 'owner', [N]: 'viewer' });
  });

  it('the legacy add refuses when the user is no longer the owner', async () => {
    stored = { owner: M, members: { [M]: 'owner', [OWNER]: 'editor' } };
    await expect(driver().addCollaborator('p1', 'x-uid', 'editor')).rejects.toThrow();
    expect(members()).toEqual({ [M]: 'owner', [OWNER]: 'editor' });
  });
});

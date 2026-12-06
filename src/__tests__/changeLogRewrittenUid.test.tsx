// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
//
// v0.59.2 (deletion residuals, S2): an account deletion rewrites the person's id in each change-log
// entry to `[deleted-user]` and keeps every other field, `seq` included. An open tab hears that as a
// colleague's write and takes the rewritten log as what the server holds. Its undo and redo stacks,
// and a save still waiting out its 200 ms, keep the entry as it was. Until v0.59.2 the save's
// signature for "already on the server" included `uid`, so the old entry looked new and `arrayUnion`
// wrote the deleted id back. The signature now leaves `uid` out.
//
// The real driver and `useProduct` over a stubbed SDK whose listener the test drives.
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useProduct } from '../hooks/useProduct';
import { createFirestoreDriver } from '../lib/firestoreDriver';
import { appendChangeLogEntry } from '../lib/storage';
import type { ChangeLogEntry, Product, ProductUpdater, StorageDriver } from '../types';
import { req } from './testHelpers';

const UID = 'me';
const GONE = 'gone-uid';
const SCRUBBED = '[deleted-user]';
const mockUpdateDoc = vi.fn();
let stored: Record<string, unknown> = {};
let listener: ((snap: unknown) => void) | null = null;

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ col, id }),
  collection: (_db: unknown, col: string) => ({ col }),
  query: (...a: unknown[]) => a,
  where: (...a: unknown[]) => a,
  getDoc: async (ref: { id: string }) => docSnap(ref.id, stored),
  getDocs: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: (...a: unknown[]) => mockUpdateDoc(...a),
  deleteDoc: vi.fn(),
  deleteField: () => ({ _deleteField: true }),
  onSnapshot: (_ref: unknown, next: (snap: unknown) => void) => { listener = next; return () => { listener = null; }; },
  arrayUnion: (...a: unknown[]) => ({ _arrayUnion: a }),
  runTransaction: vi.fn(),
  FieldPath: class { constructor(..._s: string[]) {} },
}));
vi.mock('../lib/firebase', () => ({ getDb: (() => { const d = {}; return () => d; })(), isFirebaseAvailable: false, auth: null, functionsInstance: null }));

let storage: { driver: StorageDriver; mode: 'cloud'; storageReady: boolean };
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => storage }));

function docSnap(id: string, data: Record<string, unknown>) {
  return { id, data: () => structuredClone(data), exists: () => true, metadata: { hasPendingWrites: false } };
}

/** A `cloud-migration` entry naming the person, with a `seq` (v0.33.0+) or without one (older). */
const migration = (uid: string, seq?: string): ChangeLogEntry =>
  ({ t: 1_700_000_000, op: 'cloud-migration', uid, source: 'local-1', ...(seq ? { seq } : {}) });

function cloudDoc(log: ChangeLogEntry[]): Record<string, unknown> {
  return {
    name: 'Cloud', description: '', schemaVersion: 2, owner: UID, members: { [UID]: 'owner' },
    createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', _originRef: 'o',
    sizeMapping: [{ label: 'M', points: 5 }], releases: [], sprints: [], themes: [], _changeLog: log,
  };
}

/** The account deletion's rewrite, as the admin tool makes it: only `uid` changes. */
const scrub = (log: ChangeLogEntry[]) => log.map(e => (e.uid === GONE ? { ...e, uid: SCRUBBED } : e));

/** Every entry the driver sent through `arrayUnion`, in order. */
const sent = () => mockUpdateDoc.mock.calls.flatMap(
  c => ((c[1] as { _changeLog?: { _arrayUnion: ChangeLogEntry[] } })._changeLog?._arrayUnion ?? []),
);

/** The server's rewrite arriving at the open tab. */
function deliverRewrite() {
  stored = { ...stored, _changeLog: scrub(stored._changeLog as ChangeLogEntry[]) };
  act(() => { req(listener, 'listener')(docSnap('p1', stored)); });
}

const flush = async (driver: StorageDriver) => {
  await act(async () => { driver.flushPendingSaves(); await new Promise(r => setTimeout(r, 0)); });
};

beforeEach(() => {
  mockUpdateDoc.mockReset();
  mockUpdateDoc.mockImplementation(async (_ref: unknown, data: { _changeLog?: { _arrayUnion: ChangeLogEntry[] } }) => {
    const added = data._changeLog?._arrayUnion ?? [];
    stored = { ...stored, _changeLog: [...(stored._changeLog as ChangeLogEntry[]), ...added] };
  });
  listener = null;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('undo, redo and a waiting save after an account deletion rewrote the log', () => {
  const bridge: {
    product: Product | null; update: ((u: ProductUpdater) => void) | null; undo: (() => void) | null; redo: (() => void) | null;
  } = { product: null, update: null, undo: null, redo: null };

  function Host() {
    const { product, updateProduct, undo, redo } = useProduct('p1');
    useEffect(() => { Object.assign(bridge, { product, update: updateProduct, undo, redo }); });
    return null;
  }

  async function mount(log: ChangeLogEntry[]) {
    stored = cloudDoc(log);
    const driver = createFirestoreDriver(UID);
    storage = { driver, mode: 'cloud', storageReady: true };
    render(<MemoryRouter><Host /></MemoryRouter>);
    await waitFor(() => expect(bridge.product?._changeLog).toHaveLength(log.length));
    await waitFor(() => expect(listener).not.toBeNull());
    return driver;
  }

  const addTheme = (id: string) => act(() => {
    req(bridge.update, 'update')(p => ({ ...p, _changeLog: appendChangeLogEntry(p, { op: 'add', entity: 'theme', id }) }));
  });

  it('an undo to a state from before the rewrite does not send the deleted id (P3)', async () => {
    const driver = await mount([migration(GONE, 'seq-mig')]);
    addTheme('t1');
    await flush(driver);
    expect(sent().map(e => e.id)).toEqual(['t1']);

    deliverRewrite();
    act(() => { req(bridge.undo, 'undo')(); });
    await flush(driver);

    expect(sent().some(e => e.uid === GONE)).toBe(false);
    expect(JSON.stringify(stored)).not.toContain(GONE);
  });

  it('a redo to a state from before the rewrite does not send it either', async () => {
    const driver = await mount([migration(GONE, 'seq-mig')]);
    addTheme('t1');
    await flush(driver);
    act(() => { req(bridge.undo, 'undo')(); });
    await flush(driver);

    deliverRewrite();
    act(() => { req(bridge.redo, 'redo')(); });
    await flush(driver);

    expect(sent().some(e => e.uid === GONE)).toBe(false);
    expect(JSON.stringify(stored)).not.toContain(GONE);
  });

  it('a save still waiting when the rewrite arrives does not send it', async () => {
    const driver = await mount([migration(GONE, 'seq-mig')]);
    addTheme('t1');
    deliverRewrite();
    await flush(driver);

    expect(sent().map(e => e.id)).toEqual(['t1']);
    expect(JSON.stringify(stored)).not.toContain(GONE);
  });

  it('an entry from before v0.33.0, with no seq, is not sent either', async () => {
    const driver = await mount([migration(GONE)]);
    addTheme('t1');
    await flush(driver);
    deliverRewrite();
    act(() => { req(bridge.undo, 'undo')(); });
    await flush(driver);

    expect(sent().some(e => e.uid === GONE)).toBe(false);
  });

  it('control: a change made after the rewrite is still sent (P4)', async () => {
    const driver = await mount([migration(GONE, 'seq-mig')]);
    deliverRewrite();
    addTheme('t2');
    await flush(driver);

    expect(sent().map(e => e.id)).toEqual(['t2']);
  });
});

describe('the save\'s "already on the server" signature', () => {
  it('still tells apart two entries that differ only in seq (P5)', async () => {
    // A bulk delete: same second, same op and entity, no id. Only `seq` tells them apart.
    const first: ChangeLogEntry = { t: 1_700_000_100, op: 'delete', entity: 'rib', seq: 'a' };
    stored = cloudDoc([first]);
    const driver = createFirestoreDriver(UID);
    const loaded = req(await driver.loadProduct('p1'), 'loaded');
    const second: ChangeLogEntry = { ...first, seq: 'b' };
    await driver.saveProductImmediate({ ...loaded, _changeLog: [first, second] });

    expect(sent()).toEqual([second]);
  });
});

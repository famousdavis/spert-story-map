// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.60.3 (A-01): a member can leave a product someone shared with them. The real Firestore driver
// over a stand-in SDK that keeps ONE stored document. A transaction commits its updates only once its
// callback has resolved, and the test decides when (and whether) it resolves, so a save can be made
// while the Leave is out.
//
// The write: `members.<uid>` as deleteField() and nothing else (the Leave rule refuses any other
// field). While the Leave is out, the product's pending save is HELD: not written by its timer, not
// flushed, and its changelog arrayUnion not sent. Success discards it; a refusal releases it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';

const ME = 'me';
const OWNER = 'owner-uid';
const DELETE = { _deleteField: true };
const PID = 'p1';

let stored: Record<string, unknown> | null = null;
let txGate: Promise<void> | null = null;
let txFailure: unknown = null;
const committed: Record<string, unknown>[] = [];
const listenerErrors: Array<(e: unknown) => void> = [];

const setDocCalls: Array<{ data: Record<string, unknown> }> = [];
const updateDocCalls: Array<Record<string, unknown>> = [];
const deleteDocCalls: unknown[] = [];
let setDocGate: Promise<void> | null = null;

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ col, id }),
  collection: (_db: unknown, col: string) => ({ col }),
  query: (...a: unknown[]) => a,
  where: (...a: unknown[]) => a,
  limit: (...a: unknown[]) => a,
  getDoc: async () => ({
    id: PID,
    exists: () => stored !== null,
    data: () => (stored ? structuredClone(stored) : undefined),
  }),
  getDocs: async () => ({ empty: true, docs: [], forEach: () => {} }),
  setDoc: async (_ref: unknown, data: Record<string, unknown>) => {
    setDocCalls.push({ data });
    if (setDocGate) await setDocGate;
  },
  updateDoc: async (_ref: unknown, data: Record<string, unknown>) => { updateDocCalls.push(data); },
  deleteDoc: async (ref: unknown) => { deleteDocCalls.push(ref); },
  deleteField: () => DELETE,
  arrayUnion: (...a: unknown[]) => ({ _arrayUnion: a }),
  onSnapshot: (_ref: unknown, _next: unknown, error: (e: unknown) => void) => {
    // A detached listener reports nothing, as the SDK's does not.
    let live = true;
    listenerErrors.push((e) => { if (live) error(e); });
    return () => { live = false; };
  },
  FieldPath: class { constructor(..._s: string[]) {} },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const writes: Record<string, unknown>[] = [];
    const result = await fn({
      get: async () => ({
        exists: () => stored !== null,
        data: () => (stored ? structuredClone(stored) : undefined),
      }),
      update: (_ref: unknown, data: Record<string, unknown>) => { writes.push(data); },
    });
    if (txGate) await txGate;
    if (txFailure) throw txFailure;
    committed.push(...writes);
    return result;
  },
}));
vi.mock('../lib/firebase', () => ({ getDb: (() => { const d = {}; return () => d; })(), isFirebaseAvailable: true, auth: null, functionsInstance: null }));
vi.mock('../lib/callables', () => ({
  callSendInvitationEmail: vi.fn(), callRevokeInvite: vi.fn(), callResendInvite: vi.fn(),
}));

const { createFirestoreDriver } = await import('../lib/firestoreDriver');
const { createLocalStorageDriver } = await import('../lib/storageDriver');
const { CollaboratorRefusal, LEAVE_IS_OWNER, LEAVE_NOT_A_MEMBER } = await import('../lib/collaboratorRefusal');
const { isGuardedLoad, dismissGuardedLoad } = await import('../lib/cloudLoadNotices');

const E1 = { t: 1, op: 'create', entity: 'product', seq: 's1' };
const E2 = { t: 2, op: 'add', entity: 'theme', seq: 's2' };

/** A stored product document whose `releaseCardOrder` the shape guard sets aside on a read. */
function storedDoc(members: Record<string, string>, owner = OWNER): Record<string, unknown> {
  return {
    name: 'Alpha', description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    schemaVersion: 2, sizeMapping: [], releases: [], sprints: [], themes: [],
    releaseCardOrder: 5, _changeLog: [E1], owner, members,
  };
}

function product(changeLog = [E1, E2]): Product {
  return {
    id: PID, name: 'Alpha (edited)', description: '', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z', schemaVersion: 2, sizeMapping: [], releases: [], sprints: [],
    themes: [], _changeLog: changeLog,
  } as unknown as Product;
}

/** A Leave whose transaction is held open until `release()`. */
function holdTransaction() {
  let release: () => void = () => {};
  txGate = new Promise<void>(r => { release = r; });
  return () => release();
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const arrayUnions = () => updateDocCalls.filter(c => '_changeLog' in c);

beforeEach(() => {
  vi.useFakeTimers();
  stored = storedDoc({ [OWNER]: 'owner', [ME]: 'editor' });
  txGate = null;
  txFailure = null;
  setDocGate = null;
  committed.length = 0;
  listenerErrors.length = 0;
  setDocCalls.length = 0;
  updateDocCalls.length = 0;
  deleteDocCalls.length = 0;
  dismissGuardedLoad(PID);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the Leave write', () => {
  it('writes members.<uid> as deleteField() and nothing else, in one transaction', async () => {
    const driver = createFirestoreDriver(ME);
    await driver.leaveProduct(PID);
    expect(committed).toEqual([{ [`members.${ME}`]: DELETE }]);
    expect(setDocCalls).toHaveLength(0);
    expect(updateDocCalls).toHaveLength(0);
    expect(deleteDocCalls).toHaveLength(0);
  });

  it('is allowed for someone holding the role owner who is not the owner field', async () => {
    stored = storedDoc({ [OWNER]: 'owner', [ME]: 'owner' });
    await createFirestoreDriver(ME).leaveProduct(PID);
    expect(committed).toEqual([{ [`members.${ME}`]: DELETE }]);
  });

  it('refuses the owner field, writing nothing', async () => {
    stored = storedDoc({ [ME]: 'owner' }, ME);
    const result = createFirestoreDriver(ME).leaveProduct(PID);
    await expect(result).rejects.toBeInstanceOf(CollaboratorRefusal);
    await expect(result).rejects.toThrow(LEAVE_IS_OWNER);
    expect(committed).toHaveLength(0);
  });

  it('refuses someone who is not a key of members, writing nothing', async () => {
    stored = storedDoc({ [OWNER]: 'owner' });
    await expect(createFirestoreDriver(ME).leaveProduct(PID)).rejects.toThrow(LEAVE_NOT_A_MEMBER);
    expect(committed).toHaveLength(0);
  });

  it('never raises the save-error banner for a refusal (the panel shows it)', async () => {
    txFailure = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    const driver = createFirestoreDriver(ME);
    const banner = vi.fn();
    driver.onSaveError(banner);
    await expect(driver.leaveProduct(PID)).rejects.toBe(txFailure);
    expect(banner).not.toHaveBeenCalled();
  });

  it('is refused by the local driver: local mode has no members (R3)', async () => {
    await expect(createLocalStorageDriver().leaveProduct(PID)).rejects.toThrow('Local mode has no members to leave.');
  });
});

describe('pending writes while the Leave is out', () => {
  it('holds a debounced save: its timer does not write it', async () => {
    const driver = createFirestoreDriver(ME);
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    await driver.saveProduct(product());
    await vi.advanceTimersByTimeAsync(1000);
    expect(setDocCalls).toHaveLength(0);
    release();
    await leaving;
  });

  it('success discards the held save and drops the baseline, repairs and load notice', async () => {
    const driver = createFirestoreDriver(ME);
    await driver.loadProduct(PID); // baseline [E1]; repairs releaseCardOrder; raises the notice
    expect(isGuardedLoad(PID)).toBe(true);
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    await driver.saveProduct(product());
    release();
    await leaving;
    await vi.advanceTimersByTimeAsync(1000);
    expect(setDocCalls).toHaveLength(0);
    expect(isGuardedLoad(PID)).toBe(false);

    // Observed through the next save of that id: no repair named, every entry re-sent.
    await driver.saveProductImmediate(product());
    expect(setDocCalls[0]?.data).not.toHaveProperty('releaseCardOrder');
    expect(arrayUnions()).toEqual([{ _changeLog: { _arrayUnion: [E1, E2] } }]);
  });

  it('a refusal releases the held save and writes it', async () => {
    const driver = createFirestoreDriver(ME);
    txFailure = Object.assign(new Error('offline'), { code: 'unavailable' });
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    await driver.saveProduct(product());
    await vi.advanceTimersByTimeAsync(1000); // held: see the first test of this block
    release();
    await expect(leaving).rejects.toBe(txFailure);
    await vi.advanceTimersByTimeAsync(200);
    expect(setDocCalls).toHaveLength(1);
    expect(setDocCalls[0]?.data.name).toBe('Alpha (edited)');
  });

  it('flushPendingSaves writes nothing for the product while its Leave is out', async () => {
    const driver = createFirestoreDriver(ME);
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    await driver.saveProduct(product());
    driver.flushPendingSaves();
    await flush();
    expect(setDocCalls).toHaveLength(0);
    release();
    await leaving;
  });

  it('skips the changelog arrayUnion of a save whose setDoc lands while leaving, and a refusal re-sends it', async () => {
    const driver = createFirestoreDriver(ME);
    await driver.loadProduct(PID); // baseline [E1]
    let landSetDoc: () => void = () => {};
    setDocGate = new Promise<void>(r => { landSetDoc = r; });
    const saving = driver.saveProductImmediate(product()); // setDoc on its way, E2 to send after it
    await flush();
    expect(setDocCalls).toHaveLength(1);

    txFailure = Object.assign(new Error('denied'), { code: 'permission-denied' });
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    landSetDoc();
    await saving;
    expect(arrayUnions()).toHaveLength(0);

    release();
    await expect(leaving).rejects.toBe(txFailure);
    setDocGate = null;
    // The baseline did not move, so the next save sends E2 again.
    await driver.saveProductImmediate(product());
    expect(arrayUnions()).toEqual([{ _changeLog: { _arrayUnion: [E2] } }]);
  });
});

describe('the open product\'s listener while the Leave is out', () => {
  const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

  it('holds a permission-denied, and drops it when the Leave lands', async () => {
    const driver = createFirestoreDriver(ME);
    const onError = vi.fn();
    driver.onProductChange(PID, () => {}, onError);
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    listenerErrors[0]?.(denied);
    expect(onError).not.toHaveBeenCalled();
    release();
    await leaving;
    expect(onError).not.toHaveBeenCalled();
  });

  it('a denial arriving just after the Leave lands is not reported: the listener is detached', async () => {
    const driver = createFirestoreDriver(ME);
    const onError = vi.fn();
    driver.onProductChange(PID, () => {}, onError);
    await driver.leaveProduct(PID);
    listenerErrors[0]?.(denied);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports it when the Leave is refused (access really was lost)', async () => {
    const driver = createFirestoreDriver(ME);
    const onError = vi.fn();
    driver.onProductChange(PID, () => {}, onError);
    txFailure = denied;
    const release = holdTransaction();
    const leaving = driver.leaveProduct(PID);
    listenerErrors[0]?.(denied);
    expect(onError).not.toHaveBeenCalled();
    release();
    await expect(leaving).rejects.toBe(denied);
    expect(onError).toHaveBeenCalledWith(denied);
  });

  it('reports an error at once when no Leave is out', () => {
    const driver = createFirestoreDriver(ME);
    const onError = vi.fn();
    driver.onProductChange(PID, () => {}, onError);
    listenerErrors[0]?.(denied);
    expect(onError).toHaveBeenCalledWith(denied);
  });
});

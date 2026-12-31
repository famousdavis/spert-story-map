// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, BUILD-SPEC §6; T4 of Step 1 §6 and Step 1b §3; R1; L-15): the move into the account, against the
 * rules-faithful stand-in and the T12 fixtures. A write happening ONCE is asserted on the write log (`writesTo`): the
 * rules allow an owner's second full set on a path it created, so the stored document cannot show it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ fs: null as unknown as import('../fakes/rulesFirestore').RulesFirestore }));
vi.mock('../../lib/firebase', () => ({
  getDb: () => h.fs.db, auth: null, functionsInstance: null, isFirebaseAvailable: true,
}));
vi.mock('firebase/firestore', async () => {
  const { createRulesFirestore } = await import('../fakes/rulesFirestore');
  h.fs ??= createRulesFirestore();
  return h.fs.module;
});

import { accountContent, closeResult, moveItems, retryPendingMoves, type MoveResult } from '../../account/upload';
import { readItem } from '../../account/browserItems';
import { accountLockName } from '../../account/lock';
import { getRecord, holdUnsent, listUnsent, putRecord, readMovedLine } from '../../account/records';
import { STORYMAP_PROJECT_FIELDS } from '../../account/projectFields';
import { STORYMAP_PROJECT_FIELDS as RULES_TRANSCRIPTION } from '../fakes/storyMapRules';
import { lockFallbackKey, uploadKey } from '../../account/keys';
import { endSession, sessionGeneration } from '../../account/sessionEnd';
import { loadProduct } from '../../lib/storage';
import { runLegacyMigration } from '../../lib/migrateLegacyKeys';
import { REASON_FAILED, REASON_UNREACHABLE } from '../../lib/spert-account';
import { seed } from '../fixtures/acct26/load';
import type { Product } from '../../types';

const U = 'uid-U';
const V = 'uid-V';
const A1 = 'f1000000-0000-4000-8000-000000000001';
const A3 = 'f1000000-0000-4000-8000-000000000003';
const PROJ = (id: string) => `spertstorymap_projects/${id}`;
const SETTINGS = `spertstorymap_settings/${U}`;

let n = 0;
const opts = { mintId: () => `acc-${++n}`, now: () => Date.parse('2026-12-01T12:00:00.000Z') };
const moved = (r: MoveResult | undefined) => (r?.status === 'moved' ? r : null);
/** An edit as the app makes one: the product saved again with a later updatedAt. */
function edit(ns: string, id: string, patch: Partial<Product> = {}): void {
  const key = `rp:${ns}:product_${id}`;
  const p = JSON.parse(localStorage.getItem(key) ?? '{}') as Product;
  localStorage.setItem(key, JSON.stringify({ ...p, description: `${p.description} (edited)`, updatedAt: '2026-12-02T00:00:00.000Z', ...patch }));
}
/** A Web Locks stand-in: exclusive per name, as the browser's. */
function stubWebLocks() {
  const chains = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    ...navigator,
    locks: {
      request: (name: string, cb: () => unknown) => {
        const run = (chains.get(name) ?? Promise.resolve()).then(() => cb());
        chains.set(name, run.catch(() => {}));
        return run;
      },
    },
  });
}

beforeEach(() => {
  n = 0;
  localStorage.clear();
  h.fs.reset();
  h.fs.setAuth(U);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the allowlist copy', () => {
  it("equals the rules' spertStoryMapProjectFields() as the account tests transcribe it", () => {
    expect([...STORYMAP_PROJECT_FIELDS].sort()).toEqual([...RULES_TRANSCRIPTION].sort());
  });
});

describe('a move', () => {
  it('nothing ticked: no write of any kind', async () => {
    seed('F1');
    expect(await moveItems(U, [], opts)).toEqual([]);
    expect(h.fs.writeLog).toEqual([]);
  });

  it('creates ONE account product under a new id, with the content, owner and an upload entry; the item stays until Close', async () => {
    seed('F1');
    const before = loadProduct(A1, 'local', false) as Product;
    const [r] = await moveItems(U, [{ src: 'local', id: A1 }], opts);
    expect(moved(r)?.accountId).toBe('acc-1');
    expect(h.fs.writesTo(PROJ('acc-1')).map(w => [w.kind, w.outcome])).toEqual([['create', 'ok']]);
    const stored = h.fs.docs.get(PROJ('acc-1')) as Record<string, unknown>;
    expect(stored).toMatchObject({ name: before.name, themes: before.themes, owner: U, members: { [U]: 'owner' }, updatedAt: '2026-12-01T12:00:00.000Z' });
    const log = stored._changeLog as Record<string, unknown>[];
    expect(log[log.length - 1]).toMatchObject({ op: 'cloud-migration', uid: U, source: A1 });
    expect(Object.keys(stored).every(k => STORYMAP_PROJECT_FIELDS.includes(k))).toBe(true);
    expect(getRecord(U, 'local', A1)).toMatchObject({ accountId: 'acc-1', state: 'moved', name: 'Browser Alpha' });
    expect(readItem(U, 'local', A1)).not.toBeNull();
  });

  it('carries the colour and order into the account settings by one masked write; nothing account-wide from rp:local', async () => {
    seed('F1');
    h.fs.seed(SETTINGS, { projectOrder: ['x1'], exportName: '' });
    await moveItems(U, [{ src: 'local', id: A1 }, { src: 'local', id: A3 }], opts);
    const s = h.fs.docs.get(SETTINGS) as Record<string, unknown>;
    expect(s.projectOrder).toEqual(['x1', 'acc-1', 'acc-2']);
    expect(s.projectPrefs).toEqual({ 'acc-1': { color: 'teal' }, 'acc-2': { archived: true } });
    expect(s.exportName).toBe(''); // F1's rp:local name is never copied (D19.3)
    expect(h.fs.writesTo(SETTINGS)).toHaveLength(2); // one per item
  });

  it('Close removes each moved item that still matches (rp:local key and index entry), drops its record, writes the moved line', async () => {
    seed('F1');
    const results = await moveItems(U, [{ src: 'local', id: A1 }, { src: 'local', id: A3 }], opts);
    expect(await closeResult(U, results)).toEqual({ removed: 2, kept: 0, stayed: 0 });
    expect(localStorage.getItem(`rp:local:product_${A1}`)).toBeNull();
    expect(JSON.parse(localStorage.getItem('rp:local:products_index') ?? 'null')).toEqual([]);
    expect(getRecord(U, 'local', A1)).toBeNull();
    expect(readMovedLine()?.n).toBe(2);
  });

  it('Keep a copy: the item stays, its record becomes kept (fingerprint now); it is skipped until edited, then moves anew', async () => {
    seed('F1');
    const results = await moveItems(U, [{ src: 'local', id: A1 }], opts);
    expect(await closeResult(U, results, new Set([`local:${A1}`]))).toEqual({ removed: 0, kept: 1, stayed: 0 });
    expect(readItem(U, 'local', A1)).not.toBeNull();
    expect(getRecord(U, 'local', A1)).toMatchObject({ state: 'kept', fp: readItem(U, 'local', A1)?.fp });
    expect(readMovedLine()).toBeNull();
    expect((await moveItems(U, [{ src: 'local', id: A1 }], opts))[0]).toMatchObject({ status: 'skipped', why: 'kept-unchanged' });
    edit('local', A1);
    expect(moved((await moveItems(U, [{ src: 'local', id: A1 }], opts))[0])?.accountId).toBe('acc-2');
  });
});

describe('R1: the item leaves only if it still matches', () => {
  it('edited in another tab during the move: Close keeps it, drops the record, and it is a candidate again', async () => {
    seed('F1');
    const results = await moveItems(U, [{ src: 'local', id: A1 }], opts);
    edit('local', A1);
    expect(await closeResult(U, results)).toEqual({ removed: 0, kept: 0, stayed: 1 });
    expect(readItem(U, 'local', A1)?.product.description).toContain('(edited)');
    expect(getRecord(U, 'local', A1)).toBeNull();
    expect(readMovedLine()).toBeNull();
  });

  it('create landed, then edited signed out: the retry finds it (no second create), and Close keeps the edited item', async () => {
    seed('F1');
    const item = readItem(U, 'local', A1);
    putRecord(U, 'local', A1, { accountId: 'acc-x', at: 1, fp: item?.fp ?? '', state: 'pending', name: 'Browser Alpha' });
    await moveItems(U, [{ src: 'local', id: A1 }], opts); // the earlier attempt's create lands: resumes acc-x
    putRecord(U, 'local', A1, { accountId: 'acc-x', at: 1, fp: item?.fp ?? '', state: 'pending', name: 'Browser Alpha' }); // the page died before `moved`
    edit('local', A1);
    const setsBefore = h.fs.writesTo(PROJ('acc-x')).length;
    const results = await retryPendingMoves(U, opts);
    expect(moved(results[0])?.accountId).toBe('acc-x');
    expect(h.fs.writesTo(PROJ('acc-x'))).toHaveLength(setsBefore); // L-15: nothing after a successful get
    expect(await closeResult(U, results)).toEqual({ removed: 0, kept: 0, stayed: 1 });
    expect(readItem(U, 'local', A1)).not.toBeNull();
  });
});

describe('P1: a pending record is retried, never re-minted', () => {
  it('before the create landed: the retry creates at the recorded id, once', async () => {
    seed('F1');
    putRecord(U, 'local', A1, { accountId: 'acc-p', at: 1, fp: readItem(U, 'local', A1)?.fp ?? '', state: 'pending', name: 'Browser Alpha' });
    const [r] = await retryPendingMoves(U, opts);
    expect(moved(r)?.accountId).toBe('acc-p');
    expect(h.fs.writesTo(PROJ('acc-p')).map(w => w.kind)).toEqual(['create']);
    expect(n).toBe(0); // nothing minted
  });

  it('after the create landed: no second set on that path (L-15)', async () => {
    seed('F1');
    h.fs.seed(PROJ('acc-p'), { name: 'Browser Alpha', owner: U, members: { [U]: 'owner' } });
    putRecord(U, 'local', A1, { accountId: 'acc-p', at: 1, fp: readItem(U, 'local', A1)?.fp ?? '', state: 'pending', name: 'Browser Alpha' });
    expect(moved((await retryPendingMoves(U, opts))[0])?.accountId).toBe('acc-p');
    expect(h.fs.writesTo(PROJ('acc-p'))).toEqual([]);
    expect(getRecord(U, 'local', A1)?.state).toBe('moved');
  });

  it('absent and edited since: the record is dropped, nothing written, the item stays a candidate', async () => {
    seed('F1');
    putRecord(U, 'local', A1, { accountId: 'acc-p', at: 1, fp: 'an older fingerprint', state: 'pending', name: 'Browser Alpha' });
    expect((await retryPendingMoves(U, opts))[0]).toMatchObject({ status: 'skipped', why: 'changed-since-attempt' });
    expect(h.fs.writesTo(PROJ('acc-p'))).toEqual([]);
    expect(getRecord(U, 'local', A1)).toBeNull();
    expect(readItem(U, 'local', A1)).not.toBeNull();
  });

  it('a pending record whose item is gone is dropped', async () => {
    putRecord(U, 'local', 'gone', { accountId: 'acc-p', at: 1, fp: 'f', state: 'pending', name: 'Gone' });
    await retryPendingMoves(U, opts);
    expect(getRecord(U, 'local', 'gone')).toBeNull();
  });

  it('unreachable: the record stays pending with its id, the reason says so, and a later retry completes it', async () => {
    seed('F1');
    h.fs.setOffline(true);
    expect((await moveItems(U, [{ src: 'local', id: A1 }], opts))[0]).toMatchObject({ status: 'failed', reason: REASON_UNREACHABLE });
    expect(getRecord(U, 'local', A1)).toMatchObject({ state: 'pending', accountId: 'acc-1' });
    h.fs.setOffline(false);
    expect(moved((await retryPendingMoves(U, opts))[0])?.accountId).toBe('acc-1');
    expect(h.fs.writesTo(PROJ('acc-1')).filter(w => w.outcome === 'ok')).toHaveLength(1);
  });
});

describe('K3: two moves of the same item at once', () => {
  it('through Web Locks: one account product; the second answers moved with the same id', async () => {
    stubWebLocks();
    seed('F1');
    const [a, b] = await Promise.all([moveItems(U, [{ src: 'local', id: A1 }], opts), moveItems(U, [{ src: 'local', id: A1 }], opts)]);
    expect(moved(a[0])?.accountId).toBe('acc-1');
    expect(moved(b[0])?.accountId).toBe('acc-1');
    expect(h.fs.writeLog.filter(w => w.path.startsWith('spertstorymap_projects/'))).toHaveLength(1);
  });

  it('on the fallback lock (no Web Locks in jsdom): the same', async () => {
    seed('F1');
    const [a, b] = await Promise.all([moveItems(U, [{ src: 'local', id: A1 }], opts), moveItems(U, [{ src: 'local', id: A1 }], opts)]);
    expect([moved(a[0])?.accountId, moved(b[0])?.accountId]).toEqual(['acc-1', 'acc-1']);
    expect(h.fs.writeLog.filter(w => w.path.startsWith('spertstorymap_projects/'))).toHaveLength(1);
  });
});

describe('a move belongs to the account session it is given', () => {
  const both = [{ src: 'local', id: A1 }, { src: 'local', id: A3 }] as const;
  const pending = { accountId: 'acc-earlier', at: 1, fp: 'x', state: 'pending', name: 'Earlier' } as const;

  it('that session has ended: no lock is asked for, nothing is sent, no record is written or dropped, and each item is answered', async () => {
    const asked: string[] = [];
    vi.stubGlobal('navigator', { ...navigator, locks: { request: async (name: string, cb: () => unknown) => { asked.push(name); return cb(); } } });
    seed('F1');
    putRecord(U, 'local', A3, pending);
    const session = sessionGeneration();
    endSession();
    const results = await moveItems(U, both, { ...opts, session });
    expect(results.map(r => [r.id, r.status, r.status === 'failed' && r.reason])).toEqual([
      [A1, 'failed', REASON_UNREACHABLE], [A3, 'failed', REASON_UNREACHABLE],
    ]);
    expect(results.map(r => r.name)).toEqual([readItem(U, 'local', A1)?.name, readItem(U, 'local', A3)?.name]);
    expect(asked).toEqual([]);
    expect(h.fs.writeLog).toEqual([]);
    expect(getRecord(U, 'local', A1)).toBeNull();
    expect(getRecord(U, 'local', A3)).toEqual(pending);
  });

  it('it ends during the first of two products: both are answered, and no lock is asked for the second', async () => {
    const asked: string[] = [];
    vi.stubGlobal('navigator', { ...navigator, locks: { request: async (name: string, cb: () => unknown) => { asked.push(name); return cb(); } } });
    seed('F1');
    h.fs.hang(true); // the first one's read has no answer
    const answer = moveItems(U, both, { ...opts, session: sessionGeneration() });
    expect(getRecord(U, 'local', A1)?.state).toBe('pending'); // it is under way
    endSession();
    expect((await answer).map(r => [r.id, r.status === 'failed' && r.reason])).toEqual([[A1, REASON_UNREACHABLE], [A3, REASON_UNREACHABLE]]);
    expect(asked).toEqual([accountLockName(U)]);
    expect(getRecord(U, 'local', A3)).toBeNull();
    h.fs.hang(false);
  });

  it('it ends while the move waits for the lock: nothing is started', async () => {
    seed('F1');
    localStorage.setItem(lockFallbackKey(U), JSON.stringify({ ts: Date.now() })); // another tab holds it
    const answer = moveItems(U, [{ src: 'local', id: A1 }], { ...opts, session: sessionGeneration() });
    endSession();
    localStorage.removeItem(lockFallbackKey(U));
    expect((await answer)[0]).toMatchObject({ status: 'failed', reason: REASON_UNREACHABLE });
    expect(h.fs.writeLog).toEqual([]);
    expect(getRecord(U, 'local', A1)).toBeNull();
  });

  it('control: the current session given, the product is moved under the lock', async () => {
    const asked: string[] = [];
    vi.stubGlobal('navigator', { ...navigator, locks: { request: async (name: string, cb: () => unknown) => { asked.push(name); return cb(); } } });
    seed('F1');
    expect(moved((await moveItems(U, [{ src: 'local', id: A1 }], { ...opts, session: sessionGeneration() }))[0])?.accountId).toBe('acc-1');
    expect(asked).toEqual([accountLockName(U)]);
  });
});

describe('failures', () => {
  it('a full store: the record cannot be written, so nothing goes to the account (REASON_FAILED, L-14)', async () => {
    seed('F1');
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith('spert_acct:upload:')) throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, k, v);
    });
    expect((await moveItems(U, [{ src: 'local', id: A1 }], opts))[0]).toMatchObject({ status: 'failed', reason: REASON_FAILED });
    expect(h.fs.writeLog).toEqual([]);
  });

  it('the 1,000-entry cap refuses the colour but not the move (L-21)', async () => {
    seed('F1');
    const full = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`p${i}`, { color: 'blue' }]));
    h.fs.seed(SETTINGS, { projectPrefs: full });
    const r = moved((await moveItems(U, [{ src: 'local', id: A1 }], opts))[0]);
    expect(r?.prefsRefused).toBe(true);
    expect(h.fs.docs.has(PROJ('acc-1'))).toBe(true);
    expect((h.fs.docs.get(SETTINGS)?.projectPrefs as Record<string, unknown>)['acc-1']).toBeUndefined();
    expect(getRecord(U, 'local', A1)?.state).toBe('moved');
  });

  it('a create the rules refuse: REASON_FAILED, and the record is dropped (nothing landed, nothing blocks the item)', async () => {
    seed('F1');
    h.fs.failNext('permission-denied', 'write');
    expect((await moveItems(U, [{ src: 'local', id: A1 }], opts))[0]).toMatchObject({ status: 'failed', reason: REASON_FAILED });
    expect(getRecord(U, 'local', A1)).toBeNull();
  });
});

describe('content (K5, P4, L-04)', () => {
  it('F9: a legacy product with an unknown top-level field moves without it; the name is logged', async () => {
    seed('F9');
    await runLegacyMigration();
    const id = 'f9000000-0000-4000-8000-000000000004';
    expect(moved((await moveItems(U, [{ src: 'local', id }], opts))[0])).not.toBeNull();
    expect(h.fs.docs.get(PROJ('acc-1'))).not.toHaveProperty('legacyExtra');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('fields not moved'), 'legacyExtra');
  });

  it('strips every transient field, keeps the change log, and leaves nothing outside the allowlist', () => {
    const product = {
      id: 'p', name: 'N', _changeLog: [{ t: 1, op: 'create', entity: 'product' }], _owner: V, _members: { [V]: 'owner' },
      _storageRef: 'w', _exportedBy: 'n', _exportedById: 'i', owner: V, members: { [V]: 'owner' },
    } as unknown as Product;
    const { data, outside } = accountContent(U, { id: 'p', product }, 0);
    expect(outside).toEqual([]);
    expect(data).toMatchObject({ owner: U, members: { [U]: 'owner' } });
    expect(Object.keys(data).sort()).toEqual(['_changeLog', 'members', 'name', 'owner', 'updatedAt']);
    expect((data._changeLog as unknown[]).length).toBe(2);
  });
});

describe('held and unsent items', () => {
  it('F5: a held product moves with its held colour; Close removes the held key and its held index entry', async () => {
    seed('F5');
    const id = 'f5000000-0000-4000-8000-000000000001';
    const results = await moveItems(U, [{ src: 'held', id }], opts);
    expect((h.fs.docs.get(SETTINGS)?.projectPrefs as Record<string, unknown>)['acc-1']).toEqual({ color: 'purple' });
    await closeResult(U, results);
    expect(localStorage.getItem(`rp:${U}:product_${id}`)).toBeNull();
    expect((JSON.parse(localStorage.getItem(`rp:${U}:products_index`) ?? '[]') as { id: string }[]).map(e => e.id)).toEqual(['f5000000-0000-4000-8000-000000000003']);
  });

  it('F6: a held product with no index entry moves; Close creates no index', async () => {
    seed('F6');
    const id = 'f6000000-0000-4000-8000-000000000004';
    await closeResult(U, await moveItems(U, [{ src: 'held', id }], opts));
    expect(localStorage.getItem(`rp:${U}:product_${id}`)).toBeNull();
    expect(localStorage.getItem(`rp:${U}:products_index`)).toBeNull();
  });

  it('an unsent change from a shared product moves under a new id; Close removes the unsent record', async () => {
    seed('F13');
    const shared = loadProduct('fd000000-0000-4000-8000-000000000001', 'local', false) as Product;
    const heldId = holdUnsent(U, { ...shared, _owner: V, name: 'Shared, changed' } as Product) ?? '';
    const results = await moveItems(U, [{ src: 'unsent', id: heldId }], opts);
    expect(h.fs.docs.get(PROJ('acc-1'))).toMatchObject({ name: 'Shared, changed', owner: U, members: { [U]: 'owner' } });
    await closeResult(U, results);
    expect(listUnsent(U)).toEqual([]);
  });
});

describe('L-24 and D19.3: which settings come along', () => {
  it('an rp:local item takes the held entry first (F2), unless a held product shares its id', async () => {
    seed('F2');
    const id = 'f2000000-0000-4000-8000-000000000001';
    await moveItems(U, [{ src: 'local', id }], opts);
    expect((h.fs.docs.get(SETTINGS)?.projectPrefs as Record<string, unknown>)['acc-1']).toEqual({ archived: true });
    localStorage.setItem(`rp:${U}:product_${id}`, localStorage.getItem(`rp:local:product_${id}`) ?? '');
    edit('local', id); // a new move
    await moveItems(U, [{ src: 'local', id }], opts);
    expect((h.fs.docs.get(SETTINGS)?.projectPrefs as Record<string, unknown>)['acc-2']).toEqual({ color: 'teal' });
  });

  it('fills an EMPTY export name or identifier from this person’s held settings, never replacing one', async () => {
    seed('F2');
    h.fs.seed(SETTINGS, { exportName: 'Already set', exportId: '  ' });
    await moveItems(U, [{ src: 'local', id: 'f2000000-0000-4000-8000-000000000003' }], opts);
    expect(h.fs.docs.get(SETTINGS)).toMatchObject({ exportName: 'Already set', exportId: 'T-0002' });
  });

  it('never from rp:local:preferences, and never another uid’s held settings', async () => {
    seed('F8'); // U's and V's held settings; no rp:local
    localStorage.setItem('rp:local:preferences', JSON.stringify({ exportName: 'Browser', exportId: 'B-1' }));
    localStorage.removeItem(`rp:${U}:preferences`);
    await moveItems(U, [{ src: 'held', id: 'f8000000-0000-4000-8000-000000000004' }], opts);
    const s = h.fs.docs.get(SETTINGS) as Record<string, unknown>;
    expect(s.exportName).toBeUndefined();
    expect(s.exportId).toBeUndefined();
  });
});

describe('records are per uid', () => {
  it("one account's move writes only its own record", async () => {
    seed('F1');
    await moveItems(U, [{ src: 'local', id: A1 }], opts);
    expect(localStorage.getItem(uploadKey(V, 'local', A1))).toBeNull();
  });
});

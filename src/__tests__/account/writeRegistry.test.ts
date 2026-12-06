// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 (v0.62.0, K8, C11): the write registry, alone and wired into the real Firestore driver over the
 * rules-faithful stand-in. Every write the driver issues is reported, with its kind and, for a product write, the
 * product it sends; a failure is recorded while the driver's own error report (`onSaveError`) still fires.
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

import {
  flush, holdable, outstanding, reset, setDebounceFlusher, trackWrite, unholdable, type WriteEntry,
} from '../../account/writeRegistry';
import { createFirestoreDriver } from '../../lib/firestoreDriver';
import { REMOVE } from '../../lib/prefEntries';
import type { Product } from '../../types';

const A = 'uA';
const B = 'uB';

const deferred = <T = void>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const tick = () => new Promise(r => setTimeout(r, 0));
/** A product as a document stores it: no `id` field (the id is the path). */
const stored = (id: string) => { const { id: _id, ...rest } = product(id); return rest; };
const product = (id: string, name = 'Mine'): Product => ({
  id, name, description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 2, sizeMapping: [], releases: [], sprints: [], themes: [], _originRef: 'o', _changeLog: [],
});
const kinds = (list: WriteEntry[]) => list.map(e => [e.kind, e.productId ?? null]);

beforeEach(() => {
  reset();
  h.fs.reset();
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('the registry alone', () => {
  it('returns the same promise, forgets a write once it resolves', async () => {
    const d = deferred<number>();
    const p = trackWrite({ kind: 'settings' }, d.promise);
    expect(p).toBe(d.promise);
    expect(outstanding()).toHaveLength(1);
    d.resolve(1);
    await tick();
    expect(outstanding()).toEqual([]);
  });

  it('keeps a failed write, and the rejection still reaches the caller', async () => {
    const d = deferred();
    const p = trackWrite({ kind: 'delete', productId: 'p1' }, d.promise);
    d.reject(Object.assign(new Error('no'), { code: 'permission-denied' }));
    await expect(p).rejects.toThrow('no');
    expect(outstanding().map(e => [e.kind, e.state])).toEqual([['delete', 'failed']]);
  });

  it("a product's later successful write supersedes its earlier failed one; another product's does not", async () => {
    const f1 = deferred();
    trackWrite({ kind: 'product', productId: 'p1', payload: product('p1') }, f1.promise).catch(() => {});
    f1.reject(new Error('x'));
    const other = deferred();
    trackWrite({ kind: 'product', productId: 'p2', payload: product('p2') }, other.promise).catch(() => {});
    other.reject(new Error('y'));
    await tick();
    expect(outstanding()).toHaveLength(2);
    await trackWrite({ kind: 'product', productId: 'p1', payload: product('p1') }, Promise.resolve());
    await tick();
    expect(kinds(outstanding())).toEqual([['product', 'p2']]);
  });

  it('a failed settings write is never superseded (nothing resends it)', async () => {
    trackWrite({ kind: 'settings' }, Promise.reject(new Error('x'))).catch(() => {});
    await tick();
    await trackWrite({ kind: 'settings' }, Promise.resolve());
    await tick();
    expect(outstanding().map(e => [e.kind, e.state])).toEqual([['settings', 'failed']]);
  });

  it('flush runs the debounce flusher FIRST, so the write it starts is waited for and counted', async () => {
    const order: string[] = [];
    setDebounceFlusher(() => {
      order.push('flusher');
      trackWrite({ kind: 'product', productId: 'p1', payload: product('p1') }, Promise.resolve().then(() => { order.push('write settled'); }));
    });
    const r = await flush(1_000);
    expect(order).toEqual(['flusher', 'write settled']);
    expect(r).toEqual({ settled: 1, failed: [], unsettled: [] });
  });

  it('flush stops at the bound: a write that never settles is reported unsettled, a failed one failed', async () => {
    trackWrite({ kind: 'product', productId: 'p1', payload: product('p1') }, new Promise(() => {}));
    trackWrite({ kind: 'settings' }, Promise.reject(new Error('x'))).catch(() => {});
    trackWrite({ kind: 'other' }, Promise.resolve());
    const started = Date.now();
    const r = await flush(30);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(kinds(r.unsettled)).toEqual([['product', 'p1']]);
    expect(kinds(r.failed)).toEqual([['settings', null]]);
    expect(r.settled).toBe(1);
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^\[spert-account\] flush settled in \d+ ms \(3 writes, 1 failed\)$/));
  });

  it('holdable: product writes with a payload, the latest per product; unholdable: the rest', () => {
    const e = (kind: WriteEntry['kind'], productId?: string, name?: string): WriteEntry =>
      ({ kind, productId, payload: name ? product(productId ?? 'x', name) : undefined, promise: Promise.resolve(), state: 'pending' });
    const list = [e('product', 'p1', 'old'), e('settings'), e('product', 'p1', 'new'), e('delete', 'p2'), e('member', 'p3'), e('product', 'p4')];
    expect(holdable(list).map(x => [x.productId, x.payload?.name])).toEqual([['p1', 'new']]);
    expect(kinds(unholdable(list))).toEqual([['settings', null], ['delete', 'p2'], ['member', 'p3'], ['product', 'p4']]);
  });

  it('reset forgets every write; one of the old session settling later changes nothing (C11)', async () => {
    const late = deferred();
    trackWrite({ kind: 'product', productId: 'p1', payload: product('p1') }, late.promise).catch(() => {});
    setDebounceFlusher(() => { throw new Error('must not run'); });
    reset();
    late.reject(new Error('after the boundary'));
    await tick();
    expect(outstanding()).toEqual([]);
    expect(await flush(10)).toEqual({ settled: 0, failed: [], unsettled: [] });
  });
});

describe('the Firestore driver reports every write', () => {
  const P = (id: string) => `spertstorymap_projects/${id}`;

  it('a debounced save: flush hands it to the SDK and waits for it (the driver registered its flusher)', async () => {
    h.fs.setAuth(A);
    const d = createFirestoreDriver(A);
    await d.createProduct(product('p1'), { throwOnError: true });
    await d.saveProduct({ ...product('p1'), name: 'Edited' });
    expect(h.fs.writesTo(P('p1'))).toHaveLength(1); // still waiting out its 200 ms
    const r = await flush(1_000);
    expect(h.fs.writesTo(P('p1')).map(w => w.outcome)).toEqual(['ok', 'ok']);
    expect(h.fs.docs.get(P('p1'))?.name).toBe('Edited');
    expect(r).toEqual({ settled: 1, failed: [], unsettled: [] });
  });

  it('a save that never settles is unsettled, holdable, with the product it sends', async () => {
    h.fs.setAuth(A);
    const d = createFirestoreDriver(A);
    await d.createProduct(product('p1'), { throwOnError: true });
    h.fs.hang();
    await d.saveProduct({ ...product('p1'), name: 'Unsent' });
    const r = await flush(30);
    expect(holdable(r.unsettled).map(e => [e.productId, e.payload?.name])).toEqual([['p1', 'Unsent']]);
  });

  it('a refused save is recorded as failed AND still reported to onSaveError, as before', async () => {
    h.fs.seed(P('p1'), { ...stored('p1'), owner: B, members: { [B]: 'owner', [A]: 'viewer' } });
    h.fs.setAuth(A);
    const d = createFirestoreDriver(A);
    const reported: unknown[] = [];
    d.onSaveError(e => reported.push(e));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await d.saveProductImmediate({ ...product('p1'), name: 'Viewer edit' });
    expect(reported.map(e => (e as { code?: string }).code)).toEqual(['permission-denied']);
    expect(outstanding().map(e => [e.kind, e.productId, e.state])).toEqual([['product', 'p1', 'failed']]);
  });

  it('every other write is reported with its kind: create, changelog, settings, replace, roles, delete, Leave', async () => {
    h.fs.setAuth(A);
    const d = createFirestoreDriver(A);
    h.fs.hang(); // hold every write so each stays in the registry
    void d.createProduct(product('p1'));
    void d.saveProductImmediate({ ...product('p1'), _changeLog: [{ t: 1, op: 'add', entity: 'rib', seq: 's1' }] });
    await d.writePreferences([{ path: ['exportName'], value: 'N' }, { path: ['projectPrefs', 'p1', 'color'], value: REMOVE }]);
    d.flushPendingSaves();
    void d.replaceProduct(product('p1')).catch(() => {});
    void d.changeCollaboratorRole('p1', B, 'viewer').catch(() => {});
    void d.removeCollaborator('p1', B).catch(() => {});
    void d.deleteProduct('p1');
    void createFirestoreDriver(B).leaveProduct('p1').catch(() => {});
    await tick();
    expect(kinds(outstanding())).toEqual([
      ['product', 'p1'], ['product', 'p1'], ['settings', null], ['product', 'p1'],
      ['member', 'p1'], ['member', 'p1'], ['delete', 'p1'], ['member', 'p1'],
    ]);
    // The save's setDoc hangs, so its changelog write never starts: the second entry is that setDoc, with its product.
    expect(outstanding()[1]?.payload?._changeLog).toHaveLength(1);
  });
});

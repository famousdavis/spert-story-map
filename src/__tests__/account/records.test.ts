// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/** ACCT26 (v0.62.0, §1, K5, L-05, L-14): the account's records in this browser. */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  addDismissed, addMovedLine, clearMovedLine, getDismissed, getRecord, getUnsent, holdUnsent, listRecords, listUnsent,
  newHeldId, pendingForAnyUid, putRecord, readMovedLine, recordsForItem, removeDismissed, removeRecord, removeUnsent,
  type UploadRecord,
} from '../../account/records';
import { MOVED_LINE_KEY, dismissedKey, unsentKey, uploadKey } from '../../account/keys';
import type { Product } from '../../types';

const U = 'uU';
const V = 'uV';
const rec = (state: UploadRecord['state'], accountId = 'acc-1'): UploadRecord => ({ accountId, at: 5, fp: 'fp1', state, name: 'Billing' });
const product = (over: Partial<Product> & Record<string, unknown> = {}): Product => ({
  id: 'p1', name: 'Billing', description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
  schemaVersion: 2, sizeMapping: [], releases: [], sprints: [], themes: [], _originRef: 'o', _changeLog: [],
  ...over,
} as Product);

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('upload records: spert_acct:upload:{uid}:{src}:{id}, no payload', () => {
  it('put, get, list (this uid only), remove', () => {
    expect(putRecord(U, 'local', 'p1', rec('pending'))).toBe(true);
    expect(putRecord(U, 'held', 'p:2', rec('kept'))).toBe(true); // an id holding a colon
    expect(putRecord(V, 'local', 'p1', rec('moved'))).toBe(true);
    expect(JSON.parse(localStorage.getItem(uploadKey(U, 'local', 'p1')) ?? 'null')).toEqual(rec('pending'));
    expect(getRecord(U, 'local', 'p1')).toEqual(rec('pending'));
    expect(listRecords(U).map(r => [r.uid, r.src, r.id, r.rec.state]).sort()).toEqual([[U, 'held', 'p:2', 'kept'], [U, 'local', 'p1', 'pending']]);
    removeRecord(U, 'local', 'p1');
    expect(getRecord(U, 'local', 'p1')).toBeNull();
    expect(getRecord(V, 'local', 'p1')?.state).toBe('moved');
  });

  it("a uid that is a prefix of another's never lists the other's records", () => {
    putRecord('uU2', 'local', 'p1', rec('kept'));
    expect(listRecords(U)).toEqual([]);
  });

  it('an unreadable record reads as absent', () => {
    for (const raw of ['{', '"x"', JSON.stringify({ ...rec('pending'), state: 'done' }), JSON.stringify({ ...rec('kept'), accountId: '' })]) {
      localStorage.setItem(uploadKey(U, 'local', 'p1'), raw);
      expect(getRecord(U, 'local', 'p1')).toBeNull();
      expect(listRecords(U)).toEqual([]);
    }
  });

  it('a full store: putRecord answers false (the move then fails with REASON_FAILED, L-14)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(putRecord(U, 'local', 'p1', rec('pending'))).toBe(false);
  });

  it('pendingForAnyUid: a pending record of ANY uid for the item (L-05); kept or moved do not count', () => {
    putRecord(V, 'local', 'p1', rec('kept'));
    putRecord(V, 'held', 'p2', rec('pending'));
    expect(pendingForAnyUid('local', 'p1')).toBe(false);
    putRecord(V, 'local', 'p1', rec('pending'));
    expect(pendingForAnyUid('local', 'p1')).toBe(true);
    expect(pendingForAnyUid('held', 'p1')).toBe(false);
    expect(pendingForAnyUid('local', 'p')).toBe(false);
    expect(recordsForItem('local', 'p1').map(r => r.uid)).toEqual([V]);
  });
});

describe('unsent records: K5-stripped, shared computed before the strip', () => {
  it('holds a product without its transient fields; an own product is not shared', () => {
    const heldId = holdUnsent(U, product({ _owner: U, _members: { [U]: 'owner' }, _storageRef: 'w', _exportedBy: 'n', _exportedById: 'i' }), 77);
    expect(heldId).toMatch(/^h-[0-9a-f-]{36}$/);
    const raw = JSON.parse(localStorage.getItem(unsentKey(U, heldId ?? '')) ?? 'null');
    expect(Object.keys(raw.product)).not.toEqual(expect.arrayContaining(['id']));
    for (const k of ['id', '_owner', '_members', '_storageRef', '_exportedBy', '_exportedById', 'owner', 'members']) {
      expect(k in raw.product).toBe(false);
    }
    expect(raw).toMatchObject({ sourceId: 'p1', name: 'Billing', shared: false, heldAt: 77 });
    expect(getUnsent(U, heldId ?? '')?.product.name).toBe('Billing');
  });

  it("someone else's product, or one with no _owner, is shared", () => {
    holdUnsent(U, product({ _owner: V }));
    holdUnsent(U, product());
    expect(listUnsent(U).map(u => u.rec.shared)).toEqual([true, true]);
  });

  it('lists only this uid; removes; an unreadable record is not listed', () => {
    const a = holdUnsent(U, product({ _owner: U })) ?? '';
    holdUnsent(V, product({ _owner: V }));
    localStorage.setItem(unsentKey(U, 'h-bad'), '{');
    expect(listUnsent(U).map(u => u.heldId)).toEqual([a]);
    removeUnsent(U, a);
    expect(listUnsent(U)).toEqual([]);
    expect(listUnsent(V)).toHaveLength(1);
  });

  it('held ids are distinct', () => {
    expect(newHeldId()).not.toBe(newHeldId());
  });
});

describe('dismissals and the moved line', () => {
  it('adds, reads and removes candidate keys per uid', () => {
    addDismissed(U, ['local:p1', 'held:p2']);
    addDismissed(U, ['local:p1']);
    expect([...getDismissed(U)].sort()).toEqual(['held:p2', 'local:p1']);
    expect(getDismissed(V).size).toBe(0);
    removeDismissed(U, ['local:p1']);
    expect([...getDismissed(U)]).toEqual(['held:p2']);
    removeDismissed(U, ['held:p2']);
    expect(localStorage.getItem(dismissedKey(U))).toBeNull();
    localStorage.setItem(dismissedKey(U), '{"x":1}');
    expect(getDismissed(U).size).toBe(0);
  });

  it('the moved line adds up until dismissed, dated by the latest move', () => {
    expect(readMovedLine()).toBeNull();
    addMovedLine(2, 100);
    addMovedLine(1, 200);
    expect(readMovedLine()).toEqual({ n: 3, at: 200 });
    addMovedLine(0, 300); // nothing removed: no line
    expect(readMovedLine()).toEqual({ n: 3, at: 200 });
    clearMovedLine();
    expect(localStorage.getItem(MOVED_LINE_KEY)).toBeNull();
    localStorage.setItem(MOVED_LINE_KEY, JSON.stringify({ n: 0, at: 1 }));
    expect(readMovedLine()).toBeNull();
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 (v0.62.0, K5, P4): the create's strip, extracted so the account move uses the SAME function, and import's
 * top-level field rule. `createPayloadHygiene.test.ts` holds the strip's use inside `createProduct`.
 */
import { describe, it, expect } from 'vitest';
import { stripTransient, applyImportFieldRule, TRANSIENT_FIELDS } from '../../lib/productStrip';
import { validateProduct, KNOWN_PRODUCT_FIELDS } from '../../lib/validateProduct';
import type { Product } from '../../types';

function product(): Product & Record<string, unknown> {
  return {
    id: 'p1', name: 'Billing', description: 'd', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z', schemaVersion: 2,
    sizeMapping: [{ label: 'M', points: 5 }], releases: [], sprints: [], themes: [],
    _originRef: 'origin-1', _changeLog: [{ t: 1, op: 'create', entity: 'product', id: 'p1' }],
    _owner: 'uA', _members: { uA: 'owner' }, owner: 'uA', members: { uA: 'owner' },
    _storageRef: 's', _exportedBy: 'n', _exportedById: 'i',
  };
}

describe('stripTransient', () => {
  it('removes exactly id, _owner, _members, _storageRef, _exportedBy, _exportedById, owner and members', () => {
    expect([...TRANSIENT_FIELDS].sort()).toEqual(
      ['_exportedBy', '_exportedById', '_members', '_owner', '_storageRef', 'id', 'members', 'owner'].sort());
    const out = stripTransient(product());
    for (const k of TRANSIENT_FIELDS) expect(k in out).toBe(false);
    expect(Object.keys(out).sort()).toEqual(
      ['_changeLog', '_originRef', 'createdAt', 'description', 'name', 'releases', 'schemaVersion', 'sizeMapping',
        'sprints', 'themes', 'updatedAt'].sort());
  });

  it('keeps _changeLog (a create writes it for real)', () => {
    expect(stripTransient(product())._changeLog).toEqual([{ t: 1, op: 'create', entity: 'product', id: 'p1' }]);
  });

  it('returns a NEW object and leaves the input unchanged', () => {
    const p = product();
    const before = JSON.stringify(p);
    const out = stripTransient(p);
    expect(out).not.toBe(p);
    expect(JSON.stringify(p)).toBe(before);
    expect('id' in p).toBe(true);
  });

  it('an object with none of the fields comes back equal', () => {
    expect(stripTransient({ name: 'x' })).toEqual({ name: 'x' });
  });
});

describe('applyImportFieldRule', () => {
  it("reuses validateProduct's own list: the fields kept are exactly the fields an import keeps", () => {
    const extra = { ...product(), sneaky: 1, owner: 'uX', constructor: 'c' };
    const { kept, dropped } = applyImportFieldRule(extra);
    expect(Object.keys(kept).every(k => KNOWN_PRODUCT_FIELDS.has(k))).toBe(true);
    expect(dropped.sort()).toEqual(['_members', '_owner', 'constructor', 'members', 'owner', 'sneaky'].sort());
    // Cross-check against the validator itself: the top-level keys it keeps are the keys the rule keeps.
    const validated = validateProduct(structuredClone(extra));
    expect(Object.keys(validated).sort()).toEqual(Object.keys(kept).sort());
  });

  it('after the strip, only unknown fields are dropped', () => {
    const { kept, dropped } = applyImportFieldRule({ ...stripTransient(product()), futureField: true });
    expect(dropped).toEqual(['futureField']);
    expect(kept).toEqual(stripTransient(product()));
  });

  it('returns a NEW object and leaves the input unchanged', () => {
    const p = { ...product(), zz: 1 };
    const { kept } = applyImportFieldRule(p);
    expect(kept).not.toBe(p);
    expect(p.zz).toBe(1);
  });

  it('never keeps a prototype member', () => {
    const { kept, dropped } = applyImportFieldRule(JSON.parse('{"__proto__": {"x": 1}, "name": "n"}') as object);
    expect(kept).toEqual({ name: 'n' });
    expect(dropped).toEqual(['__proto__']);
  });
});

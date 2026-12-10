// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 (v0.62.0, K1, R1, L-12): the fingerprint decides whether a moved item may be removed from this browser, so
 * it must change on every edit (updatedAt included) and on nothing else: not key order, and not the transient or
 * unknown fields the move never sends.
 */
import { describe, it, expect } from 'vitest';
import { productFingerprint, canonicalJson, cyrb53 } from '../../account/fingerprint';
import type { Product } from '../../types';

function product(): Product {
  return {
    id: 'p1', name: 'Billing', description: 'd', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z', schemaVersion: 2,
    sizeMapping: [{ label: 'M', points: 5 }, { label: 'L', points: 8 }],
    releases: [{ id: 'r1', name: 'R1', order: 1, description: '', targetDate: null }],
    sprints: [{ id: 's1', name: 'S1', order: 1, endDate: '2026-01-16' }],
    themes: [{
      id: 't1', name: 'T', order: 1, description: '',
      backboneItems: [{
        id: 'b1', name: 'B', order: 1, description: '',
        ribItems: [{
          id: 'x1', name: 'Rib', description: '', order: 1, size: 'M', category: 'core', notes: '',
          releaseAllocations: [{ releaseId: 'r1', percentage: 100 }], progressHistory: [],
        }],
      }],
    }],
    releaseCardOrder: { r1: ['x1'] },
    _originRef: 'o', _changeLog: [{ t: 1, op: 'create', entity: 'product', id: 'p1' }],
  } as Product;
}

/** The same data with every object's keys in reverse order, at every depth. */
function reversed(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reversed);
  if (v === null || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).reverse()) out[k] = reversed((v as Record<string, unknown>)[k]);
  return out;
}

const fp = productFingerprint;

describe('productFingerprint', () => {
  it('is deterministic, and a short string', () => {
    expect(fp(product())).toBe(fp(product()));
    expect(fp(product())).toMatch(/^[0-9a-z]+$/);
  });

  it('key order does not change it, at the top or nested', () => {
    const r = reversed(product()) as Product;
    expect(Object.keys(r)[0]).not.toBe(Object.keys(product())[0]); // control: the order really differs
    expect(fp(r)).toBe(fp(product()));
  });

  it('an updatedAt change changes it', () => {
    expect(fp({ ...product(), updatedAt: '2026-02-01T00:00:00.001Z' })).not.toBe(fp(product()));
  });

  const edits: [string, (p: Product) => void][] = [
    ['name', p => { p.name = 'Billing 2'; }],
    ['description', p => { p.description = 'e'; }],
    ['createdAt', p => { p.createdAt = '2026-01-02T00:00:00.000Z'; }],
    ['schemaVersion', p => { p.schemaVersion = 3; }],
    ['a size\'s points', p => { p.sizeMapping[0]!.points = 6; }],
    ['size order', p => { p.sizeMapping.reverse(); }],
    ['a release name', p => { p.releases[0]!.name = 'R1b'; }],
    ['a sprint date', p => { p.sprints[0]!.endDate = '2026-01-17'; }],
    ['a rib name, three levels down', p => { p.themes[0]!.backboneItems[0]!.ribItems[0]!.name = 'Rib 2'; }],
    ['an allocation', p => { p.themes[0]!.backboneItems[0]!.ribItems[0]!.releaseAllocations[0]!.percentage = 50; }],
    ['card order', p => { p.releaseCardOrder = { r1: [] }; }],
    ['_originRef', p => { p._originRef = 'o2'; }],
    ['a change-log entry', p => { p._changeLog!.push({ t: 2, op: 'add', entity: 'theme', id: 't2' }); }],
    ['an added known field', p => { p.sprintCadenceWeeks = 2; }],
    ['a number to an equal string', p => { p.sizeMapping[0]!.points = '5' as unknown as number; }],
  ];
  it.each(edits)('a change to %s changes it', (_what, edit) => {
    const p = product();
    edit(p);
    expect(fp(p)).not.toBe(fp(product()));
  });

  it('the fields the move never sends do not change it: transient and unknown ones', () => {
    const base = fp(product());
    const p = {
      ...product(), id: 'other', _owner: 'uA', _members: { uA: 'owner' }, owner: 'uA', members: { uA: 'owner' },
      _storageRef: 's', _exportedBy: 'n', _exportedById: 'i', notAProductField: 1,
    } as Product;
    expect(fp(p)).toBe(base);
  });
});

describe('canonicalJson and cyrb53', () => {
  it('sorts keys at every depth and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 2 } })).toBe('{"a":{"c":2,"d":[3,{"y":2,"z":1}]},"b":1}');
  });

  it('cyrb53 is AHP\'s: pinned values', () => {
    expect(cyrb53('')).toBe(cyrb53(''));
    expect(cyrb53('a')).not.toBe(cyrb53('b'));
    // Pinned so a change to the hash (and with it every stored record's fp) fails here.
    expect([cyrb53(''), cyrb53('spert')]).toEqual([PIN_EMPTY, PIN_SPERT]);
  });
});

// Values computed by AHP's records.ts cyrb53 at 1058136 (computed by running that function under node).
const PIN_EMPTY = 'wvjl67o803';
const PIN_SPERT = 'gvhrg27mt2';

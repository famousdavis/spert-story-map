// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, K4, L-13, S-d, S-g): the candidate sources, read from stores each release's own code wrote (the T12
 * fixtures, README.md in fixtures/acct26). Read only: the store is byte-equal afterwards.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { browserItems, heldItems, localItems, readItem, unsentItems } from '../../account/browserItems';
import { holdUnsent } from '../../account/records';
import { productFingerprint } from '../../account/fingerprint';
import { loadProduct } from '../../lib/storage';
import { runLegacyMigration } from '../../lib/migrateLegacyKeys';
import { seed, snapshotLocalStorage } from '../fixtures/acct26/load';
import type { Product } from '../../types';

const U = 'uid-U';
const V = 'uid-V';
const ids = (r: { items: { src: string; id: string }[] }) => r.items.map(i => `${i.src}:${i.id}`);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('rp:local (F1, v0.61.0 signed out)', () => {
  it('lists the index products with name, updatedAt and the fingerprint of loadProduct’s result; changes nothing', () => {
    seed('F1');
    const before = snapshotLocalStorage();
    const r = localItems();
    expect(ids(r)).toEqual(['local:f1000000-0000-4000-8000-000000000001', 'local:f1000000-0000-4000-8000-000000000003']);
    expect(r.unreadable).toEqual([]);
    const first = r.items[0];
    expect(first?.name).toBeTruthy();
    expect(first?.updatedAt).toBe(loadProduct(first?.id ?? '', 'local', false)?.updatedAt);
    expect(first?.fp).toBe(productFingerprint(loadProduct(first?.id ?? '', 'local', false) as Product));
    expect(snapshotLocalStorage()).toEqual(before);
  });
});

describe("this uid's held products, by prefix (F5, F6, F7, F8)", () => {
  it('F5 (v0.56.0, rp:uid era): both held products; no rp:local', () => {
    seed('F5');
    expect(ids(browserItems(U))).toEqual(['held:f5000000-0000-4000-8000-000000000001', 'held:f5000000-0000-4000-8000-000000000003']);
  });

  it('F6 (S-d): a held product the index does not list is found by its key', () => {
    seed('F6');
    expect(JSON.parse(localStorage.getItem(`rp:${U}:products_index`) ?? '[]')).toEqual([]);
    expect(ids(heldItems(U))).toEqual(['held:f6000000-0000-4000-8000-000000000004']);
  });

  it('F7 (a stopped fold): rp:local and the remaining held product; the set-aside unreadable_product_ is never scanned', () => {
    seed('F7');
    expect(localStorage.getItem(`rp:${U}:unreadable_product_x`)).not.toBeNull();
    const r = browserItems(U);
    expect(ids(r)).toEqual(['local:f5000000-0000-4000-8000-000000000001', 'held:f5000000-0000-4000-8000-000000000003']);
    expect(r.unreadable).toEqual([]);
  });

  it("F8 (two people, one browser): U's held items only, never V's", () => {
    seed('F8');
    expect(ids(browserItems(U))).toEqual(['held:f8000000-0000-4000-8000-000000000004', 'held:f8000000-0000-4000-8000-000000000005']);
    expect(ids(browserItems(V))).toEqual(['held:f8000000-0000-4000-8000-000000000001', 'held:f8000000-0000-4000-8000-000000000003']);
  });

  it('a held product that will not parse is reported, not listed', () => {
    seed('F5');
    localStorage.setItem(`rp:${U}:product_broken`, '{');
    const r = heldItems(U);
    expect(ids(r)).not.toContain('held:broken');
    expect(r.unreadable).toEqual([{ src: 'held', id: 'broken' }]);
  });
});

describe('L-13 on F9 (v0.32.1), after the legacy-key migration that runs before the boot phase', () => {
  it('the index entry with no product (ghost) and the corrupt product (bad) are reported, never listed', async () => {
    seed('F9');
    await runLegacyMigration();
    const r = localItems();
    expect(ids(r).sort()).toEqual([
      'local:f9000000-0000-4000-8000-000000000001', 'local:f9000000-0000-4000-8000-000000000003',
      'local:f9000000-0000-4000-8000-000000000004',
    ]);
    expect(r.unreadable.map(u => u.id).sort()).toEqual(['bad', 'ghost']);
  });

  it('the legacy product with an extra top-level field is an item; its fingerprint ignores the field (field rule)', async () => {
    seed('F9');
    await runLegacyMigration();
    const item = readItem(U, 'local', 'f9000000-0000-4000-8000-000000000004');
    expect(item?.product).toHaveProperty('legacyExtra');
    const { legacyExtra: _x, ...without } = item?.product as Product & { legacyExtra?: unknown };
    expect(item?.fp).toBe(productFingerprint(without));
  });
});

describe('unsent changes, and readItem', () => {
  it('lists this uid’s unsent changes with their source, shared flag and fingerprint', () => {
    const p = { id: 'acc-9', name: 'Billing', updatedAt: '2026-01-01T00:00:00.000Z', _owner: V } as unknown as Product;
    const heldId = holdUnsent(U, p, 42) ?? '';
    const r = unsentItems(U);
    expect(r.items.map(i => [i.src, i.id, i.name, i.sourceId, i.shared, i.heldAt])).toEqual([['unsent', heldId, 'Billing', 'acc-9', true, 42]]);
    expect(r.items[0]?.fp).toBe(productFingerprint({ name: 'Billing', updatedAt: '2026-01-01T00:00:00.000Z' }));
    expect(unsentItems(V).items).toEqual([]);
    expect(readItem(U, 'unsent', heldId)?.sourceId).toBe('acc-9');
    expect(readItem(V, 'unsent', heldId)).toBeNull();
  });

  it('readItem: a local item counts only while the index lists it; a removed one is null', () => {
    seed('F1');
    const id = 'f1000000-0000-4000-8000-000000000001';
    expect(readItem(U, 'local', id)?.id).toBe(id);
    localStorage.setItem('rp:local:products_index', '[]');
    expect(readItem(U, 'local', id)).toBeNull();
    expect(readItem(U, 'held', id)).toBeNull();
  });
});

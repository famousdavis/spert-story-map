// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, BUILD-SPEC §5 step 2; R2, L-09, L-10, L-11): is a browser item already in the account? Against the
 * T12 fixtures, whose account side is what each release's own code wrote: F3 (an upload whose copies stayed, rung b),
 * F13 / F13b (an account product exported and imported back, rung a, shared and owned), F13c (F13 edited after the
 * import: "may").
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { arrivalTime, recogniseItem, recogniseItems, unchangedSince } from '../../account/recognise';
import { browserItems, type BrowserItem } from '../../account/browserItems';
import { indexCloud, type CloudRow } from '../../lib/uploadRecognition';
import { accountDocs, seed, type FixtureName } from '../fixtures/acct26/load';
import type { Product } from '../../types';

const U = 'uid-U';
const V = 'uid-V';

function rowsOf(name: FixtureName): CloudRow[] {
  return accountDocs(name)
    .filter(([path]) => path.startsWith('spertstorymap_projects/'))
    .map(([path, data]) => ({ id: path.split('/')[1] ?? '', data: structuredClone(data) }));
}
const answers = (items: BrowserItem[], rows: CloudRow[], uid = U) =>
  Object.fromEntries([...recogniseItems(items, rows, uid)].map(([k, r]) => [k, r.kind === 'none' ? 'none' : `${r.kind}:${r.rung}:${r.cloudId}`]));

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('rung (a): same id, unchanged since it ARRIVED (R2)', () => {
  it('F13 (shared with U, imported back): recognised', () => {
    seed('F13');
    const id = 'fd000000-0000-4000-8000-000000000001';
    expect(answers(browserItems(U).items, rowsOf('F13'))).toEqual({ [`local:${id}`]: `recognised:a:${id}` });
  });

  it('F13b (owned twin): recognised', () => {
    seed('F13b');
    const id = 'fdb00000-0000-4000-8000-000000000001';
    expect(answers(browserItems(U).items, rowsOf('F13b'))).toEqual({ [`local:${id}`]: `recognised:a:${id}` });
  });

  it('F13c (edited after the import): may already be in your account', () => {
    seed('F13c');
    const id = 'fdc00000-0000-4000-8000-000000000001';
    expect(answers(browserItems(U).items, rowsOf('F13c'))).toEqual({ [`local:${id}`]: `may:a:${id}` });
  });

  it('control: F13 when the account does not list the id is none', () => {
    seed('F13');
    expect(Object.values(answers(browserItems(U).items, []))).toEqual(['none']);
  });

  it('the same id with no import / local-migration entry is never recognised by (a): may', () => {
    seed('F13b');
    const items = browserItems(U).items.map(i => {
      const p = structuredClone(i.product) as Product;
      p._changeLog = (p._changeLog ?? []).filter(e => e.op !== 'import');
      return { ...i, product: p };
    });
    expect(Object.values(answers(items, rowsOf('F13b')))).toEqual(['may:a:fdb00000-0000-4000-8000-000000000001']);
  });

  it('a v0.14.x local-migration entry is an arrival too; the LAST arrival counts', () => {
    const p = { _changeLog: [{ op: 'import', t: 10 }, { op: 'add', t: 20 }, { op: 'local-migration', t: 30 }, { op: 'add', t: 40 }] };
    expect(arrivalTime(p)).toBe(30);
    expect(arrivalTime({ _changeLog: [{ op: 'create', t: 1 }] })).toBeNull();
    expect(arrivalTime({ _changeLog: 'not a list' })).toBeNull();
  });
});

describe('the time test at the boundary (L-11: t is whole seconds)', () => {
  const t = 1795168800;
  it.each([
    ['the same instant', t * 1000, true],
    ['999 ms into the same second', t * 1000 + 999, true],
    ['the next second', (t + 1) * 1000, false],
    ['a minute later', (t + 60) * 1000, false],
  ])('%s', (_label, ms, expected) => {
    expect(unchangedSince(new Date(ms).toISOString(), t)).toBe(expected);
  });

  it('no t, or an unreadable date: never unchanged', () => {
    expect(unchangedSince('2026-01-01T00:00:00.000Z', null)).toBe(false);
    expect(unchangedSince('not a date', t)).toBe(false);
    expect(unchangedSince(undefined, t)).toBe(false);
  });

  it('through rung (a): updatedAt one second past the import is "may"', () => {
    seed('F13b');
    const item = browserItems(U).items[0] as BrowserItem;
    const later = { ...item, product: { ...(item.product as Product), updatedAt: new Date((t + 1) * 1000).toISOString() } };
    const index = indexCloud(rowsOf('F13b'), U);
    expect(recogniseItem(item, index, new Set()).kind).toBe('recognised');
    expect(recogniseItem(later, index, new Set()).kind).toBe('may');
  });
});

describe('rung (b): lineage to this uid’s upload entry, unchanged since its t', () => {
  it('F3: both copies left after the v0.61.0 upload are recognised, each as its own account product', () => {
    seed('F3');
    expect(answers(browserItems(U).items, rowsOf('F3'))).toEqual({
      'local:f3000000-0000-4000-8000-000000000001': 'recognised:b:f3000000-0000-4000-8000-000000000004',
      'local:f3000000-0000-4000-8000-000000000003': 'recognised:b:f3000000-0000-4000-8000-000000000006',
    });
  });

  it('F3 edited after the upload: may', () => {
    seed('F3');
    const items = browserItems(U).items.map(i => ({ ...i, product: { ...(i.product as Product), updatedAt: '2026-11-21T09:05:01.000Z' } }));
    expect(Object.values(answers(items, rowsOf('F3')))).toEqual(['may:b:f3000000-0000-4000-8000-000000000004', 'may:b:f3000000-0000-4000-8000-000000000006']);
  });

  it('F3 for another uid: rows owned by U are not V’s uploads (nothing)', () => {
    seed('F3');
    expect(Object.values(answers(browserItems(V).items, rowsOf('F3'), V))).toEqual(['none', 'none']);
  });
});

describe('rung (c): the origin rule, timed by the row’s cloud-migration t (L-10)', () => {
  /** F3 as a pre-v0.55.15 upload: no `source`, no seq before it, so (b) has nothing to decide; one local product. */
  function oldUpload(): { items: BrowserItem[]; rows: CloudRow[] } {
    seed('F3');
    const rows = rowsOf('F3').map(r => {
      const d = r.data as { _changeLog: Record<string, unknown>[] };
      d._changeLog = d._changeLog.map(e => (e.op === 'cloud-migration' ? { op: e.op, uid: e.uid, t: e.t } : e));
      return r;
    });
    const items = browserItems(U).items.filter(i => i.id.endsWith('001'));
    return { items, rows: rows.filter(r => r.id.endsWith('004')) };
  }

  it('unchanged since the upload: recognised by (c)', () => {
    const { items, rows } = oldUpload();
    expect(Object.values(answers(items, rows))).toEqual(['recognised:c:f3000000-0000-4000-8000-000000000004']);
  });

  it('edited since: may', () => {
    const { items, rows } = oldUpload();
    const edited = items.map(i => ({ ...i, product: { ...(i.product as Product), updatedAt: '2026-11-22T00:00:00.000Z' } }));
    expect(Object.values(answers(edited, rows))).toEqual(['may:c:f3000000-0000-4000-8000-000000000004']);
  });

  it('a row with no upload entry at all (a replace import removed it): may, never recognised', () => {
    const { items, rows } = oldUpload();
    for (const r of rows) (r.data as { _changeLog: unknown[] })._changeLog = [];
    expect(Object.values(answers(items, rows))).toEqual(['may:c:f3000000-0000-4000-8000-000000000004']);
  });

  it('control: two browser items sharing the origin pair (F3 as captured, no source) decide nothing by (c)', () => {
    seed('F3');
    const rows = rowsOf('F3').map(r => {
      const d = r.data as { _changeLog: Record<string, unknown>[] };
      d._changeLog = d._changeLog.map(e => (e.op === 'cloud-migration' ? { op: e.op, uid: e.uid, t: e.t } : e));
      return r;
    });
    expect(Object.values(answers(browserItems(U).items, rows))).toEqual(['none', 'none']);
  });
});

describe('scope', () => {
  it('unsent items are never recognised (they are changes, offered as such)', () => {
    const unsent = { src: 'unsent', id: 'h-1', name: 'x', product: { name: 'x' }, fp: 'f' } as BrowserItem;
    expect(recogniseItems([unsent], [], U).size).toBe(0);
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, BUILD-SPEC §5; K1, K2, K3, K4, L-05, L-13, L-20, R1, R5): the per-account phase, on the T12
 * fixtures after the real boot phase. Rows are the server list as the account holds it (the fixture's account side).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runPerAccountPhase, type PerAccountInput } from '../../account/perAccount';
import { runBootPhase } from '../../account/boot';
import { readItem } from '../../account/browserItems';
import { addDismissed, getRecord, holdUnsent, putRecord, readMovedLine } from '../../account/records';
import { BOOT_KEY, OLD_MODE_KEY } from '../../account/keys';
import { accountLockName } from '../../account/lock';
import { runLegacyMigration } from '../../lib/migrateLegacyKeys';
import type { CloudRow } from '../../lib/uploadRecognition';
import { accountDocs, seed, snapshotLocalStorage, type FixtureName } from '../fixtures/acct26/load';
import type { Product } from '../../types';

const U = 'uid-U';
const V = 'uid-V';
const NOW = Date.parse('2026-12-01T12:00:00.000Z');

function rowsOf(name: FixtureName): CloudRow[] {
  return accountDocs(name)
    .filter(([path]) => path.startsWith('spertstorymap_projects/'))
    .map(([path, data]) => ({ id: path.split('/')[1] ?? '', data }));
}
const input = (over: Partial<PerAccountInput> = {}): PerAccountInput =>
  ({ uid: U, rows: [], settledByRestoreWithHint: false, inviteTokenPresent: false, now: NOW, ...over });
const listed = (r: Awaited<ReturnType<typeof runPerAccountPhase>>) =>
  r.candidates.map(c => `${c.key}${c.counted ? '' : c.mayAlready ? ' (may)' : ' (dismissed)'}`);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recognition writes kept records for this uid only', () => {
  it('F3: the copies left after the v0.61.0 upload are recognised (kept), and not candidates', async () => {
    seed('F3');
    runBootPhase(NOW);
    const r = await runPerAccountPhase(input({ rows: rowsOf('F3') }));
    expect(r.candidates).toEqual([]);
    expect(r.counted).toBe(0);
    expect(getRecord(U, 'local', 'f3000000-0000-4000-8000-000000000001')).toMatchObject({
      state: 'kept', accountId: 'f3000000-0000-4000-8000-000000000004', fp: readItem(U, 'local', 'f3000000-0000-4000-8000-000000000001')?.fp,
    });
    const otherUids = Object.keys(snapshotLocalStorage()).filter(k => k.startsWith('spert_acct:upload:') && !k.startsWith(`spert_acct:upload:${U}:`));
    expect(otherUids).toEqual([]);
  });

  it('F13c (edited after import): listed as "may already", uncounted; no record written', async () => {
    seed('F13c');
    const r = await runPerAccountPhase(input({ rows: rowsOf('F13c') }));
    expect(listed(r)).toEqual(['local:fdc00000-0000-4000-8000-000000000001 (may)']);
    expect(r.counted).toBe(0);
    expect(r.mayAlready).toHaveLength(1);
    expect(getRecord(U, 'local', 'fdc00000-0000-4000-8000-000000000001')).toBeNull();
  });

  it('a kept copy is a candidate again once edited (K4)', async () => {
    seed('F13b');
    const id = 'fdb00000-0000-4000-8000-000000000001';
    expect((await runPerAccountPhase(input({ rows: rowsOf('F13b') }))).candidates).toEqual([]);
    const key = `rp:local:product_${id}`;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), name: 'Edited', updatedAt: '2026-12-01T00:00:00.000Z' }));
    expect(listed(await runPerAccountPhase(input({ rows: rowsOf('F13b') })))).toEqual([`local:${id}`]);
  });
});

describe('L-02: a kept held copy and a kept unsent copy are not listed until edited (K4)', () => {
  it('held (rp:{uid}) and unsent alike: a kept record at the current fingerprint hides it; an edit brings it back', async () => {
    seed('F5');
    const heldId = 'f5000000-0000-4000-8000-000000000001';
    const unsentId = holdUnsent(U, { id: 'acc-9', name: 'Changes', _owner: U, updatedAt: '2026-11-30T00:00:00.000Z' } as unknown as Product) ?? '';
    const held = readItem(U, 'held', heldId);
    const unsent = readItem(U, 'unsent', unsentId);
    putRecord(U, 'held', heldId, { accountId: 'acct-h', at: 1, fp: held?.fp ?? '', state: 'kept', name: 'U Alpha' });
    putRecord(U, 'unsent', unsentId, { accountId: 'acct-u', at: 1, fp: unsent?.fp ?? '', state: 'kept', name: 'Changes' });
    const before = listed(await runPerAccountPhase(input()));
    expect(before).not.toContain(`held:${heldId}`);
    expect(before).not.toContain(`unsent:${unsentId}`);
    expect(before).toContain('held:f5000000-0000-4000-8000-000000000003'); // control: the other held product is listed

    const hk = `rp:${U}:product_${heldId}`;
    localStorage.setItem(hk, JSON.stringify({ ...JSON.parse(localStorage.getItem(hk) ?? '{}'), name: 'Edited', updatedAt: '2026-12-01T00:00:00.000Z' }));
    const uk = `spert_acct:unsent:${U}:${unsentId}`;
    const rec = JSON.parse(localStorage.getItem(uk) ?? '{}');
    localStorage.setItem(uk, JSON.stringify({ ...rec, product: { ...rec.product, name: 'Changes, edited', updatedAt: '2026-12-01T00:00:00.000Z' } }));
    const after = listed(await runPerAccountPhase(input()));
    expect(after).toContain(`held:${heldId}`);
    expect(after).toContain(`unsent:${unsentId}`);
  });

  it('a pending record of this uid on a held or unsent item hides it too', async () => {
    seed('F5');
    const heldId = 'f5000000-0000-4000-8000-000000000001';
    const unsentId = holdUnsent(U, { id: 'acc-9', name: 'Changes', _owner: U } as unknown as Product) ?? '';
    putRecord(U, 'held', heldId, { accountId: 'acct-h', at: 1, fp: 'x', state: 'pending', name: 'U Alpha' });
    putRecord(U, 'unsent', unsentId, { accountId: 'acct-u', at: 1, fp: 'y', state: 'moved', name: 'Changes' });
    const r = listed(await runPerAccountPhase(input()));
    expect(r).not.toContain(`held:${heldId}`);
  });
});

describe('candidates from all three sources (K4)', () => {
  it('F7: an rp:local product and a held one; held is marked; F5 adds an unsent change', async () => {
    seed('F7');
    const heldId = holdUnsent(U, { id: 'acc-9', name: 'Changes', _owner: U } as unknown as Product) ?? '';
    const r = await runPerAccountPhase(input());
    expect(listed(r)).toEqual([
      'local:f5000000-0000-4000-8000-000000000001', 'held:f5000000-0000-4000-8000-000000000003', `unsent:${heldId}`,
    ]);
    expect(r.held.map(c => c.src)).toEqual(['held', 'unsent']);
    expect(r.counted).toBe(3);
  });

  it('F9 (L-13): unreadable entries are reported, never listed or counted', async () => {
    seed('F9');
    await runLegacyMigration();
    const r = await runPerAccountPhase(input());
    expect(r.counted).toBe(3);
    expect(r.unreadable.map(u => u.id).sort()).toEqual(['bad', 'ghost']);
  });

  it('dismissed ones are listed, uncounted', async () => {
    seed('F1');
    addDismissed(U, ['local:f1000000-0000-4000-8000-000000000003']);
    const r = await runPerAccountPhase(input());
    expect(listed(r)).toEqual(['local:f1000000-0000-4000-8000-000000000001', 'local:f1000000-0000-4000-8000-000000000003 (dismissed)']);
    expect(r.counted).toBe(1);
  });

  it("L-05: an item with V's pending record is not listed for U", async () => {
    seed('F1');
    putRecord(V, 'local', 'f1000000-0000-4000-8000-000000000001', { accountId: 'acc-v', at: 1, fp: 'x', state: 'pending', name: 'Browser Alpha' });
    expect(listed(await runPerAccountPhase(input()))).toEqual(['local:f1000000-0000-4000-8000-000000000003']);
  });

  it("F8: U never sees V's held products, and V's records are never written", async () => {
    seed('F8');
    const before = Object.entries(snapshotLocalStorage()).filter(([k]) => k.includes(V));
    const r = await runPerAccountPhase(input());
    expect(listed(r)).toEqual(['held:f8000000-0000-4000-8000-000000000004', 'held:f8000000-0000-4000-8000-000000000005']);
    expect(Object.entries(snapshotLocalStorage()).filter(([k]) => k.includes(V))).toEqual(before);
  });
});

describe("resolving this uid's records", () => {
  const A1 = 'f1000000-0000-4000-8000-000000000001';

  it('moved, item unchanged: the item leaves (K1)', async () => {
    seed('F1');
    putRecord(U, 'local', A1, { accountId: 'acc-1', at: 1, fp: readItem(U, 'local', A1)?.fp ?? '', state: 'moved', name: 'Browser Alpha' });
    const r = await runPerAccountPhase(input());
    expect(localStorage.getItem(`rp:local:product_${A1}`)).toBeNull();
    expect(getRecord(U, 'local', A1)).toBeNull();
    expect(listed(r)).toEqual(['local:f1000000-0000-4000-8000-000000000003']);
  });

  it('moved, item unchanged: its removal is added to the moved line (D19.1), dated by this phase', async () => {
    seed('F1');
    putRecord(U, 'local', A1, { accountId: 'acc-1', at: 1, fp: readItem(U, 'local', A1)?.fp ?? '', state: 'moved', name: 'Browser Alpha' });
    expect(readMovedLine()).toBeNull();
    await runPerAccountPhase({ ...input(), now: 5_000 });
    expect(readMovedLine()).toEqual({ n: 1, at: 5_000 });
  });

  it('moved, item edited since (R1): the record goes, the item stays a candidate, and no moved line', async () => {
    seed('F1');
    putRecord(U, 'local', A1, { accountId: 'acc-1', at: 1, fp: 'an older fingerprint', state: 'moved', name: 'Browser Alpha' });
    const r = await runPerAccountPhase(input());
    expect(readItem(U, 'local', A1)).not.toBeNull();
    expect(getRecord(U, 'local', A1)).toBeNull();
    expect(listed(r)).toContain(`local:${A1}`);
    expect(readMovedLine()).toBeNull();
  });

  it('kept or moved with the item gone: the record goes (L-20)', async () => {
    putRecord(U, 'local', 'gone-1', { accountId: 'a', at: 1, fp: 'x', state: 'kept', name: 'G' });
    putRecord(U, 'held', 'gone-2', { accountId: 'b', at: 1, fp: 'x', state: 'moved', name: 'G' });
    await runPerAccountPhase(input());
    expect(getRecord(U, 'local', 'gone-1')).toBeNull();
    expect(getRecord(U, 'held', 'gone-2')).toBeNull();
    // Nothing left this browser here, so nothing is said.
    expect(readMovedLine()).toBeNull();
  });

  it('pending: left for the retry, returned, and its item not listed', async () => {
    seed('F1');
    putRecord(U, 'local', A1, { accountId: 'acc-1', at: 1, fp: 'x', state: 'pending', name: 'Browser Alpha' });
    const r = await runPerAccountPhase(input());
    expect(r.pending.map(p => [p.src, p.id, p.rec.accountId])).toEqual([['local', A1, 'acc-1']]);
    expect(getRecord(U, 'local', A1)?.state).toBe('pending');
    expect(listed(r)).toEqual(['local:f1000000-0000-4000-8000-000000000003']);
  });
});

describe('D10 (K2, R5)', () => {
  it('F2 (signed-in Local at v0.61.0), restored with the boot hint: opens, and consumes oldMode first', async () => {
    seed('F2');
    runBootPhase(NOW);
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local-signed-in');
    expect((await runPerAccountPhase(input({ settledByRestoreWithHint: true }))).openOffer).toBe('d10');
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
    expect((await runPerAccountPhase(input({ settledByRestoreWithHint: true }))).openOffer).toBeNull();
  });

  it('F2 without a restore-with-hint: opens because this account owns an rp:{uid} key (C2-07)', async () => {
    seed('F2');
    runBootPhase(NOW);
    expect((await runPerAccountPhase(input())).openOffer).toBe('d10');
  });

  it('local-signed-in, no restore with the hint, and no rp:{uid} key: consumed, not opened', async () => {
    seed('F1');
    runBootPhase(NOW);
    localStorage.setItem(OLD_MODE_KEY, 'local-signed-in');
    expect((await runPerAccountPhase(input())).openOffer).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
  });

  it('no candidates at the first settle: consumed, not opened (so a later one never opens)', async () => {
    seed('F2');
    runBootPhase(NOW);
    localStorage.setItem('rp:local:products_index', '[]');
    expect((await runPerAccountPhase(input({ settledByRestoreWithHint: true }))).openOffer).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
  });

  it("another oldMode ('local', 'cloud'): consumed, never opened", async () => {
    for (const mode of ['local', 'cloud']) {
      localStorage.clear();
      seed('F1');
      localStorage.setItem(BOOT_KEY, '1');
      localStorage.setItem(OLD_MODE_KEY, mode);
      expect((await runPerAccountPhase(input({ settledByRestoreWithHint: true }))).openOffer).toBeNull();
      expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
    }
  });

  it('an invitation token waiting: neither opened nor consumed (L2-04)', async () => {
    seed('F2');
    runBootPhase(NOW);
    expect((await runPerAccountPhase(input({ settledByRestoreWithHint: true, inviteTokenPresent: true }))).openOffer).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local-signed-in');
  });

  it('no boot marker: neither opened nor consumed (L2-03)', async () => {
    seed('F2');
    localStorage.setItem(OLD_MODE_KEY, 'local-signed-in');
    expect((await runPerAccountPhase(input({ settledByRestoreWithHint: true }))).openOffer).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local-signed-in');
  });

  it('only dismissed or "may already" items never open it', async () => {
    seed('F13c');
    runBootPhase(NOW);
    addDismissed(U, ['local:x']);
    expect((await runPerAccountPhase(input({ rows: rowsOf('F13c'), settledByRestoreWithHint: true }))).openOffer).toBeNull();
  });
});

describe('two tabs (K3)', () => {
  it('two phases at once through Web Locks run one after the other, and agree', async () => {
    const log: string[] = [];
    const chains = new Map<string, Promise<unknown>>();
    let n = 0;
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: (name: string, cb: () => unknown) => {
          const me = ++n;
          const run = (chains.get(name) ?? Promise.resolve()).then(async () => {
            log.push(`start ${me} ${name}`);
            try { return await cb(); } finally { log.push(`end ${me}`); }
          });
          chains.set(name, run.catch(() => {}));
          return run;
        },
      },
    });
    seed('F2');
    runBootPhase(NOW);
    const [a, b] = await Promise.all([runPerAccountPhase(input({ settledByRestoreWithHint: true })), runPerAccountPhase(input({ settledByRestoreWithHint: true }))]);
    expect(log).toEqual([`start 1 ${accountLockName(U)}`, 'end 1', `start 2 ${accountLockName(U)}`, 'end 2']);
    expect([a.openOffer, b.openOffer]).toEqual(['d10', null]); // D10 opens once per browser
    expect(listed(a)).toEqual(listed(b));
  });
});

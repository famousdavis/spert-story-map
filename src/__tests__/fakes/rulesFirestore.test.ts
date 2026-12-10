// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The control for `rulesFirestore.ts` (ACCT26, v0.62.0): each rule the account tests rely on REFUSES its illegal
 * write or read, and the legal form of the same call PASSES, so a test built on the fake can fail the way the server
 * would. The last block drives the real Firestore driver over it, so the fake accepts what production writes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ fs: null as unknown as import('./rulesFirestore').RulesFirestore }));
vi.mock('../../lib/firebase', () => ({ getDb: (() => { const d = {}; return () => d; })(), auth: null, functionsInstance: null, isFirebaseAvailable: true }));
vi.mock('firebase/firestore', async () => {
  const { createRulesFirestore } = await import('./rulesFirestore');
  h.fs ??= createRulesFirestore();
  return h.fs.module;
});

import { createRulesFirestore } from './rulesFirestore';
import { createFirestoreDriver } from '../../lib/firestoreDriver';
import type { Product } from '../../types';

const P = 'spertstorymap_projects/p1';
const A = 'uA';
const B = 'uB';
const C = 'uC';

let f: ReturnType<typeof createRulesFirestore>;
let m: ReturnType<typeof createRulesFirestore>['module'];
const ref = (path: string) => { const [c, id] = path.split('/'); return m.doc(f.db, c ?? '', id ?? ''); };
const legalCreate = (extra: Record<string, unknown> = {}) => ({
  name: 'Billing', description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 2, sizeMapping: [], releases: [], sprints: [], themes: [], _changeLog: [],
  owner: A, members: { [A]: 'owner' }, ...extra,
});
const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? 'threw');
/** A shared product: A owns it, B edits, C views. */
const seedShared = () => f.seed(P, legalCreate({ members: { [A]: 'owner', [B]: 'editor', [C]: 'viewer' } }));

beforeEach(() => {
  f = h.fs ?? createRulesFirestore();
  f.reset();
  m = f.module;
});

describe('project create', () => {
  it('REFUSED: a create naming another member; legal: the creator alone', async () => {
    f.setAuth(A);
    expect(await code(m.setDoc(ref(P), legalCreate({ members: { [A]: 'owner', [B]: 'editor' } })))).toBe('permission-denied');
    expect(f.docs.has(P)).toBe(false);
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('ok');
    expect(f.writesTo(P).map(e => [e.kind, e.outcome])).toEqual([['create', 'denied'], ['create', 'ok']]);
  });

  it('REFUSED: a create carrying _storageRef (outside the allowlist); legal: without it', async () => {
    f.setAuth(A);
    expect(await code(m.setDoc(ref(P), legalCreate({ _storageRef: 'w' })))).toBe('permission-denied');
    expect(await code(m.setDoc(ref(P), legalCreate({ _owner: A })))).toBe('permission-denied');
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('ok');
  });

  it('REFUSED: owner naming someone else, or a role other than owner, or signed out', async () => {
    f.setAuth(A);
    expect(await code(m.setDoc(ref(P), legalCreate({ owner: B })))).toBe('permission-denied');
    expect(await code(m.setDoc(ref(P), legalCreate({ members: { [A]: 'editor' } })))).toBe('permission-denied');
    f.setAuth(null);
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('permission-denied');
  });

  it("ALLOWED: an owner's second full set on a just-created path (tests assert the write log, not the document)", async () => {
    f.setAuth(A);
    await m.setDoc(ref(P), legalCreate());
    expect(await code(m.setDoc(ref(P), legalCreate({ name: 'Billing again' })))).toBe('ok');
    expect(f.writesTo(P).map(e => [e.via, e.kind, e.outcome])).toEqual([['setDoc', 'create', 'ok'], ['setDoc', 'update', 'ok']]);
    expect(f.docs.get(P)?.name).toBe('Billing again');
  });
});

describe('project get and list', () => {
  it('REFUSED: a get of a missing product; legal: a get of one that exists', async () => {
    f.setAuth(A);
    expect(await code(m.getDoc(ref(P)))).toBe('permission-denied');
    seedShared();
    const snap = await m.getDoc(ref(P));
    expect(snap.exists()).toBe(true);
    expect(snap.id).toBe('p1');
  });

  it('REFUSED: a non-member get; legal: a member get (any role)', async () => {
    seedShared();
    f.setAuth('uZ');
    expect(await code(m.getDoc(ref(P)))).toBe('permission-denied');
    for (const u of [A, B, C]) {
      f.setAuth(u);
      expect(await code(m.getDoc(ref(P)))).toBe('ok');
    }
  });

  it("the members query: own membership lists only member products; another uid's is REFUSED", async () => {
    seedShared();
    f.seed('spertstorymap_projects/p2', legalCreate({ owner: 'uZ', members: { uZ: 'owner' } }));
    f.setAuth(B);
    const roles = ['owner', 'editor', 'viewer'];
    const own = await m.getDocsFromServer(m.query(m.collection(f.db, 'spertstorymap_projects'), m.where(`members.${B}`, 'in', roles)));
    expect(own.docs.map(d => d.id)).toEqual(['p1']);
    expect(await code(m.getDocs(m.query(m.collection(f.db, 'spertstorymap_projects'), m.where('members.uZ', 'in', roles))))).toBe('permission-denied');
    f.setAuth(null);
    expect(await code(m.getDocs(m.query(m.collection(f.db, 'spertstorymap_projects'), m.where(`members.${B}`, 'in', roles))))).toBe('permission-denied');
  });
});

describe('project update', () => {
  it('REFUSED: an editor changing members; legal: the owner changing a role, the editor changing content', async () => {
    seedShared();
    f.setAuth(B);
    expect(await code(m.updateDoc(ref(P), { [`members.${C}`]: 'editor' }))).toBe('permission-denied');
    expect(await code(m.updateDoc(ref(P), { [`members.${C}`]: m.deleteField() }))).toBe('permission-denied');
    expect(await code(m.updateDoc(ref(P), { name: 'Renamed' }))).toBe('ok');
    f.setAuth(A);
    expect(await code(m.updateDoc(ref(P), { [`members.${C}`]: 'editor' }))).toBe('ok');
    expect(f.docs.get(P)?.members).toEqual({ [A]: 'owner', [B]: 'editor', [C]: 'editor' });
  });

  it('REFUSED: adding a member, even by the owner; moving owner; a field outside the allowlist; a viewer edit', async () => {
    seedShared();
    f.setAuth(A);
    expect(await code(m.updateDoc(ref(P), { 'members.uN': 'viewer' }))).toBe('permission-denied');
    expect(await code(m.updateDoc(ref(P), { owner: B }))).toBe('permission-denied');
    expect(await code(m.updateDoc(ref(P), { _storageRef: 'w' }))).toBe('permission-denied');
    f.setAuth(C);
    expect(await code(m.updateDoc(ref(P), { name: 'x' }))).toBe('permission-denied');
  });

  it("Leave: a member deletes only their own entry; another's entry, or more than members, is REFUSED", async () => {
    seedShared();
    f.setAuth(C);
    expect(await code(m.updateDoc(ref(P), { [`members.${B}`]: m.deleteField() }))).toBe('permission-denied');
    expect(await code(m.updateDoc(ref(P), { [`members.${C}`]: m.deleteField(), name: 'x' }))).toBe('permission-denied');
    expect(await code(m.updateDoc(ref(P), { [`members.${C}`]: m.deleteField() }))).toBe('ok');
    expect(f.docs.get(P)?.members).toEqual({ [A]: 'owner', [B]: 'editor' });
  });

  it('updateDoc of a missing document: not-found', async () => {
    f.setAuth(A);
    expect(await code(m.updateDoc(ref(P), { name: 'x' }))).toBe('not-found');
  });

  it('delete: owner only', async () => {
    seedShared();
    f.setAuth(B);
    expect(await code(m.deleteDoc(ref(P)))).toBe('permission-denied');
    f.setAuth(A);
    expect(await code(m.deleteDoc(ref(P)))).toBe('ok');
    expect(f.docs.has(P)).toBe(false);
  });
});

describe('settings and users: own document only', () => {
  it("settings: own read and write; another's REFUSED", async () => {
    f.setAuth(A);
    expect(await code(m.setDoc(ref(`spertstorymap_settings/${A}`), { exportName: 'n' }))).toBe('ok');
    expect(await code(m.setDoc(ref(`spertstorymap_settings/${B}`), { exportName: 'n' }))).toBe('permission-denied');
    expect(await code(m.getDoc(ref(`spertstorymap_settings/${A}`)))).toBe('ok');
    expect(await code(m.getDoc(ref(`spertstorymap_settings/${B}`)))).toBe('permission-denied');
  });

  it("users: own write within its list; an extra key, or another's document, REFUSED", async () => {
    f.setAuth(A);
    const ok = { acceptedAt: m.serverTimestamp(), tosVersion: 'v', privacyPolicyVersion: 'v', appId: 'spert-story-map', authProvider: 'google.com' };
    expect(await code(m.setDoc(ref(`users/${A}`), { ...ok, extra: 1 }))).toBe('permission-denied');
    expect(await code(m.setDoc(ref(`users/${B}`), ok))).toBe('permission-denied');
    expect(await code(m.setDoc(ref(`users/${A}`), ok))).toBe('ok');
    expect(f.docs.get(`users/${A}`)?.acceptedAt).toEqual({ seconds: expect.any(Number), nanoseconds: expect.any(Number) });
    expect(await code(m.getDoc(ref(`users/${B}`)))).toBe('permission-denied');
  });
});

describe('switches', () => {
  it('offline: writes and transactions reject unavailable; a server read rejects; a cached read is served', async () => {
    seedShared();
    f.setAuth(A);
    await m.getDoc(ref(P)); // now cached
    f.setOffline(true);
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('unavailable');
    expect(await code(m.runTransaction(f.db, async () => 1))).toBe('unavailable');
    expect(await code(m.getDocFromServer(ref(P)))).toBe('unavailable');
    expect((await m.getDoc(ref(P))).exists()).toBe(true);
    expect(f.writesTo(P).map(e => e.outcome)).toEqual(['unavailable']);
    f.setOffline(false);
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('ok');
  });

  it('hang: a call never settles, and is logged as hung', async () => {
    f.setAuth(A);
    f.hang();
    const settled = await Promise.race([m.setDoc(ref(P), legalCreate()).then(() => 'settled', () => 'settled'), new Promise(r => setTimeout(() => r('pending'), 20))]);
    expect(settled).toBe('pending');
    expect(await Promise.race([m.getDoc(ref(P)).then(() => 'settled', () => 'settled'), new Promise(r => setTimeout(() => r('pending'), 20))])).toBe('pending');
    expect(f.writesTo(P).map(e => e.outcome)).toEqual(['hung']);
    expect(f.docs.has(P)).toBe(false);
  });

  it('failNext: the next call only, of the kind asked for', async () => {
    f.setAuth(A);
    f.failNext('aborted', 'write');
    expect(await code(m.getDoc(ref(`spertstorymap_settings/${A}`)))).toBe('ok'); // a read is not the kind asked for
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('aborted');
    expect(await code(m.setDoc(ref(P), legalCreate()))).toBe('ok');
  });
});

describe('transforms, transactions and listeners', () => {
  it('arrayUnion appends what is not already there', async () => {
    f.seed(P, legalCreate({ _changeLog: [{ t: 1 }] }));
    f.setAuth(A);
    await m.updateDoc(ref(P), { _changeLog: m.arrayUnion({ t: 1 }, { t: 2 }) });
    expect(f.docs.get(P)?._changeLog).toEqual([{ t: 1 }, { t: 2 }]);
  });

  it('a transaction is atomic: a refused write undoes the legal one before it', async () => {
    seedShared();
    f.setAuth(B);
    const r = m.runTransaction(f.db, async (tx) => {
      const t = tx as { update: (r: unknown, d: unknown) => unknown };
      t.update(ref(P), { name: 'legal' });
      t.update(ref(P), { [`members.${C}`]: 'editor' });
    });
    expect(await code(r)).toBe('permission-denied');
    expect(f.docs.get(P)?.name).toBe('Billing');
    expect(f.writesTo(P).map(e => [e.via, e.outcome])).toEqual([['transaction', 'failed'], ['transaction', 'denied']]);
  });

  it('a document listener sees writes, and a reader who loses access gets permission-denied', async () => {
    seedShared();
    f.setAuth(C);
    const seen: unknown[] = [];
    const errors: string[] = [];
    m.onSnapshot(ref(P), s => seen.push((s as { data: () => { name: string } }).data().name), e => errors.push((e as { code: string }).code));
    await new Promise(r => setTimeout(r, 0));
    await m.updateDoc(ref(P), { [`members.${C}`]: m.deleteField() }); // C leaves
    await new Promise(r => setTimeout(r, 0));
    expect(seen).toEqual(['Billing']);
    expect(errors).toEqual(['permission-denied']);
  });
});

describe("the real Firestore driver over the fake (production's legal writes pass)", () => {
  const product = (): Product => ({
    id: 'p9', name: 'Mine', description: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    schemaVersion: 2, sizeMapping: [{ label: 'M', points: 5 }], releases: [], sprints: [], themes: [],
    _originRef: 'o', _changeLog: [{ t: 1, op: 'create', entity: 'product', id: 'p9' }],
    _storageRef: 'w', _exportedBy: 'n', _exportedById: 'i', _owner: 'someone', _members: { someone: 'owner' },
  });

  it('createProduct (stripTransient) passes the create rule; the index lists it; another member can Leave', async () => {
    f.setAuth(A);
    const a = createFirestoreDriver(A);
    await a.createProduct(product(), { throwOnError: true });
    expect(f.writesTo('spertstorymap_projects/p9').map(e => [e.kind, e.outcome])).toEqual([['create', 'ok']]);
    expect(Object.keys(f.docs.get('spertstorymap_projects/p9') ?? {})).not.toContain('_storageRef');
    expect((await a.loadProductIndex()).map(p => p.id)).toEqual(['p9']);

    // The owner shares it (as the invitation Function would: Admin SDK, outside the rules), then B leaves.
    const stored = f.docs.get('spertstorymap_projects/p9') ?? {};
    f.seed('spertstorymap_projects/p9', { ...stored, members: { [A]: 'owner', [B]: 'viewer' } });
    f.setAuth(B);
    await createFirestoreDriver(B).leaveProduct('p9');
    expect(f.docs.get('spertstorymap_projects/p9')?.members).toEqual({ [A]: 'owner' });
  });

  it('control: the driver path can fail the way the server would (a field outside the allowlist)', async () => {
    f.setAuth(A);
    const a = createFirestoreDriver(A);
    const withExtra = { ...product(), futureField: 1 } as Product;
    expect(await code(a.createProduct(withExtra, { throwOnError: true }))).toBe('permission-denied');
    expect(f.docs.has('spertstorymap_projects/p9')).toBe(false);
  });
});

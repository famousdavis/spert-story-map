// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * The account driver stops with the account session it was made in. Called after that session has ended, no member of
 * it throws, sends or registers anything, and no method answers. A transaction already on its way, whose read is
 * answered after the end, writes nothing. In a session that lasts, each one answers as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';
import type { Hold } from '../fakes/heldFirestore';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
const s = vi.hoisted(() => ({}) as Hold);
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));

import { createFirestoreDriver } from '../../lib/firestoreDriver';
import { endSession, sessionGeneration } from '../../account/sessionEnd';
import { outstanding, reset } from '../../account/writeRegistry';
import { resetFirebase } from '../fakes/accountFirebase';
import { resetHold } from '../fakes/heldFirestore';
import type { Product } from '../../types';
import { PROJECTS, SETTINGS, productBody, seedAccountProduct } from './harness';

const A = 'uid-A';
const product = (id: string, name = 'Mine', extra: Record<string, unknown> = {}) => ({ id, ...productBody(name, extra) }) as unknown as Product;
const later = (ms: number) => new Promise(r => setTimeout(r, ms));

/** What each member is called with. A member missing here fails the test that calls them all. */
const args: Record<string, unknown[]> = {
  loadProductIndex: [], loadProduct: ['p1'], createProduct: [product('new'), { throwOnError: true }], saveProduct: [product('p1', 'Saved')],
  saveProductImmediate: [product('p1', 'Saved')], replaceProduct: [product('p1', 'Replaced')], deleteProduct: ['p2'],
  loadPreferences: [{ throwOnError: true }], writePreferences: [[{ path: ['exportName'], value: 'x' }]], getWorkspaceId: [],
  flushPendingSaves: [], cancelPendingSaves: [], onSaveError: [() => {}], onProductSaved: [() => {}], onProductChange: ['p1', () => {}],
  tearDownListeners: [], listPendingInvites: ['p1'], removeCollaborator: ['p1', 'uid-D'], changeCollaboratorRole: ['p1', 'uid-B', 'viewer'],
  leaveProduct: ['shared'], revokeInvite: ['t'], resendInvite: ['t'], lastListRows: [],
};
/** The members that hand back their result at once; every other one gives a promise. */
const atOnce = ['getWorkspaceId', 'flushPendingSaves', 'cancelPendingSaves', 'onSaveError', 'onProductSaved', 'onProductChange', 'tearDownListeners', 'lastListRows'];
/** These two only start a timer, and say so at once. */
const timed = ['saveProduct', 'writePreferences'];

type Members = Record<string, (...a: unknown[]) => unknown>;
const members = (d: unknown) => Object.keys(d as object).filter(k => typeof (d as Members)[k] === 'function');

/** Calls every member of `d` and says what came of each. */
async function callEvery(d: unknown): Promise<Record<string, string>> {
  const said: Record<string, string> = {};
  for (const name of members(d)) {
    const a = args[name];
    if (!a) throw new Error(`no arguments given for the driver's ${name}`);
    try {
      const v = (d as Members)[name]?.(...a);
      if (v instanceof Promise) {
        said[name] = 'no answer';
        v.then(() => { said[name] = 'answers'; }, () => { said[name] = 'refuses'; });
      } else said[name] = 'returns';
    } catch (e) { said[name] = `throws: ${(e as Error).message}`; }
    await later(5);
  }
  await later(260); // past both 200 ms timers
  return said;
}

const sent = () => ({ writes: h.fs.writeLog.length, uses: h.uses.length, callables: h.callables.length });

beforeEach(() => {
  resetFirebase(h);
  resetHold(s);
  reset();
  h.fs.setAuth(A);
  seedAccountProduct(h, 'p1', 'One', A, { 'uid-B': 'editor', 'uid-D': 'viewer' });
  seedAccountProduct(h, 'p2', 'Two', A);
  seedAccountProduct(h, 'shared', 'Shared', 'uid-B', { [A]: 'editor' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('every member of the driver', () => {
  it('once its session has ended: none throws, none sends, none registers a change, none answers', async () => {
    const d = createFirestoreDriver(A);
    expect(members(d).sort()).toEqual(Object.keys(args).sort());
    endSession();
    reset();
    const before = sent();
    const said = await callEvery(d);
    for (const name of members(d)) {
      expect(said[name], name).toBe(atOnce.includes(name) ? 'returns' : timed.includes(name) ? 'answers' : 'no answer');
    }
    expect(sent()).toEqual(before);
    expect(outstanding()).toEqual([]);
  });

  it('control: in a session that lasts, every one returns or answers', async () => {
    const d = createFirestoreDriver(A);
    const said = await callEvery(d);
    for (const name of members(d)) expect(said[name], name).toBe(atOnce.includes(name) ? 'returns' : 'answers');
    expect(h.fs.docs.get(`${PROJECTS}/new`)?.owner).toBe(A);
    expect(h.fs.docs.get(`${SETTINGS}/${A}`)?.exportName).toBe('x');
    expect(h.fs.docs.get(`${PROJECTS}/shared`)?.members).toEqual({ 'uid-B': 'owner' });
  });
});

it('a driver made for a session that is already over is stopped from the start', async () => {
  const session = sessionGeneration();
  endSession();
  const d = createFirestoreDriver(A, session);
  const before = sent();
  let answered = false;
  void d.loadProductIndex().then(() => { answered = true; });
  await later(20);
  expect(answered).toBe(false);
  expect(sent()).toEqual(before);
});

it('a refused call is never registered as an unsent change, whatever wrote it', async () => {
  const d = createFirestoreDriver(A);
  endSession();
  reset();
  const refused = [
    () => d.createProduct(product('late-1')), () => d.createProduct(product('late-2'), { throwOnError: true }), () => d.replaceProduct(product('p1')),
    () => d.saveProductImmediate(product('p1')), () => d.deleteProduct('p1'), () => d.leaveProduct('shared'), () => d.removeCollaborator('p1', 'uid-B'),
  ];
  for (const call of refused) { void Promise.resolve(call()).catch(() => {}); await later(1); expect(outstanding()).toEqual([]); }
  void d.saveProduct(product('p1'));
  void d.writePreferences([{ path: ['exportName'], value: 'late' }]);
  await later(260);
  expect(outstanding()).toEqual([]);
  expect(h.fs.writeLog).toEqual([]);
});

describe('a call already on its way when the session ends', () => {
  it('made or refused, it gives no answer; one whose read was still out writes nothing', async () => {
    const d = createFirestoreDriver(A);
    const said: string[] = [];
    void d.replaceProduct(product('p1', 'Replaced')).then(() => said.push('answers'), () => said.push('refuses'));
    void d.removeCollaborator('shared', 'uid-B').then(() => said.push('answers'), () => said.push('refuses'));
    endSession();
    await later(20);
    expect(said).toEqual([]);
    expect(h.fs.docs.get(`${PROJECTS}/p1`)?.name).toBe('One');
    expect(h.fs.writeLog).toEqual([]);
  });

  /** The four that read and then write, each with the change it makes. */
  const readThenWrite: Record<string, { call: (d: ReturnType<typeof createFirestoreDriver>) => Promise<unknown>; makes: string }> = {
    replaceProduct: { call: d => d.replaceProduct(product('p1', 'Replaced')), makes: 'p1' },
    removeCollaborator: { call: d => d.removeCollaborator('p1', 'uid-D'), makes: 'p1' },
    changeCollaboratorRole: { call: d => d.changeCollaboratorRole('p1', 'uid-B', 'viewer'), makes: 'p1' },
    leaveProduct: { call: d => d.leaveProduct('shared'), makes: 'shared' },
  };
  for (const [name, { call, makes }] of Object.entries(readThenWrite)) {
    for (const again of [false, true]) {
      for (const how of ['the end', 'the end and another sign-in', 'control: no end'] as const) {
        it(`${name}, its ${again ? 'second read, after a conflict,' : 'read'} answered after ${how}`, async () => {
          const d = createFirestoreDriver(A);
          s.conflict = again;
          s.holdRead = again ? 2 : 1;
          const said: string[] = [];
          void call(d).then(() => said.push('answers'), () => said.push('refuses'));
          await later(5);
          expect(h.fs.writeLog).toEqual([]);
          const lasts = how.startsWith('control');
          if (!lasts) endSession();
          if (how.endsWith('sign-in')) h.fs.setAuth('uid-B');
          s.read();
          await later(20);
          expect(h.fs.writeLog.map(w => `${w.path} as ${w.uid}: ${w.outcome}`)).toEqual(lasts ? [`${PROJECTS}/${makes} as ${A}: ok`] : []);
          expect(said).toEqual(lasts ? ['answers'] : []);
        });
      }
    }
  }

  const entry = { t: 1_763_700_000, op: 'update', entity: 'product', seq: 'n1' };
  const save = () => createFirestoreDriver(A).saveProductImmediate(product('p1', 'Saved', { _changeLog: [entry] }));
  const writes = () => h.fs.writesTo(`${PROJECTS}/p1`).map(w => `${w.via}: ${w.outcome}`);
  it("a save's second write, of the change history, is not made", async () => {
    void save();
    expect(writes()).toEqual([]);
    endSession();
    await later(20);
    expect(writes()).toEqual(['setDoc: ok']);
  });
  it('control: in a session that lasts, it is', async () => {
    await save();
    expect(writes()).toEqual(['setDoc: ok', 'updateDoc: ok']);
    expect(h.fs.docs.get(`${PROJECTS}/p1`)?._changeLog).toEqual([entry]);
  });

  it('a landed save is not reported as saved; a failed one is still reported to a page that listens', async () => {
    const d = createFirestoreDriver(A);
    const saved: string[] = [];
    const failed: unknown[] = [];
    d.onProductSaved(id => saved.push(id));
    d.onSaveError(e => failed.push(e));
    void d.saveProductImmediate(product('p1', 'Saved'));
    endSession();
    await later(20);
    expect(saved).toEqual([]);
    void d.saveProduct(product('p1', 'Typed after the end'));
    await later(260);
    expect(failed).toHaveLength(1);
    expect(h.fs.docs.get(`${PROJECTS}/p1`)?.name).toBe('Saved');
  });
});

describe('what a listener saw while a Leave was out, the Leave then refused', () => {
  for (const over of [true, false]) {
    it(over ? 'after the session ended, it is not reported' : 'control: in a session that lasts, it is', async () => {
      const d = createFirestoreDriver(A);
      const told: unknown[] = [];
      s.next = 'refused';
      void d.leaveProduct('shared').catch(() => {});
      seedAccountProduct(h, 'shared', 'Shared', 'uid-B'); // access has gone meanwhile
      d.onProductChange('shared', () => {}, e => told.push(e));
      await later(5);
      expect(told).toEqual([]); // held while the Leave is out
      if (over) endSession();
      await s.answer();
      await later(5);
      expect(told).toHaveLength(over ? 0 : 1);
    });
  }
});

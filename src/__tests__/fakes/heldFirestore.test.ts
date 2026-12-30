// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** The Firestore stand-in that holds a transaction's answer: each fact its header states, one test each. */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetFirebase, type AccountHoisted, type Instance } from './accountFirebase';
import { heldFirestoreModule, resetHold, type Hold } from './heldFirestore';

const h = {} as AccountHoisted;
const s = {} as Hold;
const fs = heldFirestoreModule(h, s);
const P = 'spertstorymap_projects';
const S = 'spertstorymap_settings';
const later = (ms = 10) => new Promise(r => setTimeout(r, ms));
/** What a promise has come to by now: its value, its error code, or 'waiting'. */
const now = (p: Promise<unknown>) => Promise.race([
  p.then(() => 'answered', (e: { code?: string }) => e.code ?? 'error'), later().then(() => 'waiting'),
]);

let db: Instance;
beforeEach(() => {
  resetFirebase(h);
  resetHold(s);
  h.fs.setAuth('uA');
  h.fs.seed(`${P}/p1`, { name: 'One', owner: 'uA', members: { uA: 'owner' } });
  h.fs.seed(`${S}/uA`, { exportName: 'Ana' });
  db = fs.initializeFirestore() as Instance;
});
const hold = (how: 'made' | 'refused') => {
  s.next = how;
  const p = fs.runTransaction(db, async tx => {
    const t = tx as { update: (ref: unknown, d: object) => void };
    t.update(fs.doc(db, P, 'p1'), { name: 'Renamed' });
  });
  p.catch(() => {});
  return p;
};
const read = () => fs.getDoc(fs.doc(db, S, 'uA'));
const save = () => fs.setDoc(fs.doc(db, S, 'uA'), { exportName: 'Later' }, { merge: true });

describe('with no answer held', () => {
  it('control: reads, writes and transactions are answered as usual', async () => {
    expect(await now(read())).toBe('answered');
    expect(await now(save())).toBe('answered');
    expect(await now(fs.runTransaction(db, async () => 1))).toBe('answered');
    await fs.terminate(db);
    expect(db.terminated).toBe(true);
  });

  it('a call on an ended instance throws at once', async () => {
    const ref = fs.doc(db, S, 'uA');
    await fs.terminate(db);
    expect(() => fs.getDoc(ref)).toThrow('already been terminated');
    expect(() => fs.setDoc(ref, {})).toThrow('already been terminated');
    expect(() => fs.runTransaction(db, async () => 1)).toThrow('already been terminated');
  });
});

describe("while a transaction's answer is held", () => {
  it('its change is on the server at once, and its answer comes only when it is delivered', async () => {
    const p = hold('made');
    await later();
    expect(h.fs.docs.get(`${P}/p1`)?.name).toBe('Renamed');
    expect(await now(p)).toBe('waiting');
    await s.answer();
    expect(await now(p)).toBe('answered');
  });

  it('a refusal is delivered the same way', async () => {
    const p = hold('refused');
    expect(await now(p)).toBe('waiting');
    await s.answer();
    expect(await now(p)).toBe('permission-denied');
    expect(h.fs.docs.get(`${P}/p1`)?.name).toBe('One');
  });

  it('other calls on the instance wait, then are answered', async () => {
    void hold('made');
    const r = read();
    const w = save();
    expect([await now(r), await now(w)]).toEqual(['waiting', 'waiting']);
    await s.answer();
    expect([await now(r), await now(w)]).toEqual(['answered', 'answered']);
  });

  it('another instance is not held up', async () => {
    void hold('made');
    const other = fs.initializeFirestore() as Instance;
    expect(await now(fs.getDoc(fs.doc(other, S, 'uA')))).toBe('answered');
  });

  it('terminate marks the instance ended at once and finishes only after the answer', async () => {
    const p = hold('made');
    const ending = fs.terminate(db);
    expect(db.terminated).toBe(true);
    expect(await now(ending)).toBe('waiting');
    await s.answer();
    expect([await now(ending), await now(p)]).toEqual(['answered', 'answered']);
  });

  it('a call made meanwhile, its instance ended by the answer: a read is aborted, a write never settles', async () => {
    void hold('made');
    const r = read();
    const w = save();
    void fs.terminate(db);
    await s.answer();
    expect([await now(r), await now(w)]).toEqual(['aborted', 'waiting']);
    expect(h.fs.docs.get(`${S}/uA`)?.exportName).toBe('Ana');
  });

  it('a call sent before it is answered after it, on an ended instance too', async () => {
    s.sentBefore = path => path === `${S}/uA`;
    const w = save();
    void hold('made');
    s.sentBefore = null;
    expect(await now(w)).toBe('waiting');
    void fs.terminate(db);
    await s.answer();
    expect(await now(w)).toBe('answered');
  });
});

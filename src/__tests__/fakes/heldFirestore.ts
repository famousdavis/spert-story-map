// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * `accountFirebase`'s Firestore stand-in, with the SDK's order of answers: while a transaction's commit has no answer,
 * the other calls on that instance wait behind it. Measured on `firebase` 12.12.1 and 12.13.0; each fact has its own
 * test in `heldFirestore.test.ts`:
 *
 * - the commit reaches the server at once; only its answer is held, and it is delivered even when the instance has
 *   been ended meanwhile, made or refused;
 * - `terminate()` marks the instance ended at once and finishes only after that answer;
 * - a call SENT BEFORE the commit and still unanswered (`sentBefore`) is answered after it, ended or not;
 * - a call MADE WHILE it waits: if the instance has ended by then, a read rejects `aborted` and a write never settles;
 * - a call on an ended instance throws at once (`failed-precondition`).
 *
 * A transaction's own read can be held too (`holdRead`), and its callback made to run again (`conflict`):
 *
 * - while the read is out nothing else waits, and the callback goes on when it is delivered;
 * - a transaction whose read is out when its instance ends never sends its commit. How its promise then ends is not
 *   copied here: it stays open;
 * - when a commit is refused for a conflict, the SDK runs the callback again, from a new read.
 *
 * Use it in place of `accountFirebase`'s `firestoreModule`:
 *
 *   const s = vi.hoisted(() => ({}) as Hold);
 *   vi.mock('firebase/firestore', async () => (await import('../fakes/heldFirestore')).heldFirestoreModule(h, s));
 *   beforeEach(() => resetHold(s));
 */
import { firestoreModule, type AccountHoisted, type Instance } from './accountFirebase';

export interface Hold {
  /** Keep the next transaction's answer back: it is made, or refused, when `answer()` runs. */
  next: false | 'made' | 'refused';
  /** The calls to treat as sent before the held commit. */
  sentBefore: ((path: string, call: string) => boolean) | null;
  /** Delivers the held answer. */
  answer: () => Promise<void>;
  /** Keep back the next transaction's read number `holdRead`, counted from 1 over every run of its callback; 0 for none. */
  holdRead: number;
  /** Delivers the held read. */
  read: () => void;
  /** The next transaction's first commit is refused for a conflict, so its callback runs a second time. */
  conflict: boolean;
  /** The instances with an unanswered commit. */
  waiting: Map<Instance, Promise<void>>;
  /** `initializeFirestore` throws. */
  failInit: boolean;
  /** `terminate` rejects. */
  failTerminate: boolean;
}

export function resetHold(s: Hold): void {
  s.next = false;
  s.sentBefore = null;
  s.answer = async () => {};
  s.holdRead = 0;
  s.read = () => {};
  s.conflict = false;
  s.waiting = new Map();
  s.failInit = false;
  s.failTerminate = false;
}

type Ref = { path?: string; col?: string; __on?: Instance };
type Call = (ref: Ref, ...rest: unknown[]) => Promise<unknown>;
type Tx = { get: (ref: Ref) => Promise<unknown>; set: unknown; update: unknown; delete: unknown };
type Callback = (tx: unknown) => Promise<unknown>;
type Settled = { value: unknown } | { error: unknown };

const err = (code: string, message: string) => Object.assign(new Error(message), { code });
const never = () => new Promise<never>(() => {});
const settled = (p: Promise<unknown>): Promise<Settled> => p.then(value => ({ value }), (error: unknown) => ({ error }));
const unwrap = (a: Settled): unknown => {
  if ('error' in a) throw a.error;
  return a.value;
};
function refuseEnded(i: Instance | undefined): void {
  if (i?.terminated) throw err('failed-precondition', 'The client has already been terminated.');
}

export function heldFirestoreModule(h: AccountHoisted, s: Hold) {
  resetHold(s);
  const m = firestoreModule(h);
  const calls = m as unknown as Record<string, Call>;
  const target = (db: Instance, ref: object) => ({ ...ref, __on: db });
  /** The commit in front of a call sent before it: it may not have been made yet. */
  const commitOn = (i: Instance) => new Promise<void>(resolve => {
    const t = setInterval(() => {
      const w = s.waiting.get(i);
      if (w) { clearInterval(t); void w.then(resolve); }
    }, 1);
  });

  const ordinary = (name: string, isRead: boolean): Call => (ref, ...rest) => {
    const i = ref.__on;
    refuseEnded(i);
    const run = () => (calls[name] as Call)(ref, ...rest);
    if (i && s.sentBefore?.(ref.path ?? ref.col ?? '', name)) {
      const answered = settled(run());
      return commitOn(i).then(() => answered).then(unwrap);
    }
    const waiting = i && s.waiting.get(i);
    if (waiting) {
      return waiting.then(() => {
        if (!i.terminated) return run();
        if (isRead) throw err('aborted', 'Firestore shutting down');
        return never();
      });
    }
    if (isRead || !i) return run();
    // A write of an instance that ended before its answer never settles.
    return settled(run()).then(a => (i.terminated ? never() : unwrap(a)));
  };

  /** The callback as the SDK runs it: twice after a conflict, and with one of its reads held. */
  const asRun = (db: Instance, fn: Callback): Callback => {
    const { holdRead, conflict } = s;
    s.holdRead = 0;
    s.conflict = false;
    let reads = 0;
    const gate = new Promise<void>(resolve => { if (holdRead > 0) s.read = resolve; });
    const run = (tx: Tx) => fn({
      ...tx,
      get: async (ref: Ref) => {
        const mine = ++reads;
        const snap = await tx.get(ref);
        if (mine !== holdRead) return snap;
        await gate;
        return db.terminated ? never() : snap;
      },
    });
    return async tx => {
      const writesNothing = () => {};
      if (conflict) await run({ ...(tx as Tx), set: writesNothing, update: writesNothing, delete: writesNothing });
      return run(tx as Tx);
    };
  };

  const runTransaction = (db: Instance, callback: Callback): Promise<unknown> => {
    refuseEnded(db);
    const fn = asRun(db, callback);
    if (!s.next) return m.runTransaction(db, fn);
    const how = s.next;
    s.next = false;
    let open!: () => void;
    const gate = new Promise<void>(r => { open = r; });
    s.waiting.set(db, gate);
    const server = how === 'refused'
      ? Promise.resolve<Settled>({ error: err('permission-denied', 'Missing or insufficient permissions.') })
      : settled(m.runTransaction(db, fn));
    const run = gate.then(() => server).then(unwrap);
    run.catch(() => {});
    s.answer = async () => { open(); await settled(run); s.waiting.delete(db); };
    return run;
  };

  return {
    ...m,
    initializeFirestore: () => {
      if (s.failInit) throw new Error('planted: no new instance');
      return m.initializeFirestore();
    },
    doc: (db: Instance, ...segs: string[]) => target(db, m.doc(db, ...segs)),
    collection: (db: Instance, ...segs: string[]) => target(db, m.collection(db, ...segs)),
    getDoc: ordinary('getDoc', true),
    getDocFromServer: ordinary('getDocFromServer', true),
    getDocs: ordinary('getDocs', true),
    getDocsFromServer: ordinary('getDocsFromServer', true),
    setDoc: ordinary('setDoc', false),
    updateDoc: ordinary('updateDoc', false),
    deleteDoc: ordinary('deleteDoc', false),
    runTransaction,
    terminate: async (db: Instance) => {
      const ending = m.terminate(db);
      await s.waiting.get(db);
      await ending;
      if (s.failTerminate) throw err('internal', 'planted: the instance did not end cleanly');
    },
  };
}

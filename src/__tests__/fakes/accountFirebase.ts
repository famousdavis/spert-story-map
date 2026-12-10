// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The Firebase SDK stand-ins for the ACCT26 contract tests (T1–T15, v0.62.0). Only the SDK modules are replaced:
 * `firebase/app`, `firebase/auth` (a scriptable stand-in), `firebase/functions` (callables recorded) and
 * `firebase/firestore` (`rulesFirestore`, the rules-faithful fake, wrapped so every instance is tracked and a
 * terminated one refuses as the SDK's does, R7 M2). The app's own `lib/firebase.ts` runs for real (the test file sets
 * `VITE_FIREBASE_API_KEY` in `vi.hoisted`), so `getDb()` and `replaceFirestoreInstance()` are the shipped ones.
 *
 * The state lives in the test file's `vi.hoisted` object (`AccountHoisted`), so it survives `vi.resetModules()` (each
 * page load is a fresh module graph). Each test file declares:
 *
 *   const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
 *   vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
 *   vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
 *   vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
 *   vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));
 *
 * Nothing here reaches a network, and no write is permitted that the rules would refuse.
 */
import { createRulesFirestore, type RulesFirestore } from './rulesFirestore';

export interface FakeUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  emailVerified: boolean;
  providerData: { providerId: string }[];
}

type AuthCb = (u: FakeUser | null) => unknown;

export interface AuthStub {
  current: FakeUser | null;
  listeners: Set<AuthCb>;
  /** Whether a new observer is told the current user at once (Firebase's first callback), or only on `emitAuth`. */
  deliverOnSubscribe: boolean;
  /** Every observer call's returned promise (the AuthProvider returns its handling chain). */
  runs: Promise<unknown>[];
  /** What the next `signInWithPopup` does: sign this user in, or reject with this code. */
  nextPopup: { user: FakeUser } | { code: string } | null;
  popups: { provider: string; params: Record<string, string> }[];
  signOuts: number;
}

/** One Firestore instance as `initializeFirestore` returned it. */
export interface Instance { id: number; terminated: boolean }

/** A read held until the test releases it (an asynchronous Terms check, a slow list). */
export interface ReadGate { match: (path: string) => boolean; promise: Promise<void> }

export interface AccountHoisted {
  fs: RulesFirestore;
  auth: AuthStub;
  instances: Instance[];
  /** Every Firestore call that took an instance: the instance, the call, and the uid the rules saw then. */
  uses: { instance: Instance; call: string; uid: string | null; path: string }[];
  callables: string[];
  gates: ReadGate[];
  /** A write to a matching path is refused with this code, or never settles ('hang'); null: as the rules say. */
  refuseWrites?: ((path: string) => string | null) | null;
  /** While set, every callable waits for it (an invitation claim still on its way). */
  callableGate?: Promise<void> | null;
  /**
   * How long after `terminate()` a read in flight on that instance rejects `aborted` (default 3 ms). The SDK does this
   * a few ms after `terminate()` (Rev-ACCT-AHP2-C -07/-12, measured on Node's transport; contract §8 step 2, T8).
   */
  abortAfterMs?: number;
}

export function makeUser(uid: string, displayName = `Rem ${uid}`): FakeUser {
  return {
    uid, email: `${uid}@example.test`, displayName, photoURL: null, emailVerified: false,
    providerData: [{ providerId: 'google.com' }],
  };
}

function initAuth(h: AccountHoisted): AuthStub {
  h.auth ??= {
    current: null, listeners: new Set(), deliverOnSubscribe: true, runs: [], nextPopup: null, popups: [], signOuts: 0,
  };
  return h.auth;
}

function initFs(h: AccountHoisted): RulesFirestore {
  h.fs ??= createRulesFirestore();
  h.instances ??= [];
  h.uses ??= [];
  h.callables ??= [];
  h.gates ??= [];
  return h.fs;
}

/** A fresh browser's Firebase: nobody signed in, the store empty, no instance history. */
export function resetFirebase(h: AccountHoisted): void {
  initFs(h).reset();
  const a = initAuth(h);
  a.current = null;
  a.listeners.clear();
  a.deliverOnSubscribe = true;
  a.runs = [];
  a.nextPopup = null;
  a.popups = [];
  a.signOuts = 0;
  h.instances.length = 0;
  h.uses.length = 0;
  h.callables.length = 0;
  h.gates.length = 0;
  h.callableGate = null;
  h.refuseWrites = null;
  h.abortAfterMs = 3;
}

/** Firebase reports a user (a restore, another tab's sign-in, a change of person) or null. The rules follow it. */
export function emitAuth(h: AccountHoisted, u: FakeUser | null): void {
  const a = initAuth(h);
  a.current = u;
  h.fs?.setAuth(u ? u.uid : null);
  for (const cb of [...a.listeners]) a.runs.push(Promise.resolve(cb(u)).catch(() => {}));
}

export const appModule = {
  initializeApp: () => ({ name: 'app' }),
  getApps: () => [],
};

class Provider {
  params: Record<string, string> = {};
  constructor(public providerId: string) {}
  setCustomParameters(p: Record<string, string>) {
    this.params = p;
  }
}

export function authModule(h: AccountHoisted) {
  const a = initAuth(h);
  return {
    getAuth: () => ({ fake: 'auth' }),
    onAuthStateChanged(_auth: unknown, cb: AuthCb) {
      a.listeners.add(cb);
      if (a.deliverOnSubscribe) setTimeout(() => { a.runs.push(Promise.resolve(cb(a.current)).catch(() => {})); }, 0);
      return () => { a.listeners.delete(cb); };
    },
    async signInWithPopup(_auth: unknown, provider: Provider) {
      a.popups.push({ provider: provider.providerId, params: provider.params });
      const next = a.nextPopup;
      a.nextPopup = null;
      if (!next) throw Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' });
      if ('code' in next) throw Object.assign(new Error(next.code), { code: next.code });
      emitAuth(h, next.user);
      return { user: next.user };
    },
    async signOut() {
      a.signOuts++;
      if (a.current !== null) emitAuth(h, null);
    },
    GoogleAuthProvider: class extends Provider {
      constructor() { super('google.com'); }
    },
    OAuthProvider: Provider,
  };
}

export function functionsModule(h: AccountHoisted) {
  initFs(h);
  return {
    getFunctions: () => ({ fake: 'functions' }),
    httpsCallable: (_f: unknown, name: string) => async () => {
      h.callables.push(name);
      if (h.callableGate) await h.callableGate;
      return { data: name === 'claimPendingInvitations' ? { claimed: [] } : {} };
    },
  };
}

/**
 * `rulesFirestore`'s module with every instance tracked: `initializeFirestore` makes a new one, `terminate` marks it,
 * and `doc`, `collection` and `runTransaction` refuse a terminated one (`failed-precondition`). Reads matched by a
 * gate wait for it; one still waiting at `terminate` rejects `aborted` `abortAfterMs` later (v0.62.1).
 */
export function firestoreModule(h: AccountHoisted) {
  const fs = initFs(h);
  const m = fs.module;
  const track = (db: unknown, call: string, path: string) => {
    const i = db as Instance;
    h.uses.push({ instance: i, call, uid: fs.uid, path });
    if (i?.terminated) throw Object.assign(new Error('The client has already been terminated.'), { code: 'failed-precondition' });
  };
  /** A planted refusal for this path: a rejection (logged as the fake logs one), a write that never settles, or none. */
  const refused = (path: string, data: unknown): Promise<never> | null => {
    const code = h.refuseWrites?.(path) ?? null;
    if (code === null) return null;
    if (code === 'hang') return new Promise<never>(() => {});
    fs.writeLog.push({ path, kind: fs.docs.has(path) ? 'update' : 'create', via: 'setDoc', uid: fs.uid, outcome: code === 'permission-denied' ? 'denied' : 'failed', code, data });
    return Promise.reject(Object.assign(new Error(`planted ${code}`), { code }));
  };
  // A read held by a gate is in flight: `terminate` rejects it with 'aborted' a few ms later, as the SDK does.
  const inflight = new Set<(e: unknown) => void>();
  const gated = (path: string) => new Promise<void>((resolve, reject) => {
    const held = h.gates.filter(g => g.match(path));
    if (held.length === 0) { resolve(); return; }
    inflight.add(reject);
    void Promise.all(held.map(g => g.promise)).then(() => { inflight.delete(reject); resolve(); });
  });
  return {
    ...m,
    initializeFirestore: () => {
      const i: Instance = { id: h.instances.length + 1, terminated: false };
      h.instances.push(i);
      return i;
    },
    terminate: async (db: Instance) => {
      db.terminated = true;
      const held = [...inflight];
      inflight.clear();
      setTimeout(() => {
        for (const reject of held) reject(Object.assign(new Error('Firestore shutting down'), { code: 'aborted' }));
      }, h.abortAfterMs ?? 3);
    },
    doc: (db: unknown, ...segs: string[]) => { track(db, 'doc', segs.join('/')); return m.doc(db, ...segs); },
    collection: (db: unknown, ...segs: string[]) => { track(db, 'collection', segs.join('/')); return m.collection(db, ...segs); },
    runTransaction: <T>(db: unknown, fn: (tx: unknown) => Promise<T>) => { track(db, 'transaction', ''); return m.runTransaction(db, fn); },
    setDoc: (ref: { path: string }, data: never, options?: never) => refused(ref.path, data) ?? m.setDoc(ref, data, options),
    updateDoc: (ref: { path: string }, data: never) => refused(ref.path, data) ?? m.updateDoc(ref, data),
    // A query listener (Connect AI's ops queue) delivers nothing here: no AI ever writes ops in these tests. A
    // document listener is the rules fake's own.
    onSnapshot: (ref: { path?: unknown }, ...rest: unknown[]) =>
      (typeof ref?.path === 'string' ? (m.onSnapshot as (...a: unknown[]) => () => void)(ref, ...rest) : () => {}),
    getDoc: async (ref: { path: string }) => { await gated(ref.path); return m.getDoc(ref); },
    getDocFromServer: async (ref: { path: string }) => { await gated(ref.path); return m.getDocFromServer(ref); },
    getDocs: async (q: { col: string }) => { await gated(q.col); return m.getDocs(q as never); },
    getDocsFromServer: async (q: { col: string }) => { await gated(q.col); return m.getDocsFromServer(q as never); },
  };
}

/** A gate on reads whose path matches, released by the returned function. */
export function holdReads(h: AccountHoisted, match: (path: string) => boolean): () => void {
  let release!: () => void;
  const promise = new Promise<void>(r => { release = r; });
  const g: ReadGate = { match, promise };
  h.gates.push(g);
  return () => {
    release();
    const i = h.gates.indexOf(g);
    if (i >= 0) h.gates.splice(i, 1);
  };
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A rules-faithful in-memory stand-in for `firebase/firestore` (ACCT26, v0.62.0), for `vi.mock`:
 *
 *   const h = vi.hoisted(() => ({ fs: null as unknown as import('../fakes/rulesFirestore').RulesFirestore }));
 *   vi.mock('firebase/firestore', async () => {
 *     const { createRulesFirestore } = await import('../fakes/rulesFirestore');
 *     h.fs ??= createRulesFirestore();
 *     return h.fs.module;
 *   });
 *
 * Built ON `fixtures/mergeFieldsFirestore.ts` (its store, masked writes, `{ merge: true }`, members query, offline
 * cache, holds), with Story Map's rules (`storyMapRules.ts`) as its guard, and an auth uid (`setAuth`). Adds what the
 * account work needs: `updateDoc` (dotted paths), `deleteDoc`, `runTransaction` (atomic: a refused write undoes the
 * transaction's earlier ones), `arrayUnion`, `serverTimestamp` (stored as `{seconds, nanoseconds}`), a document
 * `onSnapshot`, `terminate`, and three switches: `setOffline` (reads as the fixture: cache or `unavailable`; every
 * write and transaction rejects `unavailable`, where the SDK would queue it: use `hang` for that), `hang` (every call
 * from then on never settles) and `failNext(code)`. `writeLog` records every write attempt by path, with its kind
 * (create / update / delete), the call it came through, and its outcome.
 *
 * ⚠️ The rules ALLOW an owner's second full `setDoc` on a path it just created (an update that changes nothing it
 * may not). A test that must show a write happened once asserts `writesTo(path)`, never the stored document.
 */
import { isDeepStrictEqual } from 'node:util';
import { createMergeFieldsFirestore, FakeFieldPath } from '../fixtures/mergeFieldsFirestore';
import { listAllowed, readAllowed, splitPath, writeAllowed } from './storyMapRules';

type Doc = Record<string, unknown>;
type Ref = { path: string; id?: string };
type Where = { field: string; op: string; value: string[] };
type Q = { col: string; w?: Where };

export type WriteKind = 'create' | 'update' | 'delete';
export type WriteVia = 'setDoc' | 'updateDoc' | 'deleteDoc' | 'transaction';
export type Outcome = 'ok' | 'denied' | 'failed' | 'unavailable' | 'hung';
export interface WriteLogEntry {
  path: string; kind: WriteKind; via: WriteVia; uid: string | null; outcome: Outcome; code?: string;
  /** What the call was given (transforms unresolved), for assertions on a payload. */
  data?: unknown;
}

class ArrayUnion { constructor(readonly elements: unknown[]) {} }
class ServerTimestamp {}

const isMap = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const err = (code: string, message: string) => Object.assign(new Error(message), { code });
const perm = () => err('permission-denied', 'Missing or insufficient permissions.');
const unavailable = () => err('unavailable', 'Failed to get document because the client is offline.');
const never = () => new Promise<never>(() => {});

function valueAt(doc: Doc | undefined, segs: string[]): unknown {
  let cur: unknown = doc;
  for (const s of segs) cur = isMap(cur) ? cur[s] : undefined;
  return cur;
}

/** Replaces arrayUnion and serverTimestamp sentinels with their values against the stored document. */
function resolveTransforms(value: unknown, stored: Doc | undefined, at: string[], now: number): unknown {
  if (value instanceof ArrayUnion) {
    const cur = valueAt(stored, at);
    const out = Array.isArray(cur) ? [...cur] : [];
    for (const e of value.elements) if (!out.some(x => isDeepStrictEqual(x, e))) out.push(e);
    return out;
  }
  if (value instanceof ServerTimestamp) return { seconds: Math.floor(now / 1000), nanoseconds: (now % 1000) * 1e6 };
  if (!isMap(value) || Object.isFrozen(value)) return value; // a frozen map is the fixture's deleteField() sentinel
  const out: Doc = {};
  for (const [k, v] of Object.entries(value)) out[k] = resolveTransforms(v, stored, [...at, k], now);
  return out;
}

function outcomeOf(e: unknown): Outcome {
  const code = (e as { code?: string } | null)?.code;
  if (code === 'permission-denied') return 'denied';
  return code === 'unavailable' ? 'unavailable' : 'failed';
}

type Store = ReturnType<typeof createMergeFieldsFirestore>;

/** A document listener: fires now and after each write to its path; a reader who loses access gets an error. */
function listenTo(
  ctx: { fs: Store; listeners: Map<string, Set<() => void>>; uid: () => string | null; hung: () => boolean },
  ref: Ref, onNext: (snap: unknown) => void, onError?: (e: unknown) => void,
): () => void {
  if (typeof ref?.path !== 'string') throw new Error('rulesFirestore: only document listeners are modelled');
  let live = true;
  const set = ctx.listeners.get(ref.path) ?? new Set<() => void>();
  ctx.listeners.set(ref.path, set);
  const unsubscribe = () => { live = false; set.delete(fire); };
  function fire() {
    if (!live || ctx.hung()) return;
    const data = ctx.fs.docs.get(ref.path) ?? null;
    if (!readAllowed(ctx.uid(), ref.path, data)) { unsubscribe(); onError?.(perm()); return; }
    onNext({
      id: splitPath(ref.path).id, exists: () => data !== null, data: () => (data === null ? undefined : structuredClone(data)),
      metadata: { hasPendingWrites: false, fromCache: false },
    });
  }
  set.add(fire);
  queueMicrotask(fire);
  return unsubscribe;
}

/** updateDoc's data (dotted keys) as nested data plus its field mask. */
function dottedToMask(data: Doc): { nested: Doc; mask: FakeFieldPath[] } {
  const nested: Doc = {};
  const mask: FakeFieldPath[] = [];
  for (const [key, v] of Object.entries(data)) {
    const segs = key.split('.');
    let cur = nested;
    for (const s of segs.slice(0, -1)) {
      if (!isMap(cur[s])) cur[s] = {};
      cur = cur[s] as Doc;
    }
    cur[segs[segs.length - 1] ?? key] = v;
    mask.push(new FakeFieldPath(...segs));
  }
  return { nested, mask };
}

export function createRulesFirestore() {
  let uid: string | null = null;
  let offline = false;
  let hung = false;
  let failure: { code: string; on: 'read' | 'write' | 'any' } | null = null;
  let terminated = 0;
  const fs = createMergeFieldsFirestore({
    guard: (path, before, after) => (writeAllowed(uid, path, before, after) ? null : perm()),
    readGuard: (path, data) => (readAllowed(uid, path, data) ? null : perm()),
  });
  const writeLog: WriteLogEntry[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const db = { __fake: 'rulesFirestore' };

  const notify = (path: string) => listeners.get(path)?.forEach(f => queueMicrotask(f));
  const log = (e: WriteLogEntry) => { writeLog.push(e); };
  /** A switch that answers the call before it reaches the store: never, a planted failure, or offline. */
  const preflight = (on: 'read' | 'write'): 'hang' | Error | null => {
    if (hung) return 'hang';
    if (failure && (failure.on === 'any' || failure.on === on)) {
      const f = failure;
      failure = null;
      return err(f.code, `rulesFirestore: planted ${f.code}`);
    }
    return on === 'write' && offline ? unavailable() : null;
  };

  // ── Writes, applied (switches already checked) ────────────────────────────────────────────────────────────
  const kindAt = (path: string): WriteKind => (fs.docs.has(path) ? 'update' : 'create');
  const applySet = (ref: Ref, data: Doc, options?: { mergeFields?: (string | FakeFieldPath)[]; merge?: boolean }) =>
    fs.setDoc(ref, resolveTransforms(data, fs.docs.get(ref.path), [], Date.now()) as Doc, options);
  const applyUpdate = (ref: Ref, data: Doc) => {
    if (!fs.docs.has(ref.path)) return Promise.reject(err('not-found', `No document to update: ${ref.path}`));
    const { nested, mask } = dottedToMask(data);
    return fs.setDoc(ref, resolveTransforms(nested, fs.docs.get(ref.path), [], Date.now()) as Doc, { mergeFields: mask });
  };
  const applyDelete = (ref: Ref) => {
    if (!writeAllowed(uid, ref.path, fs.docs.get(ref.path) ?? null, null)) return Promise.reject(perm());
    fs.docs.delete(ref.path);
    return Promise.resolve();
  };

  /** One write through a public call: switches, then the store, logged either way. */
  async function write(via: WriteVia, ref: Ref, kind: WriteKind, data: unknown, run: () => Promise<void>): Promise<void> {
    const pre = preflight('write');
    if (pre === 'hang') { log({ path: ref.path, kind, via, uid, outcome: 'hung', data }); return never(); }
    try {
      if (pre) throw pre;
      await run();
    } catch (e) {
      log({ path: ref.path, kind, via, uid, outcome: outcomeOf(e), code: (e as { code?: string }).code, data });
      throw e;
    }
    log({ path: ref.path, kind, via, uid, outcome: 'ok', data });
    notify(ref.path);
  }

  // ── Reads ─────────────────────────────────────────────────────────────────────────────────────────────────
  const withId = <S extends object>(snap: S, path: string) =>
    ({ ...snap, id: splitPath(path).id, metadata: { ...(snap as { metadata?: object }).metadata, hasPendingWrites: false } });
  async function read<T>(on: () => Promise<T>): Promise<T> {
    const pre = preflight('read');
    if (pre === 'hang') return never();
    if (pre) throw pre;
    return on();
  }
  const getDoc = (ref: Ref) => read(async () => withId(await fs.getDoc(ref), ref.path));
  const getDocFromServer = (ref: Ref) => read(async () => withId(await fs.getDocFromServer(ref), ref.path));
  const listGate = (q: Q) => {
    if (!q.w) throw new Error('rulesFirestore: a query without a where() is not modelled');
    if (!listAllowed(uid, q.col, q.w.field)) throw perm();
    return q as Q & { w: Where };
  };
  const getDocs = (q: Q) => read(async () => fs.getDocs(listGate(q)));
  const getDocsFromServer = (q: Q) => read(async () => fs.getDocsFromServer(listGate(q)));

  // ── Transactions ──────────────────────────────────────────────────────────────────────────────────────────
  type Pending = { ref: Ref; kind: WriteKind; data?: unknown; run: () => Promise<void> };
  async function runTransaction<T>(_db: unknown, fn: (tx: unknown) => Promise<T>): Promise<T> {
    const pre = preflight('write');
    if (pre === 'hang') return never();
    if (pre) throw pre;
    const pending: Pending[] = [];
    const tx = {
      get: (ref: Ref) => getDoc(ref),
      set(ref: Ref, data: Doc, options?: { mergeFields?: (string | FakeFieldPath)[]; merge?: boolean }) {
        pending.push({ ref, kind: kindAt(ref.path), data, run: () => applySet(ref, data, options) });
        return tx;
      },
      update(ref: Ref, data: Doc) {
        pending.push({ ref, kind: 'update', data, run: () => applyUpdate(ref, data) });
        return tx;
      },
      delete(ref: Ref) {
        pending.push({ ref, kind: 'delete', run: () => applyDelete(ref) });
        return tx;
      },
    };
    const result = await fn(tx);
    await commit(pending);
    return result;
  }
  /** Applies a transaction's writes in order; a refused one restores every document the transaction touched. */
  async function commit(pending: Pending[]): Promise<void> {
    const saved = new Map<string, Doc | undefined>();
    for (const p of pending) if (!saved.has(p.ref.path)) saved.set(p.ref.path, structuredClone(fs.docs.get(p.ref.path)));
    const txLog = (p: Pending, outcome: Outcome, code?: string) =>
      log({ path: p.ref.path, kind: p.kind, via: 'transaction', uid, outcome, code, data: p.data });
    for (const [i, p] of pending.entries()) {
      try {
        await p.run();
      } catch (e) {
        saved.forEach((d, path) => (d === undefined ? fs.docs.delete(path) : fs.docs.set(path, d)));
        pending.slice(0, i).forEach(q => txLog(q, 'failed', 'aborted'));
        txLog(p, outcomeOf(e), (e as { code?: string }).code);
        throw e;
      }
    }
    pending.forEach(p => { txLog(p, 'ok'); notify(p.ref.path); });
  }

  // ── Listeners (documents only) ────────────────────────────────────────────────────────────────────────────
  const listenCtx = { fs, listeners, uid: () => uid, hung: () => hung };
  const onSnapshot = (ref: Ref, onNext: (snap: unknown) => void, onError?: (e: unknown) => void) =>
    listenTo(listenCtx, ref, onNext, onError);

  const module = {
    doc: (_db: unknown, ...segs: string[]): Ref => ({ path: segs.join('/'), id: segs[segs.length - 1] }),
    collection: (_db: unknown, ...segs: string[]) => ({ col: segs.join('/') }),
    where: (field: string, op: string, value: unknown) => ({ field, op, value }),
    orderBy: (field: string, dir?: string) => ({ orderBy: field, dir }),
    limit: (n: number) => ({ limit: n }),
    query: (c: { col: string }, ...cs: unknown[]): Q =>
      ({ ...c, w: cs.find((x): x is Where => isMap(x) && 'field' in x && 'op' in x) }),
    getDoc, getDocFromServer, getDocs, getDocsFromServer,
    setDoc: (ref: Ref, data: Doc, options?: { mergeFields?: (string | FakeFieldPath)[]; merge?: boolean }) =>
      write('setDoc', ref, kindAt(ref.path), data, () => applySet(ref, data, options)),
    updateDoc: (ref: Ref, data: Doc) => write('updateDoc', ref, 'update', data, () => applyUpdate(ref, data)),
    deleteDoc: (ref: Ref) => write('deleteDoc', ref, 'delete', undefined, () => applyDelete(ref)),
    runTransaction,
    onSnapshot,
    deleteField: fs.deleteField,
    arrayUnion: (...elements: unknown[]) => new ArrayUnion(elements),
    serverTimestamp: () => new ServerTimestamp(),
    FieldPath: FakeFieldPath,
    initializeFirestore: () => db,
    getFirestore: () => db,
    memoryLocalCache: () => ({}),
    terminate: async () => { terminated++; },
  };

  return {
    module,
    db,
    /** The underlying masked-write fixture: `fs.docs` is the stored data, `fs.reads` the read count. */
    fs,
    docs: fs.docs,
    writeLog,
    /** Every write attempt at `path`, in order. */
    writesTo: (path: string) => writeLog.filter(e => e.path === path),
    /** The signed-in uid the rules see (null: signed out). */
    setAuth(next: string | null) { uid = next; },
    get uid() { return uid; },
    setOffline(v: boolean) { offline = v; fs.setOffline(v); },
    /** Every call from now on never settles (true), or settles again (false: calls already hung stay hung). */
    hang(v = true) { hung = v; },
    /** The next call (of the kind given) rejects with `code`. */
    failNext(code: string, on: 'read' | 'write' | 'any' = 'any') { failure = { code, on }; },
    get terminated() { return terminated; },
    /** Seeds a document as the server holds it, bypassing the rules. */
    seed(path: string, data: Doc) { fs.docs.set(path, structuredClone(data)); },
    reset() {
      fs.reset();
      writeLog.length = 0;
      listeners.clear();
      uid = null; offline = false; hung = false; failure = null; terminated = 0;
    },
  };
}

export type RulesFirestore = ReturnType<typeof createRulesFirestore>;

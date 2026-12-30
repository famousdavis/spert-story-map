// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Product, ChangeLogEntry, StorageDriver } from '../types';

/**
 * Firestore-backed storage driver.
 *
 * Collections:
 *   spertstorymap_projects/{productId}  — full product doc + owner/members
 *   spertstorymap_profiles/{uid}        — user profile
 *   spertstorymap_settings/{uid}        — per-user preferences
 */

import {
  doc, getDoc, setDoc, deleteDoc, getDocs, getDocsFromServer, updateDoc,
  collection, query, where,
  onSnapshot, FieldPath,
  deleteField, runTransaction, arrayUnion,
} from 'firebase/firestore';
import { getDb } from './firebase';
import type { DocumentReference, Firestore, Transaction } from 'firebase/firestore';
import { migrateToV2 } from './storage';
import { sanitizeForFirestore } from './firestoreUtils';
import { stripTransient } from './productStrip';
import { projectsMembersQuery } from './projectsMembersQuery';
import { addEntry, applyEntries, buildMaskedWrite, type PrefEntry } from './prefEntries';
import { callRevokeInvite, callResendInvite } from './callables';
import { setDebounceFlusher, setPendingPeek, trackWrite } from '../account/writeRegistry';
import { sessionGeneration } from '../account/sessionEnd';

/**
 * The CURRENT Firestore instance (`getDb()`, read at every call: v0.62.0 replaces it at a sign-out),
 * narrowed from `Firestore | null`: firebase.ts skips initialisation when the env vars are absent.
 * The cloud driver is only constructed once Firebase is configured.
 */
function currentInstance(): Firestore {
  const db = getDb();
  if (!db) throw new Error('Cloud storage unavailable. Please try again.');
  return db;
}
import type { PendingInvite } from '../types';
import type { CloudRow } from './uploadRecognition';

/** A product document as the members query returned it, unchecked (the per-account phase reads these). */
export type ListRow = CloudRow;
import { PROJECTS_COL, SETTINGS_COL } from './firestoreCollections';
import { runObserver } from './validatorObserverRegistry';
import { guardCloudProduct } from './cloudLoadGuard';
import { dismissGuardedLoad, reportGuardedLoad } from './cloudLoadNotices';
import { normalizeUpdatedAt } from './updated-at';
import {
  CollaboratorRefusal, NOT_A_MEMBER, ONLY_OWNER_CHANGES_ROLES, PRODUCT_NOT_FOUND,
  LEAVE_IS_OWNER, LEAVE_NOT_A_MEMBER,
} from './collaboratorRefusal';

/** Remove Firestore-only fields from product data. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Firestore document data is heterogeneous; strict typing would be false safety
export function stripFirestoreFields(data: any): any {
  if (!data) return data;
  const { owner: _owner, members: _members, ...product } = data;
  return product;
}

/**
 * Per-product set of changelog-entry signatures already known to the server.
 * Used to compute the delta of new entries to push via arrayUnion. Without
 * this, every save would push the entire log array on top of itself, and
 * Firestore's arrayUnion dedupe (structural equality) would silently drop
 * everything but the first occurrence of each entry — yielding partial
 * truncation as the log grows.
 *
 * ⚠️ `uid` is left OUT, on purpose (v0.59.2, deletion residuals S2). An account deletion rewrites
 * the person's id in each entry to `[deleted-user]` and keeps every other field, `seq` included.
 * With `uid` in the signature, an entry held from before that rewrite (the undo and redo stacks, a
 * save still waiting out its debounce) no longer matched the server's and was sent again, which put
 * the deleted id back. Nothing is lost by leaving it out: every entry a save sends was just made by
 * `appendChangeLogEntry`, so it carries a fresh random `seq` and cannot match an older one. An entry
 * with no `seq` (a `create`, or one from before v0.33.0) is never in a delta: it arrives with a
 * load, a create or a replace, each of which resets the baseline.
 */
function entrySig(entry: ChangeLogEntry): string {
  return [
    entry.t,
    entry.op,
    entry.entity ?? '',
    entry.id ?? '',
    entry.source ?? '',
    entry.seq ?? '',
  ].join('|');
}

/**
 * Keys no routine save writes. `owner` and `members` belong to create and replace,
 * `createdAt` and `_originRef` are provenance, and `_changeLog` only ever grows,
 * through the arrayUnion in doSaveProduct.
 */
const NEVER_SAVED = new Set(['owner', 'members', 'createdAt', '_originRef', '_changeLog']);

/**
 * The shape-guard rules on those keys, which raise no notice from a cloud read. The
 * notice says a change will drop what was left out. No save touches these two, so that
 * is false here and the notice could never clear: at v0.53.25 it came back on every
 * open, and after every dismiss. Saying nothing loses nothing: every read filters
 * them, the log keeps its real entries, and the one reader of `createdAt` takes
 * `|| now`.
 *
 * ⚠️ NO SAVE REPAIRS THESE, ON PURPOSE. No write may be able to truncate the log. And
 * `createdAt` is provenance: a save runs because someone edited something else and has
 * nothing to put in its place, so a date it removed would go with nobody having asked.
 * Replacing a project is different. The user has asked for the whole document to be
 * rewritten, and the file may hold a good date, so a bad one goes there and only there
 * (see `replaceProduct`). Up to v0.53.26 this comment also said a save must not delete
 * it because `replaceProduct` threw with no date on either side. It no longer throws.
 * That was never the only reason, and the rule stands.
 */
const RULES_NO_SAVE_CLEARS = new Set(['product.createdAt', '_changeLog']);

/**
 * The account driver of `uid`, for the account session numbered `session` (the current one unless given). It stops
 * when that session ends: from then on it starts no write, makes no second step of one, and gives no answers
 * (`stopWithSession`). What was already handed to Firestore can still be made. A new session gets a new driver.
 */
export function createFirestoreDriver(uid: string, session: number = sessionGeneration()): StorageDriver {
  const ended = () => sessionGeneration() !== session;
  /**
   * The current instance, for a driver whose session lasts. ⚠️ Every Firestore call and every timer of this driver takes
   * its instance here, before it registers a write. A transaction compares again after its read (`readInSession`).
   */
  function requireDb(): Firestore {
    if (ended()) throw new Error('This account session has ended.');
    return currentInstance();
  }
  /**
   * A transaction's read. ⚠️ Every callback reads through this, never through `tx.get`: the session can end while the
   * read is out, and then nothing is written. Firestore runs a callback again after a conflict, so the compare belongs
   * to each read. A plain Error, which Firestore does not try again.
   */
  async function readInSession(tx: Transaction, ref: DocumentReference) {
    const snap = await tx.get(ref);
    if (ended()) throw new Error('This account session has ended.');
    return snap;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- subscribers may receive heterogeneous error shapes
  const saveErrorSubs = new Set<(error: any) => void>();
  const productSavedSubs = new Set<(productId: string, updatedAt: string) => void>();
  let productTimer: ReturnType<typeof setTimeout> | null = null;
  let productPending: Product | null = null;
  /**
   * Products whose Leave write is out (v0.60.3), each with the listener errors held meanwhile.
   * While a product is here its debounced save is HELD, not written: a flush skips it and its
   * changelog `arrayUnion` is not sent (and the baseline does not move). A Leave that succeeds
   * discards both; a refused one releases the save and replays the errors, so nothing local is lost.
   * The open product's own listener reports `permission-denied` as the Leave lands; holding it is
   * what keeps `useProduct` from sending the person to the "no longer have access" banner.
   */
  const leaving = new Map<string, Array<() => void>>();
  /** The debounced product save. A save held for a Leave returns here without writing. */
  function armProductTimer(): void {
    if (productTimer) clearTimeout(productTimer);
    productTimer = setTimeout(() => {
      productTimer = null;
      const p = productPending;
      if (!p || leaving.has(p.id)) return;
      productPending = null;
      doSaveProduct(p);
    }, 200);
  }
  let prefsTimer: ReturnType<typeof setTimeout> | null = null;
  /** Settings entries not yet handed to a write (v0.55.14): see prefEntries.ts. */
  let prefsPending: PrefEntry[] = [];
  /**
   * Settings entries handed to a `setDoc` that has not settled. A read issued just before the
   * hand-off can return just after it without them (the SDK computes the snapshot first and
   * delivers it later), so a read overlays these as well. Removed when the write settles, whether
   * it resolves or rejects.
   */
  const prefsInFlight = new Set<PrefEntry[]>();

  // Active onSnapshot unsubscribers (audit L3), each with its product id. Tracked centrally so
  // the sign-out steps can detach all listeners before credential revocation, and a Leave can detach
  // the left product's (v0.60.3).
  const activeListeners = new Map<() => void, string>();

  // Per-product changelog baseline: signatures of entries the server is
  // known to already have. doSaveProduct sends only the delta via
  // arrayUnion; baseline is reset whenever the driver re-syncs from the
  // server (loadProduct, onProductChange echo, createProduct,
  // replaceProduct). Closure-scoped per driver instance so swapping users
  // wipes the map.
  const changeLogBaseline = new Map<string, Set<string>>();

  /**
   * The raw rows of the last successful list read (v0.62.0, C-22): the per-account phase reads these, so one server
   * read feeds both the list and the phase. Null until a list read succeeds; a failed read leaves the previous rows.
   */
  let lastRows: ListRow[] | null = null;

  function getNewChangeLogEntries(productId: string, log: ChangeLogEntry[]): ChangeLogEntry[] {
    const baseline = changeLogBaseline.get(productId) ?? new Set<string>();
    return log.filter(e => !baseline.has(entrySig(e)));
  }

  function advanceBaseline(productId: string, newEntries: ChangeLogEntry[]): void {
    const cur = changeLogBaseline.get(productId) ?? new Set<string>();
    const upd = new Set(cur);
    newEntries.forEach(e => upd.add(entrySig(e)));
    changeLogBaseline.set(productId, upd);
  }

  function resetChangeLogBaseline(productId: string, log: ChangeLogEntry[]): void {
    changeLogBaseline.set(productId, new Set(log.map(entrySig)));
  }

  // Per-product keys the shape guard removed on the last read. `mergeFields` can name
  // only what the payload holds, so a save that leaves a key out leaves it in the
  // document for good. doSaveProduct names these with deleteField(), which the rules
  // allow an editor as well as the owner, because all of them are allowlisted.
  // ⚠️ Only ever set from a read. Never derive it from "absent in memory": that is what
  // an older project looks like, and it would delete a card order another editor
  // had just stored.
  const repairsDue = new Map<string, string[]>();

  /** The shape guard at all three read seams. Mutates `product`; see `cloudLoadGuard.ts`. */
  function guardRead(product: Product, notify: boolean): void {
    const keys = Object.keys(product);
    const rules = guardCloudProduct(product);
    const removed = keys.filter(k => !(k in product) && !NEVER_SAVED.has(k));
    if (removed.length > 0) repairsDue.set(product.id, removed);
    else repairsDue.delete(product.id);
    reportGuardedLoad(product.id, rules, notify && rules.some(r => !RULES_NO_SAVE_CLEARS.has(r)));
  }

  function handleWriteError(e: unknown): void {
    console.error('Firestore write error:', e instanceof Error ? e.message : 'Unknown error');
    for (const cb of saveErrorSubs) {
      try { cb(e); } catch (err) { console.error('onSaveError subscriber threw:', err); }
    }
  }

  function reportProductSaved(productId: string, updatedAt: string): void {
    if (ended()) return;
    for (const cb of productSavedSubs) {
      try { cb(productId, updatedAt); } catch (err) { console.error('onProductSaved subscriber threw:', err); }
    }
  }

  /**
   * Save a product to Firestore.
   *
   * Two-write sequence:
   *   1. setDoc with mergeFields — overwrites whitelisted fields only.
   *      `_changeLog` is excluded from mergeFields so a smaller local log
   *      doesn't truncate the server's history (would happen on every echo
   *      that arrives before the local log catches up).
   *   2. updateDoc with arrayUnion(...newEntries) — appends only entries
   *      the server doesn't already have, tracked via changeLogBaseline.
   *      arrayUnion is atomic on the array field and dedupes by structural
   *      equality; the `seq` nonce in each entry guarantees uniqueness for
   *      same-second bulk-delete writes.
   *
   * Non-atomicity: if setDoc succeeds and the subsequent updateDoc fails,
   * the changelog entry isn't sent. The baseline isn't advanced for failed
   * writes, so the entry is retried on the next save (the user makes any
   * other change). Acceptable for a best-effort audit trail.
   *
   * A key the shape guard removed on the last read goes as deleteField() in the same
   * setDoc, so what the notice calls left out really goes at this save. A key
   * rewritten since that read, such as by the first card drag, is saved instead.
   *
   * Side-write fields stripped: id (URL-encoded into the doc ref),
   * _owner/_members (Firestore-only, set by createProduct/replaceProduct
   * — never by editor saves), _storageRef/_exportedBy/_exportedById
   * (export-time-only fields that would leak attribution into Firestore).
   */
  async function doSaveProduct(product: Product): Promise<void> {
    try {
      const ref = doc(requireDb(), PROJECTS_COL, product.id);
      const {
        id: _id,
        // Cloud-only / export-only fields that must never be written by a
        // routine save. owner/_owner and members/_members are owned by
        // createProduct + replaceProduct exclusively.
        owner: _o0, members: _m0,
        _storageRef: _sr, _exportedBy: _eb, _exportedById: _ebi,
        // Excluded from mergeFields below so the server's _changeLog isn't
        // truncated by a smaller local copy; sent via arrayUnion instead.
        _changeLog: _cl,
        ...rest
      } = product as Product & {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw doc may have stripped/sentinel shapes
        _owner?: any;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        _members?: any;
      };
      // _owner / _members are alias fields re-attached by onProductChange
      // for in-memory state; they alias the canonical owner/members from
      // the raw doc and must also be stripped before write.
      const restNoAliases: Record<string, unknown> = { ...rest };
      delete restNoAliases._owner;
      delete restNoAliases._members;

      const sanitized = sanitizeForFirestore(restNoAliases);
      const repairs = (repairsDue.get(product.id) ?? []).filter(k => !(k in sanitized));
      // mergeFields whitelist — every key from sanitized except canonical
      // owner/members (which never appear here anyway because they were
      // destructured out), plus updatedAt. _changeLog is intentionally
      // excluded; the updateDoc(arrayUnion) call below appends only the
      // new entries so the server's history is monotonic.
      const mergeFields = [
        ...Object.keys(sanitized).filter(k => !NEVER_SAVED.has(k)),
        ...repairs,
        'updatedAt',
      ];
      const updatedAt = new Date().toISOString();
      // Changelog delta — only entries new to the server. ⚠️ Worked out BEFORE the write below
      // (v0.56.2, O52): a replace that lands while this write is on its way resets the baseline
      // to the file's log, and a delta taken after it then sent every entry the replace removed.
      const newEntries = getNewChangeLogEntries(product.id, product._changeLog ?? []);
      // Every write is reported to the account's write registry (v0.62.0, K8), with the product it sends: a
      // sign-out flushes it and can hold what did not land. This catch still reports a failure as before.
      await trackWrite({ kind: 'product', productId: product.id, payload: product }, setDoc(ref, {
        ...sanitized,
        ...Object.fromEntries(repairs.map(k => [k, deleteField()])),
        updatedAt,
      }, { mergeFields }));
      repairsDue.delete(product.id);
      // Here, and not after the changelog write below: the project has saved, and
      // `updatedAt` is now what a colleague and a reload will read.
      reportProductSaved(product.id, updatedAt);

      // Not while the product's Leave is out: it could land after the Leave and be refused. The
      // baseline stays where it is, so a refused Leave re-sends these at the next save. Nor once the session has
      // ended: `ref` is of the instance this save began on.
      if (newEntries.length > 0 && !leaving.has(product.id) && !ended()) {
        await trackWrite(
          { kind: 'product', productId: product.id, payload: product },
          updateDoc(ref, { _changeLog: arrayUnion(...newEntries) }),
        );
        advanceBaseline(product.id, newEntries);
      }
    } catch (e) {
      handleWriteError(e);
    }
  }

  /**
   * A read as this tab will see it once its own entries are written (R-4): the entries in flight,
   * oldest first, then the pending ones, taken when the read returns.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Firestore document data is heterogeneous; strict typing would be false safety
  function withPendingPrefs(data: any) {
    const own = [...[...prefsInFlight].flat(), ...prefsPending];
    return own.length > 0 ? applyEntries(data, own) : data;
  }

  /**
   * ONE masked write of the accumulated entries: only the named fields change, so a setting written
   * elsewhere since this tab read is kept. No read first. `setDoc` with `mergeFields` creates a
   * missing document; a `FieldPath` per entry, never a dotted string (a product id may hold a dot).
   */
  async function doSavePrefs(entries: PrefEntry[]): Promise<void> {
    prefsInFlight.add(entries);
    try {
      const ref = doc(requireDb(), SETTINGS_COL, uid);
      const { data, fields } = buildMaskedWrite(entries, sanitizeForFirestore, deleteField, segs => new FieldPath(...segs));
      await trackWrite({ kind: 'settings' }, setDoc(ref, data, { mergeFields: fields }));
    } catch (e) {
      handleWriteError(e);
    } finally {
      prefsInFlight.delete(entries);
    }
  }

  const driver: StorageDriver & { lastListRows(): ListRow[] | null } = {
    mode: 'cloud',

    /**
     * Load all projects the user has access to.
     * Uses a server-side where() filter on the members map to avoid
     * fetching every project in the collection (security + cost fix).
     * Returns full product data with _owner/_members metadata attached.
     *
     * FROM THE SERVER (v0.62.0, K7): the memory cache would answer offline with whatever it holds, so a signed-in
     * list could show empty or partial. A failure THROWS (the page shows "couldn't reach your account"), never an
     * empty list. This client's own writes still in flight are included (R7 M1). The raw rows are kept for the
     * per-account phase (`lastListRows`).
     */
    async loadProductIndex() {
      // ⚠️ The members query is a security boundary pinned by landing's rules tests: see
      // projectsMembersQuery.ts before changing it.
      const q = projectsMembersQuery(requireDb(), uid);
      const snap = await getDocsFromServer(q);
      const rows: ListRow[] = [];
      snap.forEach(docSnap => { rows.push({ id: docSnap.id, data: docSnap.data() }); });
      lastRows = rows;
      const products: Product[] = [];
      snap.forEach(docSnap => {
        // ⚠️ One malformed project must not take the whole list down with it. The
        // shape guard below makes this unreachable by construction; the catch is
        // the containment behind it (W4 G7), and it skips only the one project.
        try {
          const data = docSnap.data();
          // Brief 10 §3d: `data` is an independent pre-migration source — the object
          // literal below is a fresh shallow spread, so `migrateToV2` mutating the
          // product cannot reach this read.
          const rawSchemaVersion = data.schemaVersion;
          const product = migrateToV2(stripFirestoreFields({ id: docSnap.id, ...data }));
          // ⚠️ OBSERVE HERE, BEFORE THE _owner/_members RE-ATTACH BELOW — never at the
          // `return`. PRODUCT_FIELDS (validateProduct.ts:112-120) omits both fields
          // deliberately (:121-125 calls them authorisation state), so the strip loop
          // at :615-619 deletes them; observing after the re-attach would report two
          // spurious `repaired` paths on every single cloud observation.
          runObserver(product, { rawSchemaVersion });
          // ⚠️ Shape guard AFTER the observer (which must keep reporting what the
          // stored document contains) and BEFORE the _owner/_members re-attach.
          // Shape only, never validateProduct — see cloudLoadGuard.ts. No notice
          // from the list: opening the project runs the guard again and raises it.
          guardRead(product, false);
          // Normalize AFTER the observer, deliberately: the observer reports what the
          // stored document actually contains, and normalizing first would hide a
          // degraded `updatedAt` from it. `normalizeUpdatedAt` returns `undefined` for
          // any shape with no recoverable instant, which is why `Product.updatedAt` is
          // optional — the render sites branch on it and print an em dash rather than
          // substituting today. See `lib/updated-at.ts`.
          product.updatedAt = normalizeUpdatedAt(product.updatedAt);
          // Re-attach owner/members from the raw doc — stripFirestoreFields
          // removed them. Use `?? null` so the field shape is stable for the
          // UI's strict-equality ownership checks. (Lessons 38, 49.)
          product._owner = data.owner ?? null;
          product._members = data.members;
          // Seed the baseline so the first save after a list-page load doesn't
          // re-send every entry (and so arrayUnion isn't asked to dedupe the
          // entire history).
          resetChangeLogBaseline(product.id, product._changeLog ?? []);
          products.push(product);
        } catch (e) {
          console.warn('[cloud-load-guard] project skipped:', docSnap.id, e instanceof Error ? e.name : 'Error');
        }
      });
      return products;
    },

    /**
     * One product, or null when it does not exist. A failed read REJECTS with the SDK's error untouched, so a caller
     * tells "couldn't reach your account" (`isUnavailableError`, firestoreErrors.ts: offline and not cached) from a
     * refusal (`permission-denied`: a product that is gone or not shared with this person) by its `code` (v0.62.0, C7).
     */
    async loadProduct(id) {
      const ref = doc(requireDb(), PROJECTS_COL, id);
      const snap = await getDoc(ref);
      if (!snap.exists()) return null;
      const data = snap.data();
      const rawSchemaVersion = data.schemaVersion;
      const product = migrateToV2(stripFirestoreFields({ id: snap.id, ...data }));
      // ⚠️ Observe BEFORE the _owner/_members re-attach below, not at the `return`
      // on the line after it — see the note at loadProductIndex.
      runObserver(product, { rawSchemaVersion });
      // Shape guard after the observer, before the re-attach — see loadProductIndex.
      guardRead(product, true);
      // Normalize after the observer — see the note at loadProductIndex.
      product.updatedAt = normalizeUpdatedAt(product.updatedAt);
      // Seed _owner/_members on cold load too — without these the Share UI
      // and ownership-gated affordances would briefly render in their
      // "no access" state until the first onProductChange snapshot arrives.
      product._owner = data.owner ?? null;
      product._members = data.members ?? {};
      // Reset the changelog baseline so the first save after a cold load
      // sends only entries the user adds post-load (Option B — encapsulated
      // inside the driver so useProduct doesn't need to know about it).
      resetChangeLogBaseline(id, product._changeLog ?? []);
      return product;
    },

    /**
     * Create a new product with ownership.
     * Only place where owner/members are set — used by ProductList.handleCreate
     * and ProductList.handleDuplicate.
     *
     * Default: best-effort (errors caught via handleWriteError → onSaveError banner).
     * options.throwOnError: rethrows for callers that need to correlate failures with
     *                       specific products (the import pipeline).
     */
    async createProduct(product, options?: { throwOnError?: boolean }) {
      if (!getDb()) {
        const err = new Error('Cloud storage unavailable. Please try again.');
        if (options?.throwOnError) throw err;
        handleWriteError(err);
        return;
      }
      // Drop any pending debounced save for this product before the create —
      // a trailing setDoc after the explicit create would either overwrite the
      // newly-set owner/members or race the import pipeline's per-product
      // outcome reporting.
      if (productTimer) { clearTimeout(productTimer); productTimer = null; }
      productPending = null;
      try {
        const ref = doc(requireDb(), PROJECTS_COL, product.id);
        // stripTransient (productStrip.ts) removes `id`, the in-memory `_owner`/`_members` aliases (re-attached on
        // read; a cloud-mode Duplicate spreads the loaded product wholesale, so before v0.53.7 every cloud Duplicate
        // persisted both, which made the new document permanently un-replaceable by import, since an unmerged
        // replace omitting a stored key is a REMOVAL and `allow update`'s hasOnly() denies it), the three
        // export-time attribution fields, and any carried `owner`/`members`, which are set below.
        // ⚠️ It does NOT remove `_changeLog`, and must not: that is doSaveProduct's strip, not this one. `_changeLog`
        // is written for real at create, and resetChangeLogBaseline() below then records those entries as
        // already-on-server, so stripping it would drop the create-time provenance entry from the document AND stop
        // arrayUnion ever re-sending it, with no test in this repo able to see the loss.
        const data = sanitizeForFirestore(stripTransient(product));
        await trackWrite({ kind: 'product', productId: product.id, payload: product }, setDoc(ref, {
          ...data,
          owner: uid,
          members: { [uid]: 'owner' },
          updatedAt: new Date().toISOString(),
        }));
        // Seed the baseline with the create-time changelog so future saves
        // send only the delta — without this, the first updateProduct after
        // a create would push the entire log via arrayUnion.
        resetChangeLogBaseline(product.id, product._changeLog ?? []);
      } catch (e) {
        if (options?.throwOnError) throw e;
        handleWriteError(e);
      }
    },

    /** Debounced save (200ms). Never sets owner/members. */
    saveProduct(product: Product) {
      productPending = product;
      armProductTimer();
      return Promise.resolve();
    },

    /** Immediate save. Never sets owner/members. */
    async saveProductImmediate(product: Product) {
      if (productTimer) {
        clearTimeout(productTimer);
        productTimer = null;
        productPending = null;
      }
      await doSaveProduct(product);
    },

    /**
     * Full content replace for import. Uses runTransaction to eliminate the prior
     * getDoc+setDoc lost-write race.
     *
     * Preserved from existing doc:
     *   owner, members — collaborator permissions (Firestore-only)
     *   createdAt      — original creation timestamp, when stored as a string. Any
     *                    other stored value gives way to the file's date, or goes if
     *                    the file has none. No date on either side leaves no key.
     *   _originRef     — workspace provenance fingerprint (academic integrity)
     *   _owner,        — alias junk persisted by pre-v0.53.7 cloud Duplicate.
     *   _members         Carried forward ONLY when already stored, never
     *                    introduced. The unmerged tx.set makes an omission a
     *                    removal, and `allow update`'s hasOnly() denies that.
     *
     * Clears the could-not-be-read notice once the transaction has committed, and
     * leaves it if the transaction fails.
     *
     * Errors propagate to applyImport's per-write try/catch and surface in the
     * import done banner (outcome.errors). NOT routed through handleWriteError.
     */
    async replaceProduct(product: Product) {
      if (!getDb()) throw new Error('Cloud storage unavailable. Please try again.');
      if (productTimer) {
        clearTimeout(productTimer);
        productTimer = null;
        productPending = null;
      }
      const ref = doc(requireDb(), PROJECTS_COL, product.id);
      const { id: _id, ...rest } = product;
      const data = sanitizeForFirestore(rest);
      await trackWrite({ kind: 'product', productId: product.id, payload: product }, runTransaction(requireDb(), async (tx) => {
        const snap = await readInSession(tx, ref);
        const existing = snap.exists() ? snap.data() : {};
        tx.set(ref, {
          ...data,
          owner: existing.owner ?? uid,
          members: existing.members ?? { [uid]: 'owner' },
          // ⚠️ A STORED STRING WINS, AND NOTHING ELSE STORED DOES. `...data` already holds
          // the file's date or no key at all, because validateProduct removes anything
          // but a string and both callers take their product from it. So any other
          // stored value gives way to the file's date, or goes if the file has none:
          // the shape guard has hidden it from every read, and the local replace does
          // the same. An omitted key is a removal, which the rules allow here because
          // `createdAt` is allowlisted (owner and editor, measured on the emulator).
          // Never `??`: with no date on either side it is `undefined`, and the write
          // throws, which is what stopped a project being imported back over itself.
          // A date is never made up.
          ...(typeof existing.createdAt === 'string' ? { createdAt: existing.createdAt } : {}),
          // This `??` is safe only because importProductFromJSON gives every file a
          // `_originRef`, and both callers take their product from it. A caller that
          // skipped it, with none stored either, would throw.
          _originRef: (existing._originRef as string | undefined) ?? data._originRef,
          // ⚠️ CARRY FORWARD — do NOT strip, and do NOT copy the `??` idiom above.
          //
          // Why carry forward: this tx.set is UNMERGED, so omitting a key the
          // stored document already has is a REMOVAL, and a removal counts in
          // diff().affectedKeys() — which `allow update`'s hasOnly() then denies.
          // Documents created by a pre-v0.53.7 cloud Duplicate store _owner and
          // _members, so before this an import-replace onto one of them failed
          // with "Missing or insufficient permissions", and deleteField() was
          // denied too, leaving no way to repair them from the client. Those
          // documents are kept as-is (owner's ruling); this is what makes them
          // usable again.
          //
          // Why a conditional spread and not `existing._owner ?? data._owner`:
          // validateProduct drops both aliases, so data._owner is always absent
          // and that expression is `undefined` on a clean document. firebase.ts
          // does not set ignoreUndefinedProperties, so the write would throw
          // "Unsupported field value: undefined" on the COMMON path. Spreading
          // conditionally also keeps the promise never to INTRODUCE an alias the
          // document did not already carry.
          ...(existing._owner !== undefined ? { _owner: existing._owner } : {}),
          ...(existing._members !== undefined ? { _members: existing._members } : {}),
          updatedAt: new Date().toISOString(),
        });
      }));
      // Baseline reset AFTER transaction commits — the new server-side log
      // matches product._changeLog (replaceProduct overwrote the array),
      // so future saves should send only post-replace deltas.
      resetChangeLogBaseline(product.id, product._changeLog ?? []);
      repairsDue.delete(product.id);
      // Whatever the notice was about has just been replaced. Here, after the commit, and
      // never in the transaction: its callback has finished before a refused write fails.
      // ⚠️ Nothing orders this against the listener. If another client wrote to a damaged
      // document just before the commit, that snapshot can land after this line and raise
      // the notice again, and the clean snapshot behind it clears nothing. It then stays
      // until Dismiss or reload, which is what every replace did before this line.
      dismissGuardedLoad(product.id);
    },

    async deleteProduct(id: string) {
      // Drop any pending debounced save for this product before deleting —
      // otherwise the trailing setDoc would resurrect the just-deleted doc.
      if (productTimer) { clearTimeout(productTimer); productTimer = null; }
      productPending = null;
      // Also drop the baseline so a stale-baseline read after a re-create
      // doesn't suppress legitimate changelog entries.
      changeLogBaseline.delete(id);
      try {
        await trackWrite({ kind: 'delete', productId: id }, deleteDoc(doc(requireDb(), PROJECTS_COL, id)));
      } catch (e) {
        handleWriteError(e);
      }
    },

    async loadPreferences(options?: { throwOnError?: boolean }) {
      try {
        const ref = doc(requireDb(), SETTINGS_COL, uid);
        const snap = await getDoc(ref);
        return withPendingPrefs(snap.exists() ? snap.data() : {});
      } catch (e) {
        console.error('Failed to load cloud preferences:', e instanceof Error ? e.message : 'Unknown error');
        // v0.56.0 (R-6, R88): the Products page's order writers must tell a failure from an empty
        // document. Every other caller keeps the empty answer.
        if (options?.throwOnError) throw e;
        return withPendingPrefs({});
      }
    },

    /** Debounced save (200ms). */
    // async so the returned value matches StorageDriver's Promise<void>; the
    // write itself stays debounced and fire-and-forget, as before.
    async writePreferences(entries: readonly PrefEntry[]) {
      let next = prefsPending;
      for (const entry of entries) next = addEntry(next, entry);
      if (next.length === 0) return;
      prefsPending = next;
      if (prefsTimer) clearTimeout(prefsTimer);
      prefsTimer = setTimeout(() => {
        prefsTimer = null;
        const p = prefsPending;
        prefsPending = [];
        doSavePrefs(p);
      }, 200);
    },

    getWorkspaceId() {
      return uid;
    },

    /**
     * Flush both pending debounce timers.
     * Known limitation: beforeunload can't reliably await async Firestore
     * writes — the browser may kill the page before the promise resolves.
     * At most 200ms of typing could be lost on tab close.
     */
    flushPendingSaves() {
      // A save held for a Leave is not flushed: leaving the product's page flushes, and a write
      // after the Leave is refused.
      if (productTimer && productPending && !leaving.has(productPending.id)) {
        clearTimeout(productTimer);
        productTimer = null;
        const p = productPending;
        productPending = null;
        doSaveProduct(p);
      }
      if (prefsTimer && prefsPending.length > 0) {
        clearTimeout(prefsTimer);
        prefsTimer = null;
        const p = prefsPending;
        prefsPending = [];
        doSavePrefs(p);
      }
    },

    /**
     * Cancel both pending debounce timers WITHOUT writing.
     * Used by sign-out cleanup — a trailing write after credential
     * revocation produces PERMISSION_DENIED, and a trailing write
     * that races revocation may commit stale state to the user's
     * cloud doc after they believed they signed out.
     */
    cancelPendingSaves() {
      if (productTimer) {
        clearTimeout(productTimer);
        productTimer = null;
      }
      productPending = null;
      if (prefsTimer) {
        clearTimeout(prefsTimer);
        prefsTimer = null;
      }
      prefsPending = [];
    },

    /**
     * Subscribe to driver save errors. Multi-subscriber: ProductLayout and
     * ProductList both register independently. Returns an unsubscribe
     * function — call on effect cleanup so a re-render or unmount doesn't
     * leak a stale setSaveError callback that fires after the component
     * has gone away.
     */
    onSaveError(cb: (error: Error) => void) {
      saveErrorSubs.add(cb);
      return () => { saveErrorSubs.delete(cb); };
    },

    /**
     * Subscribe to a client's own landed saves. `onProductChange` never reports
     * them: see the note there. Same shape as `onSaveError`, and the same rule for
     * the caller: unsubscribe on effect cleanup.
     */
    onProductSaved(cb: (productId: string, updatedAt: string) => void) {
      productSavedSubs.add(cb);
      return () => { productSavedSubs.delete(cb); };
    },

    /**
     * Subscribe to real-time changes for a product.
     *
     * ⚠️ A CLIENT NEVER HEARS ITS OWN SAVE HERE, AND THAT IS WHAT KEEPS ITS EDITS. The
     * local write fires with `hasPendingWrites`, which is skipped below, and the ack is
     * a metadata-only change, which `onSnapshot` does not deliver. A transaction is not
     * a local write, so a replace does arrive. Until v0.52.7 a save did too, by accident:
     * `updatedAt` was a `serverTimestamp()`, so the ack changed the data.
     * Never turn on `includeMetadataChanges`, and never put a server timestamp in a save:
     * either makes every own save a wholesale replacement of the product. An edit made
     * before the ack then goes from memory, and the next save takes it out of the
     * document (real SDK, emulator: 20 of 20 rounds each way, 0 of 20 as it stands).
     * `onProductSaved` is how the app hears its own save.
     *
     * stripFirestoreFields removes `owner`/`members` from the parsed product;
     * we re-attach BOTH `_owner` AND `_members` from the raw doc so per-project
     * listener echoes don't blank the field set by the initial loadProductIndex.
     * Without `_members`, the Sharing UI's "is this user the owner / an editor
     * / a viewer" check fails on the first snapshot, hiding affordances.
     * (H1-B fix; Lesson 49 third strip site.)
     */
    onProductChange(
      id: string,
      cb: (product: Product) => void,
      onError?: (error: unknown) => void,
    ) {
      // Called from an effect, so it must not throw: once the session has ended, or with no instance, there is
      // nothing to listen to.
      if (ended() || !getDb()) return () => {};
      const ref = doc(requireDb(), PROJECTS_COL, id);
      const rawUnsubscribe = onSnapshot(
        ref,
        (snap) => {
          if (snap.metadata.hasPendingWrites) return;
          if (!snap.exists()) return;
          // A snapshot that cannot be read is skipped, never thrown into the SDK:
          // the previous state stays on screen. Unreachable by construction (the
          // shape guard below); this is the containment behind it.
          // Typed as migrateToV2's result, as the `const` this replaced was.
          let product: ReturnType<typeof migrateToV2>;
          try {
            const data = snap.data();
            const rawSchemaVersion = data.schemaVersion;
            product = migrateToV2(stripFirestoreFields({ id: snap.id, ...data }));
            // ⚠️ Observe BEFORE the _owner/_members re-attach — see loadProductIndex.
            // This site is behind the `hasPendingWrites` gate above, so the observer
            // only ever sees server-confirmed snapshots.
            runObserver(product, { rawSchemaVersion });
            // Shape guard after the observer, before the re-attach — see loadProductIndex.
            guardRead(product, true);
            // Normalize after the observer — see the note at loadProductIndex.
            product.updatedAt = normalizeUpdatedAt(product.updatedAt);
            product._owner = data.owner ?? null;
            product._members = (data.members as Record<string, string>) ?? {};
            // Re-sync the changelog baseline with the server's authoritative
            // copy so the next save's arrayUnion delta is correct.
            resetChangeLogBaseline(id, product._changeLog ?? []);
          } catch (e) {
            console.warn('[cloud-load-guard] snapshot skipped:', id, e instanceof Error ? e.name : 'Error');
            return;
          }
          cb(product);
        },
        (error) => {
          console.error('Firestore listener error:', error instanceof Error ? error.message : 'Unknown error');
          // Route to per-call onError (Pass 5 permission-denied path) when
          // provided; otherwise fall back to the save-error banner.
          const report = () => {
            if (ended()) return;
            if (onError) {
              onError(error);
            } else {
              for (const cb of saveErrorSubs) {
                try { cb(error); } catch (err) { console.error('onSaveError subscriber threw:', err); }
              }
            }
          };
          // While this product's Leave is out, held: dropped if the Leave lands (the Leave's own
          // page change follows), reported if it is refused.
          const held = leaving.get(id);
          if (held) held.push(report);
          else report();
        },
      );
      // Wrap so tearDownListeners and the consumer's React-effect-cleanup
      // both work correctly. Calling either path removes the entry from
      // activeListeners exactly once. (Audit L3.)
      const wrapped = () => {
        if (activeListeners.delete(wrapped)) {
          rawUnsubscribe();
        }
      };
      activeListeners.set(wrapped, id);
      return wrapped;
    },

    /**
     * Detach every active onProductChange subscription. Called by
     * the sign-out steps (account/session.ts) before credentials are revoked so listeners do not
     * fire `permission-denied` errors against a logged-out auth state.
     * Safe to call multiple times — the wrapped unsubscribers are
     * idempotent. (Audit L3.)
     */
    tearDownListeners() {
      // Snapshot first because `wrapped()` mutates `activeListeners`.
      const all = Array.from(activeListeners.keys());
      for (const unsub of all) unsub();
    },

    async listPendingInvites(productId: string): Promise<PendingInvite[]> {
      try {
        const q = query(
          collection(requireDb(), 'spertsuite_invitations'),
          where('inviterUid', '==', uid),
          where('modelId', '==', productId),
        );
        const snap = await getDocs(q);
        const results: PendingInvite[] = [];
        snap.forEach(docSnap => {
          const d = docSnap.data();
          if (d.status !== 'pending') return;
          results.push({
            tokenId: docSnap.id,
            inviteeEmail: d.inviteeEmail as string,
            role: d.role as 'editor' | 'viewer',
            status: d.status as PendingInvite['status'],
            createdAt: (d.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0,
            expiresAt: (d.expiresAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0,
            lastEmailSentAt: (d.lastEmailSentAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0,
            modelId: d.modelId as string,
            modelName: d.modelName as string,
            emailSendCount: (d.emailSendCount as number) ?? 0,
            inviterUid: d.inviterUid as string,
            appId: d.appId as string,
            isVoting: (d.isVoting as boolean) ?? false,
          });
        });
        return results.sort((a, b) => b.createdAt - a.createdAt);
      } catch (e) {
        console.error('Failed to load pending invites:', e instanceof Error ? e.message : 'Unknown error');
        return [];
      }
    },

    /**
     * Remove a collaborator from a project's members map.
     *
     * Three-guard pattern (Lesson 50). Firestore rules permit an owner to
     * remove themselves (passes "caller is owner" check), but the resulting
     * `members[ownerUid] === undefined` makes every subsequent read fail —
     * the project becomes permanently inaccessible. These guards backstop
     * the rules.
     *
     *   Guard 1 (pre-tx, fast-fail): caller is not the target.
     *   Guard 2 (in-tx): caller is the project owner.
     *   Guard 3 (in-tx): target is not the project owner.
     *
     * Errors are thrown with human-readable messages so callers can surface
     * them directly to the user. The factory closes over `uid`; there is no
     * `this`.
     */
    async removeCollaborator(productId: string, targetUid: string): Promise<void> {
      if (!getDb()) return; // defensive: no instance when Firebase is unavailable
      // Guard 1 — pre-tx fast fail
      if (targetUid === uid) {
        throw new Error('Cannot remove yourself from a product.');
      }
      try {
        const ref = doc(requireDb(), PROJECTS_COL, productId);
        await trackWrite({ kind: 'member', productId }, runTransaction(requireDb(), async (tx) => {
          const snap = await readInSession(tx, ref);
          if (!snap.exists()) {
            throw new Error('Product not found.');
          }
          const data = snap.data();
          // Guard 2 — defense-in-depth (UI is owner-gated)
          if (data.owner !== uid) {
            throw new Error('Only the owner can remove members.');
          }
          // Guard 3 — block removing the owner
          if (data.owner === targetUid) {
            throw new Error('Cannot remove the owner.');
          }
          tx.update(ref, { [`members.${targetUid}`]: deleteField() });
        }));
      } catch (e) {
        handleWriteError(e);
        throw e; // re-throw so the UI catch surfaces the guard message
      }
    },

    /**
     * Change a member's role (v0.59.2, deletion residuals S1). A transaction that reads the product
     * fresh and writes only `members.<targetUid>`, in `removeCollaborator`'s shape.
     *
     * ⚠️ NEVER write the whole `members` map from a copy read earlier: that brings back anyone
     * removed since (by the owner elsewhere, or by an account deletion) and drops anyone added since.
     * A field path alone is not enough either: written for someone removed meanwhile, it adds them
     * back. So the membership check is in the transaction too.
     *
     * Returns the map as the transaction left it, for the panel to show. A refusal carries the map
     * it read. The owner's own entry is never changed: that returns the fresh map and writes nothing.
     */
    async changeCollaboratorRole(productId: string, targetUid: string, role: 'editor' | 'viewer'): Promise<Record<string, string>> {
      try {
        const ref = doc(requireDb(), PROJECTS_COL, productId);
        return await trackWrite({ kind: 'member', productId }, runTransaction(requireDb(), async (tx) => {
          const snap = await readInSession(tx, ref);
          if (!snap.exists()) throw new CollaboratorRefusal(PRODUCT_NOT_FOUND);
          const data = snap.data();
          const fresh = { ...((data.members as Record<string, string> | undefined) ?? {}) };
          if (data.owner !== uid) throw new CollaboratorRefusal(ONLY_OWNER_CHANGES_ROLES, fresh);
          if (!Object.prototype.hasOwnProperty.call(fresh, targetUid)) throw new CollaboratorRefusal(NOT_A_MEMBER, fresh);
          if (data.owner === targetUid || fresh[targetUid] === 'owner') return fresh;
          tx.update(ref, { [`members.${targetUid}`]: role });
          return { ...fresh, [targetUid]: role };
        }));
      } catch (e) {
        // A refusal is an answer, not a failed write: no save-error banner for it.
        if (!(e instanceof CollaboratorRefusal)) handleWriteError(e);
        throw e;
      }
    },

    /**
     * Leave a product someone shared with you (v0.60.3, A-01). A transaction in
     * `removeCollaborator`'s shape: read fresh, refuse (`CollaboratorRefusal`) if you are the
     * `owner` field or not a key of `members`, then write `members.<uid>` as deleteField() and
     * nothing else; the Leave rule refuses a write that changes any other field. A transaction,
     * not a bare `updateDoc`, so that offline it fails (and is shown) instead of queuing and landing later.
     *
     * The gate is the `owner` FIELD, not the role: someone given the role 'owner' who is not the
     * owner can still remove their own key, through the owner's update rule.
     *
     * Never `handleWriteError`: the Sharing panel shows the refusal. On success the product's held
     * save, changelog baseline, repairs and load notice are dropped. Nothing is deleted from the
     * cloud: the rules refuse a non-owner's delete.
     */
    async leaveProduct(productId: string): Promise<void> {
      leaving.set(productId, []);
      try {
        const ref = doc(requireDb(), PROJECTS_COL, productId);
        await trackWrite({ kind: 'member', productId }, runTransaction(requireDb(), async (tx) => {
          const snap = await readInSession(tx, ref);
          if (!snap.exists()) throw new CollaboratorRefusal(LEAVE_NOT_A_MEMBER);
          const data = snap.data();
          if (data.owner === uid) throw new CollaboratorRefusal(LEAVE_IS_OWNER);
          const members = (data.members as Record<string, string> | undefined) ?? {};
          if (!Object.prototype.hasOwnProperty.call(members, uid)) throw new CollaboratorRefusal(LEAVE_NOT_A_MEMBER);
          tx.update(ref, { [`members.${uid}`]: deleteField() });
        }));
      } catch (e) {
        // Refused: the product is still ours. Release the held save, then report what the
        // listener said meanwhile (a denial seen now means access really was lost).
        const held = leaving.get(productId) ?? [];
        leaving.delete(productId);
        if (productPending?.id === productId && !productTimer) armProductTimer();
        held.forEach(report => report());
        throw e;
      }
      // Detach the product's listeners BEFORE the hold ends. Their permission-denied follows the
      // write by 1-2 ms (emulator, 20 of 20 rounds), before React has left the page, and reported
      // it would send the person to "You no longer have access" instead of "You left".
      for (const [unsub, pid] of Array.from(activeListeners)) if (pid === productId) unsub();
      leaving.delete(productId);
      if (productPending?.id === productId) {
        if (productTimer) { clearTimeout(productTimer); productTimer = null; }
        productPending = null;
      }
      changeLogBaseline.delete(productId);
      repairsDue.delete(productId);
      dismissGuardedLoad(productId);
    },

    async revokeInvite(tokenId: string): Promise<void> {
      await callRevokeInvite({ tokenId });
    },

    async resendInvite(tokenId: string): Promise<void> {
      await callResendInvite({ tokenId });
    },

    lastListRows() {
      return lastRows;
    },
  };
  // A sign-out's flush hands this driver's waiting save to the SDK first (writeRegistry.ts).
  setDebounceFlusher(() => driver.flushPendingSaves());
  setPendingPeek(() => productPending);
  return stopWithSession(driver, ended);
}

/** The driver's methods that answer after a wait. The others return at once, and only start a timer or nothing. */
const ANSWERING = [
  'loadProductIndex', 'loadProduct', 'createProduct', 'saveProductImmediate', 'replaceProduct', 'deleteProduct', 'loadPreferences',
  'removeCollaborator', 'changeCollaboratorRole', 'leaveProduct', 'listPendingInvites', 'revokeInvite', 'resendInvite',
] as const;

/** What a caller gets once the session has ended: a promise that never settles, so nothing it would do next runs. */
const noAnswer = () => new Promise<never>(() => {});

/**
 * Gives `driver`'s answers only while its session lasts, made or refused. ⚠️ No answer, not an error: a caller's
 * `catch` shows a message. Whatever waits for one goes with its page when the sign-out's steps are done, or takes the
 * next driver.
 */
function stopWithSession<D extends StorageDriver>(driver: D, ended: () => boolean): D {
  for (const name of ANSWERING) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- one wrapper for methods of different shapes
    const call = (driver[name] as (...args: any[]) => Promise<unknown>).bind(driver);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above
    (driver as any)[name] = async (...args: unknown[]) => {
      if (ended()) return noAnswer();
      try {
        const answer = await call(...args);
        return ended() ? noAnswer() : answer;
      } catch (e) {
        if (ended()) return noAnswer();
        throw e;
      }
    };
  }
  return driver;
}

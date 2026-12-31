// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../lib/AuthProvider';
import { useStorage } from '../lib/StorageProvider';
import { runPerAccountPhase, type PerAccountResult } from '../account/perAccount';
import { sessionGeneration } from '../account/sessionEnd';
import { retryPendingMoves } from '../account/upload';
import { addDismissed } from '../account/records';
import { inviteTokenAtSettle } from '../account/inviteToken';
import { forgetTouched, touchedIds } from '../account/touched';
import { useAutoRetry } from '../account/retry';
import type { CloudRow } from '../lib/uploadRecognition';
import type { Product, StorageDriver } from '../types';
import { AccountContext, type AccountContextValue, type AccountLoad, type UploadOffer } from './accountContext';

/**
 * The account's per-account phase and its dialogs (ACCT26: ACCOUNT-CONTRACT §5, §7.2, §9.4; BUILD-SPEC §5, §9).
 *
 * At each settle signed in, the account driver's first list load reads the members query FROM THE SERVER (K7); its
 * rows feed the per-account phase (C-22), and the list it read is handed to the Products page (`firstList`), so one
 * server read feeds both. Then P1's retry of this account's `pending` moves, outside the phase's lock; then the
 * candidates are exposed. If that first load fails, the account is unreachable (§9.4): nothing is recognised, counted
 * or resolved, the Products page shows the framed error, and the load is retried by itself, on `online` and on a
 * backoff, until it succeeds (R3).
 *
 * The upload offer opens by itself (§7.2): D10 when the phase says so; after an interactive sign-in only for
 * candidates probably the person's (products created or edited in this page while signed out, and items held for this
 * account); never while an invitation token waits (the claim result shows first).
 */

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** After an interactive sign-in: something created or edited here while signed out, or held for this account. */
function probablyTheirs(result: PerAccountResult): boolean {
  const touched = touchedIds();
  return result.candidates.some(c => !c.dismissed && (c.src !== 'local' || (c.counted && touched.has(c.id))));
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const { user, session, interactiveSignIns, settledByRestoreWithHint } = useAuth();
  const { driver, mode } = useStorage();
  const uid = mode === 'cloud' && user ? user.uid : null;
  const accountDriver = uid ? driver : null;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [upload, setUpload] = useState<UploadOffer>({ open: false, d10: false, opening: 0 });
  const [phase, setPhase] = useState<{ uid: string; result: PerAccountResult } | null>(null);
  const [load, setLoad] = useState<{ driver: StorageDriver; state: AccountLoad } | null>(null);
  const [firstList, setFirstList] = useState<{ driver: StorageDriver; products: Product[] } | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  const rowsRef = useRef<readonly CloudRow[]>([]);
  const phaseDoneForRef = useRef<StorageDriver | null>(null);
  const loggedFirstRef = useRef<StorageDriver | null>(null);
  const handledInteractiveRef = useRef(0);
  const inFlightRef = useRef<StorageDriver | null>(null);
  const latest = useRef({ uid, settledByRestoreWithHint, interactiveSignIns, accountDriver });
  useEffect(() => { latest.current = { uid, settledByRestoreWithHint, interactiveSignIns, accountDriver }; });

  const accountLoad: AccountLoad = !accountDriver ? 'idle' : load?.driver === accountDriver ? load.state : 'loading';

  const runPhase = useCallback(async (forUid: string, inviteTokenPresent: boolean) => {
    const input = { uid: forUid, rows: rowsRef.current, settledByRestoreWithHint: latest.current.settledByRestoreWithHint, inviteTokenPresent };
    return runPerAccountPhase(input);
  }, []);

  /**
   * The per-account phase, P1's retry, and the offer, once per settle (the account driver). True when the retry moved
   * something into the account: the list read before it lacks that product, so the caller reads it again.
   *
   * ⚠️ The phase can wait long for the account's lock. If `forSession` has ended by then, the retry is left for the
   * person's next sign-in: started now it would count as the next session's (`upload.ts`, `context`).
   */
  const settlePhase = useCallback(async (d: StorageDriver, forUid: string, forSession: number): Promise<boolean> => {
    phaseDoneForRef.current = d;
    const first = await runPhase(forUid, inviteTokenAtSettle());
    if (sessionGeneration() !== forSession) return false;
    const retried = await retryPendingMoves(forUid);
    const result = retried.length > 0 ? { ...(await runPhase(forUid, inviteTokenAtSettle())), openOffer: first.openOffer } : first;
    if (latest.current.uid !== forUid) return false;
    setPhase({ uid: forUid, result });
    const interactive = latest.current.interactiveSignIns > handledInteractiveRef.current;
    handledInteractiveRef.current = latest.current.interactiveSignIns;
    const auto = result.openOffer === 'd10' || (interactive && !inviteTokenAtSettle() && probablyTheirs(result));
    // §7.2 (review -01): read once, at this settle; then forgotten, so it never opens the offer for anyone later.
    forgetTouched();
    if (auto) {
      setDialogOpen(false);
      setUpload(u => ({ open: true, d10: result.openOffer === 'd10', opening: u.opening + 1 }));
    }
    return retried.some(r => r.status === 'moved');
  }, [runPhase]);

  /** The account's list from the server; on success the phase (first time for this driver) and the list handed on. */
  const loadAccount = useCallback(async () => {
    const d = accountDriver;
    const forUid = uid;
    if (!d || !forUid || inFlightRef.current === d) return;
    inFlightRef.current = d;
    const t0 = nowMs();
    try {
      let products = await d.loadProductIndex();
      rowsRef.current = d.lastListRows?.() ?? [];
      if (loggedFirstRef.current !== d) {
        loggedFirstRef.current = d;
        console.info(`[spert-account] first account load in ${Math.round(nowMs() - t0)} ms (${products.length} items)`);
      }
      // A resumed move (D21) created a product after that read: read the list again, from the server (K7).
      if (phaseDoneForRef.current !== d && (await settlePhase(d, forUid, session))) products = await d.loadProductIndex();
      // The phase waits on the account lock and the retry, so a driver no longer in use can get here after the next
      // person's list: it must not take the one load slot (Rev-ACCT-SMPR2-C -02).
      if (latest.current.accountDriver !== d) return;
      setFirstList({ driver: d, products });
      setLoad({ driver: d, state: 'ready' });
      setListVersion(n => n + 1);
    } catch (e) {
      // A read of a driver no longer in use (its session ended: 'aborted') must not take the one load slot (v0.62.1).
      if (latest.current.accountDriver !== d) return;
      console.warn('[spert-account] the account could not be reached:', (e as { code?: string })?.code ?? 'unknown');
      setLoad({ driver: d, state: 'unreachable' });
    } finally {
      inFlightRef.current = null;
    }
  }, [accountDriver, uid, session, settlePhase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the account's list is loaded data, set when it arrives
    if (accountDriver) void loadAccount();
  }, [accountDriver]); // eslint-disable-line react-hooks/exhaustive-deps -- once per account driver

  useAutoRetry(accountLoad === 'unreachable', () => { void loadAccount(); });

  // Signed out (or another person), nothing of the account's offer stays.
  const [prevUid, setPrevUid] = useState<string | null>(uid);
  if (prevUid !== uid) {
    setPrevUid(uid);
    setUpload(u => ({ ...u, open: false, d10: false }));
    if (!uid) setPhase(null);
  }

  const refreshCandidates = useCallback(async () => {
    const forUid = latest.current.uid;
    if (!forUid) return;
    // The driver keeps the rows of its latest server list read (a later Products refresh included).
    rowsRef.current = accountDriver?.lastListRows?.() ?? rowsRef.current;
    const result = await runPhase(forUid, true);
    if (latest.current.uid === forUid) setPhase({ uid: forUid, result });
  }, [runPhase, accountDriver]);

  const openAccountDialog = useCallback(() => setDialogOpen(true), []);
  const closeAccountDialog = useCallback(() => {
    setDialogOpen(false);
    chipRef.current?.focus();
  }, []);
  const openUpload = useCallback(() => {
    setDialogOpen(false);
    setUpload(u => ({ open: true, d10: false, opening: u.opening + 1 }));
  }, []);
  const closeUpload = useCallback(() => {
    setUpload(u => ({ ...u, open: false, d10: false }));
    chipRef.current?.focus();
  }, []);
  const dismissCandidates = useCallback((keys: readonly string[]) => {
    const forUid = latest.current.uid;
    if (!forUid) return;
    addDismissed(forUid, keys);
    void refreshCandidates();
  }, [refreshCandidates]);
  const retryAccountLoad = useCallback(() => { void loadAccount(); }, [loadAccount]);
  /** The list read of `d` failed: §9.4, but only while `d` is the account's driver in use (v0.62.1). */
  const markUnreachable = useCallback((d: StorageDriver) => {
    if (d === latest.current.accountDriver) setLoad({ driver: d, state: 'unreachable' });
  }, []);
  const bumpList = useCallback(() => setListVersion(n => n + 1), []);
  const shownPhase = phase && uid && phase.uid === uid ? phase.result : null;
  const shownFirst = firstList && firstList.driver === accountDriver ? firstList : null;

  const value: AccountContextValue = useMemo(() => ({
    dialogOpen, openAccountDialog, closeAccountDialog, chipRef, upload, openUpload, closeUpload,
    phase: shownPhase, refreshCandidates, dismissCandidates, accountLoad, retryAccountLoad, markUnreachable,
    firstList: shownFirst, listVersion, bumpList,
  }), [
    dialogOpen, openAccountDialog, closeAccountDialog, upload, openUpload, closeUpload, shownPhase, refreshCandidates,
    dismissCandidates, accountLoad, retryAccountLoad, markUnreachable, shownFirst, listVersion, bumpList,
  ]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

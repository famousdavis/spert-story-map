// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, GoogleAuthProvider, OAuthProvider } from 'firebase/auth';
import { auth, isFirebaseAvailable } from './firebase';
import { claimPendingInvitationsAndNotify } from './claimPendingInvitations';
import { cacheTosAcceptance, clearTosAcceptance, isPendingCurrentFor, isTosAcceptedLocally, setTosPending } from './tosHelpers';
import { announceApp } from './appAnnouncer';
import { hasHint } from '../account/keys';
import { clearInviteToken, noteInviteTokenAtSettle } from '../account/inviteToken';
import { goHome } from '../account/navigation';
import { SESSION_ENDED, currentSessionEnd, sessionGeneration, untilSessionEnds } from '../account/sessionEnd';
import { flush, holdable, outstanding, pendingDebounced, unholdable, type WriteEntry } from '../account/writeRegistry';
import { cleanUpSignedOutLoad, holdForAccount, runSharedSteps, writeHint, type HoldOutcome } from '../account/session';
import { becomeSignedInFromBrowser, termsCheck, writeAcceptanceRecord, writeProfiles, type TermsPass } from '../account/authSteps';
import { SM_WORDS } from '../account/words';
import { signedOutAnnouncement, type Provider } from './spert-account';
import TermsDialog from '../components/account/TermsDialog';

/*
 * Signing in and out (ACCT26, v0.62.0: ACCOUNT-CONTRACT §6, §8, §9; BUILD-SPEC §4, §7).
 *
 * Signing in means the account (D1): there is no storage mode. The page is in one of three states:
 *   - restoring: the hint says a session lives here; the frame is drawn, the body waits (I10), bounded at 8 s;
 *   - signedOut: this browser's products;
 *   - signedIn: the account's products, once SETTLED (auth reported AND the Terms check finished).
 *
 * Sign-outs (§8): by choice (the Account dialog: flush up to 5 s, then I9's question), started by the app (a changed
 * Terms; a change of person, §6.2), and not started by this page (§8.3: another tab, a revoked token). A page-level
 * reason, recorded BEFORE Firebase is told and kept until the next sign-in, tells this page's own sign-out from §8.3,
 * so §8.3 never fires on its own echo however many times Firebase reports it, and never on a cold load.
 */

export type AccountStatus = 'restoring' | 'signedOut' | 'signedIn';
export type SignInResult = { ok: true } | { ok: false; code: string } | { cancelled: true };
/** A sign-out notice (§11.1, notices 3 and 4). */
export interface AccountNotice { kind: 'terms' | 'elsewhere'; held: boolean; lost: boolean }
/** I9's question (§8.1): what the prompt may offer. */
export interface UnsentQuestion { canKeep: boolean; lost: boolean }

export interface AuthContextValue {
  /** The settled signed-in user; null while restoring and signed out. */
  user: User | null;
  /** The account session this page is in: `sessionGeneration()` as of the last settle or end. */
  session: number;
  status: AccountStatus;
  /** `status === 'restoring'`. */
  loading: boolean;
  firebaseAvailable: boolean;
  restoreTimedOut: boolean;
  retryRestore: () => void;
  continueWithoutSigningIn: () => Promise<void>;
  /** The Terms gate, then the popup. Resolves when the popup settles. */
  requestSignIn: (provider: Provider) => Promise<SignInResult>;
  signingIn: Provider | null;
  setupFailed: boolean;
  clearSetupFailed: () => void;
  /** 'unsent' when changes have not reached the account: `unsent` then holds the question (§8.1). */
  signOutByChoice: () => Promise<'done' | 'unsent'>;
  unsent: UnsentQuestion | null;
  resolveUnsent: (choice: 'stay' | 'keep' | 'anyway') => Promise<void>;
  signingOut: boolean;
  notice: AccountNotice | null;
  dismissNotice: () => void;
  /** Rises at every interactive sign-in's settle, so the upload offer may open (§7.2). */
  interactiveSignIns: number;
  /** This account settled by restoring the session the hint named at this page's load (C2-07). */
  settledByRestoreWithHint: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** The restore wait's bound (§9.1). */
export const RESTORE_TIMEOUT_MS = 8000;
/** The sign-out flush's bound (§8.1). */
export const FLUSH_TIMEOUT_MS = 5000;

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** When this page began, for the restore timing line (no personal data in it). */
const PAGE_T0 = nowMs();

function errCode(err: unknown): string {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : 'unknown';
}

const initialStatus = (): AccountStatus => (!isFirebaseAvailable || !auth ? 'signedOut' : hasHint() ? 'restoring' : 'signedOut');

/** Lets a macrotask pass, so a blurred field's commit (a React update) reaches the driver before the flush. */
const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => { ref.current = value; });
  return ref;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatusState] = useState<AccountStatus>(initialStatus);
  const [user, setUser] = useState<User | null>(null);
  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [signingIn, setSigningIn] = useState<Provider | null>(null);
  const [setupFailed, setSetupFailed] = useState(false);
  const [session, setSession] = useState(sessionGeneration);
  const [signingOut, setSigningOut] = useState(false);
  const [unsent, setUnsent] = useState<UnsentQuestion | null>(null);
  const [notice, setNotice] = useState<AccountNotice | null>(null);
  const [interactiveSignIns, setInteractiveSignIns] = useState(0);
  const [settledByRestoreWithHint, setSettledByRestoreWithHint] = useState(false);
  const [termsRequest, setTermsRequest] = useState<((accepted: boolean) => void) | null>(null);

  /** The status as the auth handler last set it (state lags a render behind). */
  const statusRef = useRef<AccountStatus>(status);
  /** The last SETTLED user: null before the first settle and after every sign-out. */
  const lastUserRef = useRef<User | null>(null);
  /** Why THIS page ended the session, recorded before Firebase is told; cleared at the next settle signed in. */
  const reasonRef = useRef<'choice' | 'terms' | 'elsewhere' | null>(null);
  const popupRef = useRef<Provider | null>(null);
  const popupConsumedRef = useRef(false);
  const pendingInteractiveUidRef = useRef<string | null>(null);
  const continuedWithoutRef = useRef(false);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const loggedRestoreRef = useRef(false);
  const hintAtLoadRef = useRef(hasHint());
  /** The writes I9's question is about, kept for "Keep them in this browser". */
  const unsentEntriesRef = useRef<WriteEntry[]>([]);

  const setStatus = useCallback((s: AccountStatus) => {
    statusRef.current = s;
    setStatusState(s);
  }, []);

  const settleSignedOut = useCallback(() => {
    lastUserRef.current = null;
    setSession(sessionGeneration());
    setUser(null);
    setStatus('signedOut');
    setRestoreTimedOut(false);
  }, [setStatus]);

  const showNotice = useCallback((kind: AccountNotice['kind'], h: HoldOutcome) => {
    setNotice({ kind, held: h.held > 0, lost: h.lost });
  }, []);

  /** The session I9's question was about has ended (§8.3, §6.2): the question closes (v0.62.1). */
  const closeQuestion = useCallback(() => {
    setUnsent(null);
    unsentEntriesRef.current = [];
    setSigningOut(false);
  }, []);

  /** §8.3: a signed-in → null transition this page did not start. No flush: the session is gone. */
  const signedOutElsewhere = useCallback(async (uid: string): Promise<void> => {
    reasonRef.current = 'elsewhere';
    const held = holdForAccount(uid, outstanding());
    await runSharedSteps({ signOut: false, removeHint: true, byChoice: false });
    settleSignedOut();
    showNotice('elsewhere', held);
    goHome();
  }, [settleSignedOut, showNotice]);

  /** A null event: §8.3 after a settled user this page did not sign out; §9.3 on a load never signed in. */
  const onNullEvent = useCallback(async (): Promise<void> => {
    closeQuestion();
    const prev = lastUserRef.current;
    if (prev && reasonRef.current === null) return signedOutElsewhere(prev.uid);
    if (!prev && reasonRef.current === null) cleanUpSignedOutLoad();
    continuedWithoutRef.current = false;
    settleSignedOut();
  }, [settleSignedOut, signedOutElsewhere, closeQuestion]);

  /**
   * §6.2, a change of person (A → B with no null): A's unsettled writes are held for A, then only the shared steps
   * 1-3 and the instance replacement, BEFORE B's first read; the collection screen (C-M2: never A's product URL, which
   * B would load and be refused); the frame's loading state; no notice; A's invite token is dropped. Never step 4
   * (the hint and the acceptance are B's now) and never step 5 (the session is B's).
   */
  const changeOfPerson = useCallback(async (prevUid: string): Promise<void> => {
    closeQuestion();
    holdForAccount(prevUid, outstanding());
    clearInviteToken();
    await runSharedSteps({ signOut: false, removeHint: false, byChoice: false });
    goHome();
    lastUserRef.current = null;
    setSession(sessionGeneration());
    setUser(null);
    setStatus('restoring');
  }, [setStatus, closeQuestion]);

  /** §8.2: the Terms changed (or the record is missing, with no pending write for this uid). */
  const termsSignOut = useCallback(async (u: User): Promise<void> => {
    reasonRef.current = 'terms';
    const held = holdForAccount(u.uid, outstanding());
    await runSharedSteps({ signOut: true, removeHint: true, byChoice: false });
    settleSignedOut();
    showNotice('terms', held);
    goHome();
  }, [settleSignedOut, showNotice]);

  const logRestore = useCallback((terms: TermsPass) => {
    if (loggedRestoreRef.current) return;
    loggedRestoreRef.current = true;
    const ms = Math.round(nowMs() - PAGE_T0);
    console.info(`[spert-account] restore settled in ${ms} ms (hint: ${hintAtLoadRef.current ? 'yes' : 'no'}, terms: ${terms})`);
  }, []);

  const settleSignedIn = useCallback(async (u: User, interactive: boolean, terms: TermsPass): Promise<void> => {
    const previous = statusRef.current;
    if (previous === 'signedOut') await becomeSignedInFromBrowser();
    writeHint();
    reasonRef.current = null;
    lastUserRef.current = u;
    if (interactive) setTosPending(u.uid);
    noteInviteTokenAtSettle();
    claimPendingInvitationsAndNotify(u);
    setSession(sessionGeneration());
    setUser(u);
    setStatus('signedIn');
    setRestoreTimedOut(false);
    setNotice(null);
    setSettledByRestoreWithHint(!interactive && previous === 'restoring' && hintAtLoadRef.current);
    if (interactive) setInteractiveSignIns(n => n + 1);
    if (isPendingCurrentFor(u.uid)) writeAcceptanceRecord(u, () => setSetupFailed(true));
    writeProfiles(u);
    logRestore(terms);
  }, [logRestore, setStatus]);

  const handleAuth = useCallback(async (u: User | null, interactive: boolean): Promise<void> => {
    if (!u) return onNullEvent();
    if (continuedWithoutRef.current && !interactive) {
      // "Continue without signing in" (§9.1): a restore that completes afterwards is ended, not shown.
      if (auth) await firebaseSignOut(auth);
      return;
    }
    continuedWithoutRef.current = false;
    const prev = lastUserRef.current;
    if (prev?.uid === u.uid && statusRef.current === 'signedIn') return;
    if (prev && prev.uid !== u.uid) await changeOfPerson(prev.uid);
    // §9.1 (C1): a restore whose session ended while the Terms were checked ("Continue without signing in") never
    // settles. Captured AFTER the change of person, whose shared steps end the previous session (AHP review -02).
    const gen = sessionGeneration();
    const terms = await termsCheck(u, interactive);
    if (sessionGeneration() !== gen) return;
    if (terms === 'not-current') return termsSignOut(u);
    await settleSignedIn(u, interactive, terms);
  }, [onNullEvent, changeOfPerson, termsSignOut, settleSignedIn]);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (u) => {
      const interactive = u !== null && (popupRef.current !== null || pendingInteractiveUidRef.current === u.uid);
      if (u && popupRef.current !== null) popupConsumedRef.current = true;
      pendingInteractiveUidRef.current = null;
      chainRef.current = chainRef.current.then(() => handleAuth(u, interactive)).catch((err: unknown) => {
        console.error('[spert-account] auth handling failed:', errCode(err));
      });
      // Firebase ignores the value; a test's stand-in awaits it to know the handling has finished.
      return chainRef.current;
    });
  }, [handleAuth]);

  // §9.1: the wait with the hint is bounded.
  useEffect(() => {
    if (status !== 'restoring') return;
    const t = setTimeout(() => setRestoreTimedOut(true), RESTORE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [status, restoreAttempt]);

  const retryRestore = useCallback(() => {
    setRestoreTimedOut(false);
    setRestoreAttempt(n => n + 1);
  }, []);

  const popup = useCallback(async (provider: Provider): Promise<SignInResult> => {
    if (!auth) return { ok: false, code: 'auth/internal-error' };
    popupRef.current = provider;
    popupConsumedRef.current = false;
    setSigningIn(provider);
    try {
      const p = provider === 'google' ? new GoogleAuthProvider() : new OAuthProvider('microsoft.com');
      // §6.2: both providers show the account chooser, so a browser still signed in to someone else asks.
      p.setCustomParameters({ prompt: 'select_account' });
      const res = await signInWithPopup(auth, p);
      if (!popupConsumedRef.current) pendingInteractiveUidRef.current = res.user.uid;
      return { ok: true };
    } catch (err) {
      const code = errCode(err);
      console.info(`[spert-account] sign-in failed: ${code} (${provider})`);
      return { ok: false, code };
    } finally {
      popupRef.current = null;
      setSigningIn(null);
    }
  }, []);

  const requestSignIn = useCallback(async (provider: Provider): Promise<SignInResult> => {
    setSetupFailed(false);
    if (!isTosAcceptedLocally()) {
      const accepted = await new Promise<boolean>(resolve => setTermsRequest(() => resolve));
      setTermsRequest(null);
      if (!accepted) return { cancelled: true };
      cacheTosAcceptance();
    }
    const result = await popup(provider);
    // D22 (§6.1): a popup that closed or failed forgets the tick, so the next sign-in in this tab shows the Terms.
    if (!('ok' in result && result.ok)) clearTosAcceptance();
    return result;
  }, [popup]);

  const userRef = useLatest(user);

  /** §8.1 after the flush (or the question): hold if asked, clear the token, the shared steps, the announcement. */
  const completeSignOut = useCallback(async (keep: readonly WriteEntry[] | null, keepInvite: boolean): Promise<void> => {
    const uid = lastUserRef.current?.uid ?? userRef.current?.uid;
    if (keep && uid) holdForAccount(uid, keep);
    if (!keepInvite) clearInviteToken();
    reasonRef.current = 'choice';
    setSigningOut(true);
    await runSharedSteps({ signOut: true, removeHint: true, byChoice: true });
    settleSignedOut();
    setUnsent(null);
    unsentEntriesRef.current = [];
    setSigningOut(false);
    announceApp(signedOutAnnouncement(SM_WORDS));
    goHome();
  }, [settleSignedOut, userRef]);

  const signOutByChoice = useCallback(async (): Promise<'done' | 'unsent'> => {
    // v0.62.1: no reason is recorded during the flush or while the question is open. Until completeSignOut tells
    // Firebase, a null event is a sign-out this page did not start (§8.3): it holds, says so, and closes the question.
    const ended = currentSessionEnd();
    setSigningOut(true);
    // A focused field's draft commits on blur (C8): blur it, then let its update reach the driver.
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    await nextTask();
    const r = await untilSessionEnds(flush(FLUSH_TIMEOUT_MS), ended);
    // The session ended meanwhile: §8.3 ran and said so, or a change of person (§6.2) ran, which shows no notice.
    if (r === SESSION_ENDED) return 'done';
    const open = [...r.failed, ...r.unsettled];
    if (open.length > 0 || pendingDebounced() !== null) {
      unsentEntriesRef.current = open;
      setUnsent({ canKeep: holdable(open).length > 0 || pendingDebounced() !== null, lost: unholdable(open).length > 0 });
      setSigningOut(false);
      return 'unsent';
    }
    await completeSignOut(null, false);
    return 'done';
  }, [completeSignOut]);

  const resolveUnsent = useCallback(async (choice: 'stay' | 'keep' | 'anyway'): Promise<void> => {
    if (choice === 'stay') {
      setUnsent(null);
      unsentEntriesRef.current = [];
      return;
    }
    await completeSignOut(choice === 'keep' ? unsentEntriesRef.current : null, false);
  }, [completeSignOut]);

  const continueWithoutSigningIn = useCallback(async (): Promise<void> => {
    // §9.1: a sign-out by choice that keeps the invite token.
    continuedWithoutRef.current = true;
    await completeSignOut(null, true);
  }, [completeSignOut]);

  return (
    <AuthContext.Provider value={{
      user,
      session,
      status,
      loading: status === 'restoring',
      firebaseAvailable: isFirebaseAvailable,
      restoreTimedOut,
      retryRestore,
      continueWithoutSigningIn,
      requestSignIn,
      signingIn,
      setupFailed,
      clearSetupFailed: () => setSetupFailed(false),
      signOutByChoice,
      unsent,
      resolveUnsent,
      signingOut,
      notice,
      dismissNotice: () => setNotice(null),
      interactiveSignIns,
      settledByRestoreWithHint,
    }}>
      {children}
      {termsRequest && <TermsDialog onAccept={() => termsRequest(true)} onCancel={() => termsRequest(false)} />}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- co-located hook for provider
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

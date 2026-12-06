// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../lib/AuthProvider';
import { INVITATIONS_ENABLED } from '../lib/featureFlags';
import { INVITE_TOKEN_KEY, hasInviteToken as hasInviteKey, clearInviteToken as consumeInviteKey } from '../account/inviteToken';
import { THIS_APP_ID, UNTITLED, appDisplayName, describeClaimFailure } from '../lib/claimWording';
import {
  INVITE_CLAIM_SETTLED_EVENT,
  type InviteClaimSettledDetail,
  type SpertModelsChangedDetail,
} from '../types';

const SESSION_KEY = INVITE_TOKEN_KEY;
const CLAIM_GRACE_MS = 30_000;

export type InvitationState = 'idle' | 'pre_auth' | 'claiming' | 'claimed' | 'claimed_elsewhere' | 'failed';

export interface UseInvitationLandingResult {
  state: InvitationState;
  /** This app's names (`claimed`); an empty or missing name reads "Untitled" (R9). */
  claimedNames: string[];
  /** Display names of the apps a claim landed in instead (`claimed_elsewhere`), de-duplicated in claim order. */
  claimedElsewhereApps: string[];
  /** The `failed` state's sentence; null in every other state. */
  failureMessage: string | null;
  dismiss: () => void;
}

type ClaimedRows = SpertModelsChangedDetail['claimed'];
export type ClaimFiling =
  | { state: 'claimed'; names: string[] }
  | { state: 'claimed_elsewhere'; apps: string[] };

/**
 * Files a `spert:models-changed` answer. The server claims every SPERT app's
 * pending invitations for the address and returns them all, so the filter key
 * is the callable's appId (`THIS_APP_ID`, 'spertstorymap'), never the consent
 * id. Any row for this app is `claimed`, a blank name showing as "Untitled"
 * (R9); otherwise `claimed_elsewhere`. `null` only for no rows at all.
 */
export function fileClaimedRows(rows: ClaimedRows): ClaimFiling | null {
  if (rows.length === 0) return null;
  const mine = rows.filter((r) => r.appId === THIS_APP_ID);
  if (mine.length > 0) {
    return { state: 'claimed', names: mine.map((r) => (typeof r.modelName === 'string' && r.modelName) || UNTITLED) };
  }
  return { state: 'claimed_elsewhere', apps: [...new Set(rows.map((r) => appDisplayName(r.appId)))] };
}

/**
 * The sign-in edges: pre_auth → claiming on sign-in; claiming → back on sign-out (R2, narrowed in v0.62.0). The
 * account clears the token at a sign-out by choice and at a change of person, and keeps it at every other sign-out
 * (ACCOUNT-CONTRACT §10): with the token still there the banner returns to `pre_auth`, without it to `idle`. This hook
 * never consumes the token on a sign-out. Anything else stays.
 */
export function authEdge(state: InvitationState, signedIn: boolean, tokenKept: boolean): 'claiming' | 'pre_auth' | 'idle' | null {
  if (state === 'pre_auth' && signedIn) return 'claiming';
  if (state === 'claiming' && !signedIn) return tokenKept ? 'pre_auth' : 'idle';
  return null;
}

/**
 * Drives the InvitationBanner for an emailed invitation link (six states since
 * v0.59.3, WI-3):
 *
 *   idle               — nothing to show
 *   pre_auth           — invite key captured; not signed in yet
 *   claiming           — signed in; AuthProvider has asked the server to claim
 *   claimed            — rows for this app ("You now have access to: …")
 *   claimed_elsewhere  — rows, none for this app (accepted in another SPERT app)
 *   failed             — the claim answered with no rows, was refused, or never
 *                        answered within 30 s; `failureMessage` says which
 *
 * How the answer reaches this hook: an emailed link is a full page load, so
 * AuthProvider mounts fresh and its `onAuthStateChanged` fires the claim
 * (lib/claimPendingInvitations.ts) after the profile write and the Terms
 * check, and BEFORE `setUser`. Its answer arrives as a window event, one of
 * two, always after this hook's listeners exist (Effect 4's note) but possibly
 * while the state is still `pre_auth`. So the failure gate is the invite key,
 * never the state, and only `pre_auth` moves to `claiming`, so a settled
 * `failed` is never overwritten by sign-in.
 *
 * Every outcome here, success included, needs the invite key: the key gate
 * Story Map has always had (WI-3 ruling R1 keeps it). A sign-in without the
 * link sees no banner; claimed rows still appear in the list.
 */
export function useInvitationLanding(): UseInvitationLandingResult {
  const { user, firebaseAvailable } = useAuth();
  // Lazy useState initializer (Lesson 66). React 19 + Vite SPA — no SSR
  // justification for setState-in-effect. On first render we read
  // SESSION_KEY synchronously and seed 'pre_auth' if a token has already
  // been captured (re-mount / navigate case). Effect 1 still runs to handle
  // fresh page loads with `?invite=` and to perform side effects (URL
  // strip, sessionStorage write) the initializer can't.
  const [state, setState] = useState<InvitationState>(() => {
    if (typeof window === 'undefined') return 'idle';
    if (!INVITATIONS_ENABLED) return 'idle';
    try {
      return sessionStorage.getItem(SESSION_KEY) ? 'pre_auth' : 'idle';
    } catch {
      return 'idle';
    }
  });
  const [claimedNames, setClaimedNames] = useState<string[]>([]);
  const [claimedElsewhereApps, setClaimedElsewhereApps] = useState<string[]>([]);
  // The claim's settlement, when one arrived. null in `failed` means the timer
  // fired first. The sentence is derived at render (describeClaimFailure).
  const [settled, setSettled] = useState<InviteClaimSettledDetail | null>(null);

  // Effect 1 — capture ?invite= on mount; strip URL. Cannot collapse into the
  // lazy initializer: this effect performs DOM side effects (history.replaceState)
  // and sessionStorage writes, which do not belong in a render-phase initializer.
  // The empty-browser auto-switch to cloud storage is gone (v0.62.0, ACCOUNT-CONTRACT
  // §10): there is no storage mode; signing in is what shows the account.
  // deps intentionally [] — mount-only landing capture.
  /* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- mount-only landing capture; setState transitions UI state from URL after side effects */
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    const url = new URL(window.location.href);
    const token = url.searchParams.get('invite');
    if (!token) return;
    // Strip URL before the firebaseAvailable check — ?invite= must never persist
    // in the address bar regardless of build configuration.
    sessionStorage.setItem(SESSION_KEY, token);
    url.searchParams.delete('invite');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    if (!firebaseAvailable) return;
    setState('pre_auth');
  }, []);

  // Effect 2 — narrowed (Lesson 66 follow-up). Lazy initializer covers fresh
  // load and re-mount when SESSION_KEY is already populated. This effect
  // remains for the firebaseAvailable=false→true async transition: if
  // Firebase warms up after first render and a token arrived during the
  // gap, advance to 'pre_auth'. Effect 1's setState only fires when ?invite=
  // is actually in the URL — this covers the re-render path.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    if (state !== 'idle') return;
    if (!firebaseAvailable) return;
    if (sessionStorage.getItem(SESSION_KEY)) {
      setState('pre_auth');
    }
  }, [firebaseAvailable, state]);

  // Effect 3 — the sign-in edges (authEdge): pre_auth → claiming when `user`
  // is set; claiming → pre_auth or idle when `user` goes null (sign-out
  // mid-claim, R2), by whether the account kept the token. The account alone
  // clears it at a sign-out (by choice, or a change of person), so the next
  // person in this tab inherits nothing. A discrete state-machine edge.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    const next = authEdge(state, user !== null, hasInviteKey());
    if (next === null) return;
    setState(next);
  }, [state, user]);
  /* eslint-enable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

  // Effect 4 — rows claimed (`spert:models-changed`), gated on the invite key.
  //
  // React ordering: this hook lives in InvitationBanner, which AppShell (the
  // layout route, main.tsx → AuthProvider → StorageProvider → App → AppShell)
  // renders in AuthProvider's first commit; StorageProvider always renders its
  // children. Child effects run before parent effects, so this listener exists
  // before AuthProvider's onAuthStateChanged is even subscribed. Do not move
  // InvitationBanner outside AuthProvider's tree.
  //
  // Key gate (R1, as before v0.59.3): without it, a person signing in normally
  // who has pending invitations would see an unexpected banner; the claimed
  // items simply appear in the list. Handlers capture only stable setters
  // (deps=[], Lesson 27); their logic is in the module-level functions above.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    const handler = (e: Event) => {
      if (!hasInviteKey()) return;
      const filing = fileClaimedRows((e as CustomEvent<SpertModelsChangedDetail>).detail?.claimed ?? []);
      if (filing === null) return;
      consumeInviteKey();
      if (filing.state === 'claimed') setClaimedNames(filing.names);
      else setClaimedElsewhereApps(filing.apps);
      setState(filing.state);
    };
    window.addEventListener('spert:models-changed', handler);
    return () => window.removeEventListener('spert:models-changed', handler);
  }, []);

  // Effect 5 — no rows, or refused (`spert:invite-claim-settled`): gated on the
  // invite KEY, never on the state, because the claim fires before `setUser`,
  // so the answer can arrive while this hook is still `pre_auth`.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    const handler = (e: Event) => {
      if (!hasInviteKey()) return;
      const detail = (e as CustomEvent<InviteClaimSettledDetail>).detail;
      if (!detail) return;
      consumeInviteKey();
      setSettled(detail);
      setState('failed');
    };
    window.addEventListener(INVITE_CLAIM_SETTLED_EVENT, handler);
    return () => window.removeEventListener(INVITE_CLAIM_SETTLED_EVENT, handler);
  }, []);

  // Effect 6 — the 30-second last resort, from `claiming`. Not the failure
  // channel: every answer the server gives settles through Effect 4 or 5. The
  // timer fires only when no answer came (Functions unavailable, the kill
  // switch off, a call that never returned), and says so. Consumes the key.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    if (state !== 'claiming') return;
    const timeout = setTimeout(() => {
      consumeInviteKey();
      setSettled(null);
      setState('failed');
    }, CLAIM_GRACE_MS);
    return () => clearTimeout(timeout);
  }, [state]);

  const dismiss = useCallback(() => {
    consumeInviteKey();
    setState('idle');
    setClaimedNames([]);
    setClaimedElsewhereApps([]);
    setSettled(null);
  }, []);

  const failureMessage = state === 'failed' ? describeClaimFailure(settled) : null;

  return { state, claimedNames, claimedElsewhereApps, failureMessage, dismiss };
}

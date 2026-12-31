// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The decisions useAiConnectivity's startSession makes about the open product's
// own session, with explicit parameters (no refs, no React): what S1's read means,
// what follows the resume write (S2), and the create write (S4). The hook keeps
// each await's `stillOpen()` check (S1 and S2 in startSession, S3 to S5 in
// createAndGoLive); aiSessionSwitch.ts handles the OTHER sessions.
import { doc, updateDoc, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { APP_VERSION } from '../lib/version';
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from '../lib/aiConstants';
import { SESSIONS_COL } from '../lib/firestoreCollections';
import { clearLastSeq, canResumeSession, isSessionDocLive, type SessionDocView } from './aiConnectivityUtils';
import {
  removeSessionRecord, stampSessionRecord, isSameStamp, type AiSessionRecord, type SessionStamp,
} from '../lib/aiSessionRecords';
import { sessionGeneration } from '../account/sessionEnd';
import { endRefusedSession, endUnrecordedSession, readSessionDoc, type OtherCandidate } from './aiSessionSwitch';

/** What startSession goes on with. `prevConsentRead` non-null: resume `sessionId`. */
export interface StartPlan {
  sessionId: string;
  prevConsentRead: boolean | null;
  /** The session doc's recorded `createdAt`: the listener ends the session if it ever differs. Null: none recorded. */
  createdAt: SessionStamp | null;
  /** The `tokenHash` a resumed session's doc already had: that code use is an earlier one. Null for a new session. */
  tokenHash: string | null;
  /** The open product's own live session that names another product: replaced, ended once live. */
  replaced: OtherCandidate | null;
}

/**
 * After S1: resume, replace, or forget a stale record (its cursor and entry go now).
 * First of all, v0.62.2: a doc is this browser's own only if its `createdAt` is the
 * one recorded at the create. Any other is ended, never resumed, and the start goes
 * on with a new session, as when the doc is gone.
 */
export function classifyOwnRecord(
  plan: StartPlan, record: AiSessionRecord, view: SessionDocView, openId: string,
): StartPlan {
  if (view.exists && !isSameStamp(record.createdAt, view.createdAt)) {
    endRefusedSession(openId, record.sessionId);
    return plan;
  }
  if (canResumeSession(true, view, openId, new Date())) {
    return {
      ...plan, sessionId: record.sessionId, prevConsentRead: view.consentRead, createdAt: view.createdAt, tokenHash: view.tokenHash,
    };
  }
  if (isSessionDocLive(view, new Date())) {
    // Live but no longer naming this product: replace it, and end it below.
    return { ...plan, replaced: { sessionId: record.sessionId, productId: openId, productName: record.productName, startedAt: record.startedAt } };
  }
  clearLastSeq(record.sessionId);
  removeSessionRecord(openId, record.sessionId);
  return plan;
}

/**
 * S2: the resume write and what follows it. Returns the plan to go on with (a new
 * id and `prevConsentRead: null` when the doc is gone: create instead), or null to
 * stop (a failed Read → off downgrade, the choice kept; or the account session numbered `account` has ended).
 */
export async function resumeSessionDoc(
  database: Firestore, plan: StartPlan, openId: string, consentRead: boolean, exp: Date, account: number,
): Promise<StartPlan | null> {
  const { sessionId, prevConsentRead } = plan;
  try {
    await updateDoc(doc(database, SESSIONS_COL, sessionId), {
      consentRead, openProductId: openId,
      lastActiveAt: serverTimestamp(), browserConnectedAt: serverTimestamp(), expiresAt: exp,
    });
    if (prevConsentRead && !consentRead) {
      deleteDoc(doc(database, SESSIONS_COL, sessionId, 'snapshot', 'current')).catch(() => {});
    }
  } catch (err: unknown) {
    // The account session has ended: nothing is stored or made. ⚠️ Not when only the open product has changed: what the
    // refusal says about this session still holds, and its copy still has to go.
    if (sessionGeneration() !== account) return null;
    const code = (err as { code?: string })?.code;
    if (code === 'not-found' || code === 'permission-denied') {
      clearLastSeq(sessionId);
      removeSessionRecord(openId, sessionId);
      return { ...plan, sessionId: crypto.randomUUID(), prevConsentRead: null, createdAt: null, tokenHash: null };
    } else if (prevConsentRead && !consentRead) {
      // Turning Read off was refused for another reason. ⚠️ The stored choice stays off, whatever
      // the server still holds: the next start takes it from here, and tries to turn Read off again.
      localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({
        version: AI_CONSENT_VERSION, date: new Date().toISOString(), write: true, read: false,
      }));
      deleteDoc(doc(database, SESSIONS_COL, sessionId, 'snapshot', 'current')).catch(() => {});
      console.error('[AI] Consent downgrade write failed; aborting resume:', err);
      return null;
    } else {
      console.error('[AI] Resume reconciliation failed; proceeding:', err);
    }
  }
  return plan;
}

/** S4: create the session doc. False when the create fails (logged). */
export async function createSessionDoc(
  database: Firestore, sessionId: string, openId: string, consentRead: boolean, exp: Date,
): Promise<boolean> {
  try {
    await setDoc(doc(database, SESSIONS_COL, sessionId), {
      createdAt: serverTimestamp(), lastActiveAt: serverTimestamp(), expiresAt: exp,
      browserConnectedAt: serverTimestamp(), openProductId: openId,
      consentWrite: true, consentRead, lastSeq: 0, appVersion: APP_VERSION,
      appId: 'storymap',
      // aiLastSeenAt intentionally OMITTED: MCP-server-owned. Including
      // it fails the Firestore create rule's hasOnly check.
    });
  } catch (err) {
    console.error('[AI] Session creation failed:', err);
    return false;
  }
  return true;
}

/**
 * S4 in the account session numbered `account`: true when the doc is made and that session is still the current one.
 * A doc whose create is answered after it ended is ended too, and never recorded.
 */
export async function createInSession(
  database: Firestore, sessionId: string, openId: string, consentRead: boolean, exp: Date, account: number,
): Promise<boolean> {
  if (!(await createSessionDoc(database, sessionId, openId, consentRead, exp))) return false;
  if (sessionGeneration() === account) return true;
  endUnrecordedSession(sessionId);
  return false;
}

/**
 * v0.62.2, right after S4: read the new doc back from the server and store its
 * `createdAt` with its id. This is the only place the value is recorded. When the
 * read fails nothing is recorded: the session works now and is not resumed later.
 */
export async function recordCreatedAt(database: Firestore, sessionId: string, openId: string): Promise<SessionStamp | null> {
  try {
    const { createdAt } = await readSessionDoc(database, sessionId);
    if (createdAt) stampSessionRecord(openId, sessionId, createdAt);
    return createdAt;
  } catch (err) {
    console.error('[AI] Could not read the new session back; it will not be resumed later:', err);
    return null;
  }
}

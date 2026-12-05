// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { InviteClaimSettledDetail } from '../types';

/**
 * What the InvitationBanner says about an invitation claim (v0.59.3, WI-3).
 * Every sentence is built from the claim callable's answer and nothing else:
 * rows, no rows, a rejection code, or no answer at all. None reads the
 * invitation document.
 *
 * Kept OUT of `invitationErrors.ts` on purpose (WI-3 plan, W6): that file is
 * a Stryker mutate target serving the owner's send / revoke / resend flows,
 * and a claim code it does not know would fall back to wording a claim must
 * never show. Claim codes are mapped here, in their own function.
 *
 * No sentence here names the work ("product" or otherwise): an invitation can
 * land in another SPERT app, whose noun differs.
 */

/** The claim callable's id for this app (its `claimed[].appId`). Never `TOS_APP_ID` ('spert-story-map'). */
export const THIS_APP_ID = 'spertstorymap';

/**
 * Copied from `APP_NAMES_BY_APP_ID` in
 * `spert-landing-page/functions/src/invitationMailer.tsx` at `da59618`, so the
 * banner names each app as the invitation email does. An id the map does not
 * know is shown raw (WI-3 ruling R5); that cannot happen while the server's
 * `SUPPORTED_APP_IDS` holds exactly these keys.
 */
export const APP_NAMES_BY_APP_ID: Readonly<Partial<Record<string, string>>> = {
  spertahp: 'SPERT AHP',
  spertcfd: 'SPERT CFD',
  ganttapp: 'GanttApp',
  spertforecaster: 'SPERT Forecaster',
  spertstorymap: 'SPERT Story Map',
  spertscheduler: 'SPERT Scheduler',
  myscrumbudget: 'MyScrumBudget',
};

/**
 * The name shown for a claimed row whose name is empty or missing (WI-3 ruling
 * R9): the server's own fallback word, which it applies only to a missing
 * name, so an empty one reaches the client as `''`.
 */
export const UNTITLED = 'Untitled';

/** An own-property lookup, so an id or code such as `constructor` never reads `Object.prototype`. */
function lookup(map: Readonly<Partial<Record<string, string>>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

export function appDisplayName(appId: string): string {
  return lookup(APP_NAMES_BY_APP_ID, appId) ?? appId;
}

/** "A" · "A and B" · "A, B and C". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Outcome 2: rows were claimed, none of them for this app. `apps` are display names, de-duplicated. */
export function claimedElsewhereMessage(apps: readonly string[]): string {
  const where = listNames(apps);
  const open = apps.length > 1 ? 'Open those apps to see them.' : `Open ${where} to see it.`;
  return `Your invitation was accepted in ${where}, not in ${appDisplayName(THIS_APP_ID)}. ${open}`;
}

/** Outcome 5: the 30-second timer fired with no answer. Also the wording for any code not mapped below. */
export const CLAIM_TIMEOUT_MESSAGE =
  "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again.";

/** Outcome 3: the server answered with no rows. A null or empty email reads "the account you signed in with". */
export function claimNoneMessage(email: string | null): string {
  const who = email ? email : 'the account you signed in with';
  return `No pending invitation was found for ${who}. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.`;
}

const TEMPORARY_MESSAGE =
  'A temporary problem stopped the invitation from being accepted. Open the link from your invitation email to try again — the invitation is still pending.';

const CLAIM_ERROR_MESSAGES: Readonly<Partial<Record<string, string>>> = {
  'functions/failed-precondition':
    "Invitations can't be accepted with this sign-in method because its email address isn't verified. Sign in with Google or Microsoft instead.",
  'functions/unauthenticated':
    'Your session expired before the invitation could be accepted. Sign in again, then open the link from your invitation email.',
  'functions/unavailable': TEMPORARY_MESSAGE,
  'functions/internal': TEMPORARY_MESSAGE,
  'functions/deadline-exceeded': TEMPORARY_MESSAGE,
};

/** Outcome 4: the claim was refused. By code only; an unmapped code gets the timeout wording, never the server's message. */
export function claimErrorMessage(code: string): string {
  return lookup(CLAIM_ERROR_MESSAGES, code) ?? CLAIM_TIMEOUT_MESSAGE;
}

/** The `failed` state's sentence. `null` means the timer fired before any answer. */
export function describeClaimFailure(settled: InviteClaimSettledDetail | null): string {
  if (settled === null) return CLAIM_TIMEOUT_MESSAGE;
  if (settled.outcome === 'none') return claimNoneMessage(settled.email);
  return claimErrorMessage(settled.code);
}

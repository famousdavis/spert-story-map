// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { CollaboratorRefusal } from './collaboratorRefusal';

/** The words of Leave product (v0.60.3, A-01). Approved by Orch-A01; change none without approval. */
export const LEAVE_BUTTON = 'Leave product';
export const LEAVE_BUSY = 'Leaving…';
export const LEAVE_TITLE = 'Leave this product?';
export const SHARED_WITH_YOU = 'This product was shared with you.';

export function leaveConfirmBody(name: string): string {
  return `You will no longer see “${name}” or be able to open it. Its owner can add you back at any time, without asking you.`;
}

export function leftNotice(name: string): string {
  return `You left “${name}”.`;
}

/**
 * Why a Leave was refused, in lower case. A refusal is always shown, never swallowed: it is also
 * what makes a later rules rollback visible.
 */
export function leaveRefusalReason(e: unknown): string {
  if (e instanceof CollaboratorRefusal) return e.message;
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'permission-denied') return 'the server refused it';
  if (code === 'unavailable') return 'the server could not be reached';
  return 'something went wrong';
}

export function leaveRefusal(name: string, e: unknown): string {
  return `You couldn’t leave “${name}”: ${leaveRefusalReason(e)}. Nothing was changed.`;
}

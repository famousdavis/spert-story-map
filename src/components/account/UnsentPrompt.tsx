// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useId, useRef } from 'react';
import { KEEP_AND_SIGN_OUT, SIGN_OUT_ANYWAY, STAY_SIGNED_IN, UNSENT_LOST_ADDENDUM, UNSENT_PROMPT } from '../../lib/spert-account';
import type { UnsentQuestion } from '../../lib/AuthProvider';
import { useDialog } from './useDialog';
import { BTN_PRIMARY, BTN_SECONDARY, PANEL, TEXT } from './styles';

/**
 * I9's question (ACCOUNT-CONTRACT §8.1; K8), when a sign-out by choice finds changes the account does not have.
 * "Stay signed in" is the default (focused first, and Escape). "Keep them in this browser and sign out" appears only
 * when at least one product can be held; a write that cannot be held (a delete, a setting, a member change) is named
 * by the lost-changes line inside the prompt.
 */
export default function UnsentPrompt({ question, onChoose }: {
  question: UnsentQuestion;
  onChoose: (c: 'stay' | 'keep' | 'anyway') => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const promptId = useId();
  const stay = useCallback(() => onChoose('stay'), [onChoose]);
  useDialog(ref, stayRef, stay);
  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/40" onClick={e => e.stopPropagation()}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby={promptId} className={PANEL}>
        <p id={promptId} className={`${TEXT} font-medium`}>{UNSENT_PROMPT}</p>
        {question.lost && <p className={TEXT}>{UNSENT_LOST_ADDENDUM}</p>}
        <div className="flex flex-col gap-2">
          <button ref={stayRef} type="button" onClick={stay} className={BTN_PRIMARY}>{STAY_SIGNED_IN}</button>
          {question.canKeep && (
            <button type="button" onClick={() => onChoose('keep')} className={BTN_SECONDARY}>{KEEP_AND_SIGN_OUT}</button>
          )}
          <button type="button" onClick={() => onChoose('anyway')} className={BTN_SECONDARY}>{SIGN_OUT_ANYWAY}</button>
        </div>
      </div>
    </div>
  );
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useId, useRef, useState } from 'react';
import { CLOSE, TERMS_ACCEPT, TERMS_CANCEL, TERMS_CHECKBOX, TERMS_TITLE, termsSentence } from '../../lib/spert-account';
import { SM_WORDS } from '../../account/words';
import Segments from './Segments';

interface TermsDialogProps {
  onAccept: () => void;
  onCancel: () => void;
}

/**
 * The Terms dialog (ACCOUNT-CONTRACT §6.1), the same in all seven apps: it opens before the popup when this browser
 * has no record of the current TOS_VERSION, blocks the page, and the popup opens only after the person agrees. Escape,
 * × and Cancel cancel and show nothing. The sentence (O11) carries the two legal links inline.
 */
export default function TermsDialog({ onAccept, onCancel }: TermsDialogProps) {
  const [agreed, setAgreed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const checkId = useId();

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40" onClick={onCancel}>
      <div
        ref={ref}
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-md outline-none"
      >
        <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-700 px-5 py-3">
          <h2 id={titleId} className="text-sm font-semibold text-gray-900 dark:text-gray-100">{TERMS_TITLE}</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label={CLOSE}
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 text-xl leading-none"
          >
            ×
          </button>
        </div>
        <div className="space-y-4 p-5">
          <p id={descId} className="text-sm text-gray-700 dark:text-gray-300">
            <Segments value={termsSentence(SM_WORDS)} />
          </p>
          <div className="flex items-start gap-2">
            <input
              id={checkId}
              type="checkbox"
              name="termsAgreed"
              checked={agreed}
              onChange={e => setAgreed(e.target.checked)}
              className="mt-0.5 accent-blue-600"
            />
            <label htmlFor={checkId} className="text-sm text-gray-700 dark:text-gray-200 cursor-pointer">{TERMS_CHECKBOX}</label>
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-200 dark:border-gray-700 px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-sm text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100"
          >
            {TERMS_CANCEL}
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={!agreed}
            className="px-3 py-1.5 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {TERMS_ACCEPT}
          </button>
        </div>
      </div>
    </div>
  );
}

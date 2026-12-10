// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog's keyboard (ACCOUNT-CONTRACT §5): focus starts on the title each time `focusKey` changes (every
 * opening, and a switch of view), Escape closes unless `locked` (while a sign-out or a move runs), and Tab stays inside.
 */
export function useDialog(
  dialogRef: RefObject<HTMLElement | null>,
  titleRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  locked = false,
  focusKey: unknown = null,
): void {
  useEffect(() => {
    titleRef.current?.focus();
  }, [titleRef, focusKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = dialogRef.current;
      if (!d) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!locked) onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(d.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !d.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !d.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialogRef, onClose, locked]);
}

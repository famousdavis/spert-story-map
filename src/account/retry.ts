// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useRef } from 'react';

/** The backoff's cap (BUILD-SPEC §9, R3). */
export const RETRY_CAP_MS = 60_000;

/** The wait before retry number `attempt` (0-based): 2, 4, 8, … s, capped at 60 s. */
export function backoffMs(attempt: number): number {
  return Math.min(RETRY_CAP_MS, 2000 * 2 ** Math.max(0, attempt));
}

/**
 * "Will keep trying" must be true (ACCOUNT-CONTRACT §9.4, R3): while `active`, calls `retry` by itself, with no click,
 * on the browser's `online` event and on a backoff (2, 4, 8 … s, capped at 60 s). Stops when `active` turns false.
 * `retry` is read at call time, so the caller may pass a new function each render.
 */
export function useAutoRetry(active: boolean, retry: () => void): void {
  const retryRef = useRef(retry);
  useEffect(() => {
    retryRef.current = retry;
  });
  useEffect(() => {
    if (!active) return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => retryRef.current();
    const schedule = () => {
      timer = setTimeout(() => {
        fire();
        attempt++;
        schedule();
      }, backoffMs(attempt));
    };
    schedule();
    window.addEventListener('online', fire);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', fire);
    };
  }, [active]);
}

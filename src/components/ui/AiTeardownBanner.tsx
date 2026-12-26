// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useEffect, useState } from 'react';
import {
  getPendingAiTeardownSessionId,
  getPendingSessionEnds,
  retryPendingAiTeardown,
  clearPendingAiTeardown,
  AI_TEARDOWN_CHANGED_EVENT,
} from '../../lib/aiSessionTeardown';

/**
 * The frame's caution notice (FRAME26, v0.57.0), in its notices slot. "Try again" keeps its own look; "Dismiss" is
 * `.sf-notice-dismiss`.
 *
 * B-04 — tell the user, in plain words, when sign-out could NOT end their
 * Connect AI session on the server (e.g. they were offline). Mounted once in
 * the frame's notices slot (AppShell, a layout route around every page), so it shows on whichever page the user lands on
 * after signing out. Returns null when there is nothing pending.
 *
 * It retries the teardown on mount and whenever the browser comes back online,
 * so in the common offline-then-online case it clears itself with no user
 * action. The message explains what the paired AI can still do and how to end
 * the session for sure.
 *
 * B15: the same retry also ends the sessions parked on the silent list (ended
 * because another product's session started, server not reached). That list
 * never shows the banner, which speaks about signing out.
 */
export default function AiTeardownBanner() {
  const [pending, setPending] = useState<boolean>(
    () => getPendingAiTeardownSessionId() !== null,
  );
  const [retrying, setRetrying] = useState(false);

  const refresh = useCallback(() => {
    setPending(getPendingAiTeardownSessionId() !== null);
  }, []);

  const retry = useCallback(async () => {
    if (!getPendingAiTeardownSessionId() && !getPendingSessionEnds().length) { refresh(); return; }
    setRetrying(true);
    try {
      await retryPendingAiTeardown();
    } finally {
      setRetrying(false);
      refresh();
    }
  }, [refresh]);

  useEffect(() => {
    // Re-read when the marker is set/cleared in THIS tab (custom event) or in
    // another tab (storage event), and retry automatically when back online.
    let active = true;
    const onChanged = () => refresh();
    const onOnline = () => { void retry(); };
    window.addEventListener(AI_TEARDOWN_CHANGED_EVENT, onChanged);
    window.addEventListener('storage', onChanged);
    window.addEventListener('online', onOnline);
    // Best-effort retry on load (covers "end the teardown on the next load").
    // Driven off the synchronous effect path: the only setState (refresh) runs
    // AFTER the await, so it never fires synchronously inside the effect.
    void (async () => {
      await retryPendingAiTeardown();
      if (active) refresh();
    })();
    return () => {
      active = false;
      window.removeEventListener(AI_TEARDOWN_CHANGED_EVENT, onChanged);
      window.removeEventListener('storage', onChanged);
      window.removeEventListener('online', onOnline);
    };
  }, [refresh, retry]);

  if (!pending) return null;

  return (
    <div className="sf-notice sf-notice--caution" role="alert" aria-live="assertive">
      <div className="flex-1">
        <p className="font-medium">
          Your AI assistant may still be connected.
        </p>
        <p>
          Signing out could not reach the server to end your Connect AI
          session. Until it does, a paired AI assistant can still read and
          change your last-open product. Story Map keeps trying whenever you
          are online, and you can retry now with Try again. Otherwise the
          session ends on its own: seven days after it was last used, and 30
          days after you connected at the latest.
        </p>
      </div>
      <div className="flex flex-col items-end gap-1 flex-shrink-0">
        <button
          onClick={() => void retry()}
          disabled={retrying}
          className="text-xs font-medium px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white transition-colors"
        >
          {retrying ? 'Trying…' : 'Try again'}
        </button>
        <button
          type="button"
          onClick={() => { clearPendingAiTeardown(); refresh(); }}
          className="sf-notice-dismiss"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

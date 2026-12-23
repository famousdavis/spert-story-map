// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useContext } from 'react';
import { ConnectAiActionsContext, ConnectAiStatusContext, type ConnectAiStatus } from './connectAiNav';

/** The dot's size and its right margin, both 6 px, in this one place. `.sf-tab` has no gap, so the dot carries its own. */
const DOT = 'mr-1.5 h-1.5 w-1.5 rounded-full';

function hoverText(status: ConnectAiStatus | null): string {
  if (!status) return 'Open a product to connect an AI assistant';
  return status.live ? 'AI session active' : 'Connect an AI assistant';
}

/**
 * Connect AI in the frame's navigation row, just left of Settings and looking like it, on every page. One `<button>` in
 * every state, so keyboard focus is never lost when a product opens or a session starts. With no product open it is
 * unavailable: `aria-disabled`, never `disabled`, so Tab still reaches it and its `title` can say why. With a session it
 * reads "AI" after a dot: the accent colour, pulsing, while the AI is at work, else the muted grey, still. Its name is
 * its visible word; it is never the current page.
 */
export default function ConnectAiButton() {
  const status = useContext(ConnectAiStatusContext);
  const { press } = useContext(ConnectAiActionsContext);
  return (
    <button
      type="button"
      className="sf-tab"
      aria-disabled={status ? undefined : true}
      title={hoverText(status)}
      onClick={() => { if (status) press(); }}
    >
      {status?.live && (
        <span
          aria-hidden="true"
          className={`${DOT} ${status.active ? 'bg-[var(--sf-accent)] animate-pulse' : 'bg-[var(--sf-text-muted)]'}`}
        />
      )}
      {status?.live ? 'AI' : 'Connect AI'}
    </button>
  );
}

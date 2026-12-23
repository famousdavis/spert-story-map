// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useEffect, useRef, useCallback } from 'react';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { callGeneratePairingCode } from '../../lib/callables';
import { functionsInstance } from '../../lib/firebase';
import { CONNECT_AI_SETUP_URL } from '../../lib/constants';
import { buildCopyPrompt } from './copyPrompt';
import { codeUsedLine } from './codeUsedLine';
import type { AiSessionState } from '../../hooks/useAiConnectivity';

interface ConnectPanelProps {
  open: boolean;
  onClose: () => void;
  sessionState: AiSessionState;
  onChangePermissions: (consentRead: boolean) => Promise<boolean>;
  onDisconnect: () => Promise<void>;
}

// The panel's four buttons, all at 14 px. A copy button's width is fixed, so nothing moves when it says "Copied".
const OUTLINED = 'rounded border border-gray-200 dark:border-gray-700 py-1.5 text-sm hover:bg-gray-50 dark:hover:bg-gray-800';
const COPY_CODE = `${OUTLINED} w-28 whitespace-nowrap text-gray-700 dark:text-gray-200 disabled:opacity-40`;
const COPY_PROMPT = 'w-48 rounded border border-transparent bg-blue-600 py-1.5 text-sm font-medium whitespace-nowrap text-white '
  + 'hover:bg-blue-700 disabled:opacity-40';

/** Whether an AI is connected and, under it, that one used the code (every time, and until the session ends). */
function AiStatus({ aiConnected, codeUse }: Pick<AiSessionState, 'aiConnected' | 'codeUse'>) {
  return (
    <div>
      <div className="flex items-center gap-2 text-xs">
        <span className={`w-2 h-2 rounded-full ${aiConnected ? 'bg-blue-500 animate-pulse' : 'bg-gray-300 dark:bg-gray-600'}`} />
        <span className="text-gray-600 dark:text-gray-300">{aiConnected ? 'AI connected' : 'Waiting for AI…'}</span>
      </div>
      {/* Always here, so a screen reader hears the line when it appears, and always as high as the line's gap and two lines
          (48 px), so nothing in the panel moves. */}
      <div role="status" className="min-h-12 pt-2">
        {codeUse && <p className="text-gray-600 dark:text-gray-300">{codeUsedLine(codeUse.at)}</p>}
      </div>
    </div>
  );
}

export default function ConnectPanel({
  open, onClose, sessionState, onChangePermissions, onDisconnect,
}: ConnectPanelProps) {
  const [code, setCode] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeError, setCodeError] = useState(false);
  const [copied, setCopied] = useState<'code' | 'prompt' | null>(null);
  const [permError, setPermError] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const refreshTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const sessionId = sessionState.sessionId;
  // B15 R-5: no session, no panel. The layout also passes `open` only while the
  // session belongs to the open product: after a history jump the panel's first
  // render on the new product still carries the old session.
  const panelOpen = open && !!sessionId;
  // This component stays mounted while the panel is closed: a question left open goes with the panel, and does not
  // come back with the next one.
  if (!panelOpen && confirming) setConfirming(false);

  // The session the panel shows now, read when a code request returns.
  const sessionIdRef = useRef(sessionId);
  useEffect(() => { sessionIdRef.current = sessionId; }, [sessionId]);

  const fetchCode = useCallback(async () => {
    if (!functionsInstance || !sessionId) { setCodeError(true); return; }
    setCodeLoading(true);
    setCodeError(false);
    let c: string | null = null;
    try {
      ({ code: c } = await callGeneratePairingCode(sessionId));
    } catch { /* c stays null */ }
    // B15: a code that returns after the session changed is for a session this
    // panel no longer shows. Drop it; the request for the current one sets the state.
    if (sessionIdRef.current !== sessionId) return;
    if (c === null) setCodeError(true); else setCode(c);
    setCodeLoading(false);
  }, [sessionId]);

  // Fetch a fresh code when the panel opens with an active session.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetchCode sets state; intentional fetch on open
    if (open && sessionId) fetchCode();
  }, [open, sessionId, fetchCode]);

  // Auto-refresh every 10 min, suppressed while the AI is actively connected.
  useEffect(() => {
    if (!open || !sessionId || sessionState.aiConnected) return;
    refreshTimerRef.current = setInterval(fetchCode, 10 * 60 * 1000);
    return () => { if (refreshTimerRef.current) clearInterval(refreshTimerRef.current); };
  }, [open, sessionId, sessionState.aiConnected, fetchCode]);

  const copy = async (kind: 'code' | 'prompt') => {
    if (!code) return;
    const text = kind === 'code' ? code : buildCopyPrompt(code);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Clipboard blocked (permissions / insecure context) — user can select manually.
    }
  };

  const handleToggleRead = async () => {
    const ok = await onChangePermissions(!sessionState.consentRead);
    if (!ok) {
      setPermError(true);
      setTimeout(() => setPermError(false), 3000);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    await onDisconnect();
    setDisconnecting(false);
    onClose();
  };

  const codeReady = !!code && !codeLoading;
  // "Copy code" emits the canonical WORD-NNNNNNNNNN (a word and 10 digits); the display
  // uses an interpunct.
  const displayCode = code ? code.replace('-', ' · ') : '';

  return (
    <>
      <Modal open={panelOpen} onClose={onClose} title="AI session active">
        <div className="space-y-4 text-sm">
          {sessionState.notice && (
            <p className="text-gray-700 dark:text-gray-200 bg-blue-50 dark:bg-blue-900/30 rounded-md px-3 py-2">
              {sessionState.notice}
            </p>
          )}
          <div>
            <p className="text-gray-500 dark:text-gray-400 text-xs mb-1">Session code</p>
            {codeError ? (
              <div className="flex items-center gap-2">
                <span className="text-red-600 dark:text-red-400 text-xs">Couldn’t generate a code.</span>
                <button onClick={fetchCode} className="text-xs text-blue-600 hover:underline dark:text-blue-400">Retry</button>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-2">
                <span className="font-mono text-lg tracking-wide whitespace-nowrap text-gray-900 dark:text-gray-100">
                  {codeReady ? displayCode : '••••• · ••••••••••'}
                </span>
                <div className="flex items-center gap-3">
                  <button onClick={() => copy('code')} disabled={!codeReady} className={COPY_CODE}>
                    {copied === 'code' ? 'Copied' : 'Copy code'}
                  </button>
                  <button onClick={() => copy('prompt')} disabled={!codeReady} className={COPY_PROMPT}>
                    {copied === 'prompt' ? 'Copied' : 'Copy prompt for your AI'}
                  </button>
                </div>
              </div>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {codeLoading ? 'Generating code…' : 'Valid 15 min · refreshes automatically'}
            </p>
            {/* The arrow's leading space is inside its no-wrap span, so "↗" never starts a line alone. The space before the
                hidden words is its own text node: inside their span, the link's name would lose it (as in `AppNav`). */}
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              First time with this AI? See the{' '}
              <a
                href={CONNECT_AI_SETUP_URL} target="_blank" rel="noopener noreferrer"
                className="text-blue-600 hover:underline dark:text-blue-400"
              >
                Connect AI setup page<span aria-hidden="true" className="whitespace-nowrap"> ↗</span>{' '}
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </p>
          </div>

          <p className="text-gray-600 dark:text-gray-300">
            Paste this into your AI chatbot. It will ask you what to build before doing anything.
          </p>

          <p className="text-xs text-amber-700 dark:text-amber-400">
            ⚠ Don’t switch products while the AI is building.
          </p>

          <AiStatus aiConnected={sessionState.aiConnected} codeUse={sessionState.codeUse} />

          <div className="flex items-center justify-between pt-2 border-t border-gray-100 dark:border-gray-800">
            <div className="text-xs text-gray-600 dark:text-gray-300">
              Permissions: <span className="font-medium">Write</span>
              {sessionState.consentRead && <span> · <span className="font-medium">Read</span></span>}
            </div>
            <button
              onClick={handleToggleRead}
              className="text-xs text-blue-600 hover:underline dark:text-blue-400"
            >
              {sessionState.consentRead ? 'Turn off Read' : 'Turn on Read'}
            </button>
          </div>
          {permError && <p className="text-xs text-red-600 dark:text-red-400">Couldn’t update permissions. Try again.</p>}

          <div className="flex items-center justify-between pt-2">
            <button
              onClick={() => setConfirming(true)} disabled={disconnecting}
              className={`${OUTLINED} px-3 text-red-600 dark:text-red-400 disabled:opacity-50`}
            >
              {disconnecting ? 'Disconnecting…' : 'Disconnect'}
            </button>
            <button onClick={onClose} className={`${OUTLINED} px-4 text-gray-700 dark:text-gray-200`}>Done</button>
          </div>
        </div>
      </Modal>
      {/* Beside the panel's Modal and after it, with `onClose` inline: Escape then closes the question alone. */}
      <ConfirmDialog
        open={panelOpen && confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => { void handleDisconnect(); }}
        title="End this AI session?"
        message="The AI will no longer be able to change this product. To use an AI again, press Connect AI to start a new session."
        confirmLabel="Disconnect"
      />
    </>
  );
}

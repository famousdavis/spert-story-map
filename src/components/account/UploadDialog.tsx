// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useId, useRef, useState } from 'react';
import { useAuth } from '../../lib/AuthProvider';
import { useAccount } from '../../contexts/accountContext';
import { closeResult, moveItems, type MoveResult } from '../../account/upload';
import type { Candidate } from '../../account/perAccount';
import { SM_WORDS } from '../../account/words';
import {
  CLOSE, KEEP_A_COPY, KEEP_A_COPY_NOTE, MAY_ALREADY_BE_IN_ACCOUNT, MOVING, NOT_NOW, REASON_FAILED, SAVED_WHILE_SIGNED_IN,
  SELECT_ALL, couldNotMoveText, firstVisitText, fromSharedItem, lastEdited, moveButton, movedText, unsentChangesTo,
  uploadText, uploadTitle,
} from '../../lib/spert-account';
import Segments from './Segments';
import { useDialog } from './useDialog';
import { allOwnHeld, displayName, prefsNotCarriedText, summarise } from './uploadText';
import { BTN_PRIMARY, BTN_SECONDARY, CLOSE_X, MUTED, OVERLAY, TEXT, TITLE } from './styles';

type Phase = 'choose' | 'moving' | 'result';

/** A failed move's reason; a move skipped because the item changed since an earlier attempt did not go through. */
const reasonOf = (r: MoveResult): string | null =>
  r.status === 'failed' ? r.reason : r.status === 'skipped' && r.why === 'changed-since-attempt' ? REASON_FAILED : null;

function when(c: Candidate): string {
  const t = c.src === 'unsent' ? c.heldAt : c.updatedAt ? Date.parse(c.updatedAt) : NaN;
  return t !== undefined && Number.isFinite(t) ? lastEdited(new Date(t).toLocaleString()) : '';
}

function markers(c: Candidate): string[] {
  const out: string[] = [];
  if (c.mayAlready) out.push(MAY_ALREADY_BE_IN_ACCOUNT);
  if (c.src === 'held') out.push(SAVED_WHILE_SIGNED_IN);
  if (c.src === 'unsent' && c.shared) out.push(fromSharedItem(SM_WORDS));
  return out;
}

function Row({ c, id, checked, disabled, onToggle }: {
  c: Candidate; id: string; checked: boolean; disabled: boolean; onToggle: () => void;
}) {
  const name = displayName(c.name);
  const details = [when(c), ...markers(c)].filter(Boolean);
  return (
    <li className="flex items-start gap-2 py-1">
      <input id={id} name="moveProduct" type="checkbox" checked={checked} onChange={onToggle} disabled={disabled} className="mt-1 accent-blue-600" />
      <label htmlFor={id} className="text-sm text-gray-800 dark:text-gray-200">
        <span className="font-medium">{c.src === 'unsent' ? unsentChangesTo(name) : name}</span>
        {details.length > 0 && <span className="block text-xs text-gray-600 dark:text-gray-400">{details.join(' · ')}</span>}
      </label>
    </li>
  );
}

function ResultScreen({ results, email, keep, setKeep, onClose }: {
  results: MoveResult[]; email: string; keep: boolean; setKeep: (v: boolean) => void; onClose: () => void;
}) {
  const keepId = useId();
  const s = summarise(results, reasonOf);
  return (
    <div className={`space-y-3 ${TEXT}`}>
      {s.moved > 0 && <p role="status">{movedText(s.moved, email, SM_WORDS)}</p>}
      {s.moved > 0 && (
        <div className="flex items-start gap-2">
          <input id={keepId} name="keepCopy" type="checkbox" checked={keep} onChange={e => setKeep(e.target.checked)} className="mt-1 accent-blue-600" />
          <label htmlFor={keepId}>
            {KEEP_A_COPY}
            <span className={`block ${MUTED}`}>{KEEP_A_COPY_NOTE}</span>
          </label>
        </div>
      )}
      {s.prefsRefused > 0 && <p>{prefsNotCarriedText(s.prefsRefused)}</p>}
      {s.failed.length > 0 && (
        <div role="alert">
          <p>{couldNotMoveText(s.failed.length, SM_WORDS)}</p>
          <ul className="list-disc pl-5">
            {s.failed.map((f, i) => <li key={i}>{f.name}: {f.reason}</li>)}
          </ul>
        </div>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className={BTN_PRIMARY}>{CLOSE}</button>
      </div>
    </div>
  );
}

/**
 * Moving this browser's products into the account (ACCOUNT-CONTRACT §7.3, §7.4; D6, D9). Nothing is ticked at first.
 * Each ticked row becomes a NEW product in the account (account/upload.ts); its browser copy leaves only at the result
 * screen's Close, and only if it still matches (R1), unless "Keep a copy in this browser" is ticked. The dialog cannot
 * be closed while the move runs.
 *
 * It starts afresh at every opening and for every person (review -03): its state is keyed by the opening and the uid,
 * so a result screen or a "Moving…" left by a session that ended is never shown to the next one.
 */
export default function UploadDialog() {
  const { user } = useAuth();
  const { upload } = useAccount();
  if (!upload.open || !user) return null;
  return <OpenUploadDialog key={`${upload.opening}:${user.uid}`} />;
}

function OpenUploadDialog() {
  const { user, session } = useAuth();
  // Kept from the window's opening: a move belongs to the account session of the page it was opened on.
  const [account] = useState(session);
  const { upload, closeUpload, phase: perAccount, refreshCandidates, bumpList } = useAccount();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [phase, setPhase] = useState<Phase>('choose');
  const [results, setResults] = useState<MoveResult[]>([]);
  const [keep, setKeep] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const selectAllId = useId();
  const candidates = perAccount?.candidates ?? [];

  const close = useCallback(async () => {
    if (phase === 'moving') return;
    if (phase === 'result' && user) {
      const keepKeys = new Set(keep ? results.map(r => r.key) : []);
      await closeResult(user.uid, results, keepKeys);
      bumpList();
      await refreshCandidates();
    }
    setTicked(new Set());
    setPhase('choose');
    setResults([]);
    setKeep(false);
    closeUpload();
  }, [phase, user, keep, results, bumpList, refreshCandidates, closeUpload]);

  useDialog(ref, titleRef, () => void close(), phase === 'moving', `${upload.open}:${phase}`);

  if (!upload.open || !user) return null;
  const email = user.email ?? '';

  const toggle = (key: string) => setTicked(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  const move = async () => {
    setPhase('moving');
    const chosen = candidates.filter(c => ticked.has(c.key)).map(c => ({ src: c.src, id: c.id }));
    setResults(await moveItems(user.uid, chosen, { session: account }));
    setPhase('result');
  };

  return (
    <div className={OVERLAY} onClick={() => void close()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-sf="upload"
        onClick={e => e.stopPropagation()}
        className="relative bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg outline-none p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className={TITLE}>{uploadTitle(SM_WORDS)}</h2>
          {phase !== 'moving' && <button type="button" onClick={() => void close()} aria-label={CLOSE} className={CLOSE_X}>×</button>}
        </div>
        {phase === 'result' ? (
          <ResultScreen results={results} email={email} keep={keep} setKeep={setKeep} onClose={() => void close()} />
        ) : (
          <>
            {upload.d10 && <p className={TEXT}><Segments value={firstVisitText(SM_WORDS)} /></p>}
            <p className={TEXT}>{uploadText(email, SM_WORDS, allOwnHeld(candidates))}</p>
            <div className="flex items-center gap-2">
              <input
                id={selectAllId}
                name="selectAll"
                type="checkbox"
                checked={candidates.length > 0 && ticked.size === candidates.length}
                onChange={e => setTicked(e.target.checked ? new Set(candidates.map(c => c.key)) : new Set())}
                disabled={phase !== 'choose' || candidates.length === 0}
                className="accent-blue-600"
              />
              <label htmlFor={selectAllId} className="text-sm text-gray-800 dark:text-gray-200">{SELECT_ALL}</label>
            </div>
            <ul className="max-h-72 overflow-y-auto">
              {candidates.map(c => (
                <Row key={c.key} c={c} id={`${titleId}-${c.key}`} checked={ticked.has(c.key)} disabled={phase !== 'choose'} onToggle={() => toggle(c.key)} />
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => void close()} disabled={phase === 'moving'} className={BTN_SECONDARY}>{NOT_NOW}</button>
              <button type="button" onClick={() => void move()} disabled={phase !== 'choose' || ticked.size === 0} className={BTN_PRIMARY}>
                {phase === 'moving' ? MOVING : moveButton(ticked.size, SM_WORDS)}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

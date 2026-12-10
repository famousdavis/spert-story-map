// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useId, useRef } from 'react';
import type { User } from 'firebase/auth';
import { useAuth } from '../../lib/AuthProvider';
import { useAccount } from '../../contexts/accountContext';
import { SM_WORDS } from '../../account/words';
import {
  ACCOUNT_SIGNED_IN_TITLE, ACCOUNT_SIGNED_OUT_TITLE, CLOSE, MICROSOFT_NOTE, NO_FIREBASE_TEXT, REVIEW, SETUP_FAILED,
  SIGN_IN_WITH_GOOGLE, SIGN_IN_WITH_MICROSOFT, SIGN_OUT, SIGNING_IN, SIGNING_OUT,
  accountFullName, accountSavedText, accountSignedOutText, candidatesText, chipFirstName, signInErrorMessage,
  signOutHint, type Provider,
} from '../../lib/spert-account';
import { GoogleIcon, MicrosoftIcon } from '../auth/AuthProviderLogos';
import Segments from './Segments';
import UnsentPrompt from './UnsentPrompt';
import { useSignIn } from './useSignIn';
import { useDialog } from './useDialog';
import { BTN_SECONDARY, CLOSE_X, ERROR, LINK_BUTTON, MUTED, OVERLAY, PANEL, TEXT, TITLE } from './styles';

const BRAND = '#0070f3';

function ProviderButton({ provider, busy, disabled, onClick }: {
  provider: Provider; busy: Provider | null; disabled: boolean; onClick: () => void;
}) {
  const label = provider === 'google' ? SIGN_IN_WITH_GOOGLE : SIGN_IN_WITH_MICROSOFT;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy !== null}
      className="flex-1 basis-0 flex items-center justify-center gap-2 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {provider === 'google' ? <GoogleIcon /> : <MicrosoftIcon />}
      {busy === provider ? SIGNING_IN : label}
    </button>
  );
}

function SignedOutBody() {
  const { firebaseAvailable } = useAuth();
  const { error, busy, signIn } = useSignIn();
  return (
    <>
      <p className={TEXT}><Segments value={accountSignedOutText(SM_WORDS)} /></p>
      <div className="flex gap-2">
        <ProviderButton provider="google" busy={busy} disabled={!firebaseAvailable} onClick={() => void signIn('google')} />
        <ProviderButton provider="microsoft" busy={busy} disabled={!firebaseAvailable} onClick={() => void signIn('microsoft')} />
      </div>
      <p className={MUTED}>{MICROSOFT_NOTE}</p>
      {!firebaseAvailable && <p className={MUTED}>{NO_FIREBASE_TEXT}</p>}
      {error && <div role="alert" className={ERROR}><Segments value={error} /></div>}
    </>
  );
}

function IdentityCard({ user }: { user: User }) {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-gray-50 dark:bg-gray-900 p-3">
      <span
        className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-white text-sm font-medium"
        style={{ backgroundColor: BRAND }}
        aria-hidden="true"
      >
        {(chipFirstName(user.displayName, user.email)[0] ?? '?').toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{accountFullName(user.displayName, user.email)}</p>
        <p className={`${MUTED} truncate`}>{user.email}</p>
      </div>
    </div>
  );
}

function SignedInBody({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const { setupFailed, signingOut } = useAuth();
  const { phase, openUpload } = useAccount();
  const listed = phase?.candidates.length ?? 0;
  const counted = phase?.counted ?? 0;
  return (
    <>
      <IdentityCard user={user} />
      <p className={TEXT}>{accountSavedText(SM_WORDS)}</p>
      {listed > 0 && (
        <p className={TEXT}>
          {counted > 0 && <>{candidatesText(counted, SM_WORDS)} </>}
          <button type="button" onClick={openUpload} className={LINK_BUTTON}>{REVIEW}</button>
        </p>
      )}
      {setupFailed && (
        <div role="alert" className={ERROR}>
          <Segments value={signInErrorMessage(SETUP_FAILED, 'google', SM_WORDS) ?? []} />
        </div>
      )}
      <div className="space-y-2">
        <button type="button" onClick={onSignOut} disabled={signingOut} className={BTN_SECONDARY}>
          {signingOut ? SIGNING_OUT : SIGN_OUT}
        </button>
        <p className={MUTED}><Segments value={signOutHint(SM_WORDS)} /></p>
      </div>
    </>
  );
}

/**
 * The Account dialog (ACCOUNT-CONTRACT §5), the chip's one dialog: `role="dialog"`, `aria-modal`, labelled by its
 * title, where focus starts at every opening (and when it switches view); ×, Escape or the backdrop close it, and
 * focus returns to the chip. It stays open through a sign-in, switching to its signed-in view, unless the upload offer
 * opens. No radios, no settings.
 */
export default function AccountDialog() {
  const { status, user, signOutByChoice, resolveUnsent, unsent, signingOut, signingIn } = useAuth();
  const { dialogOpen, closeAccountDialog } = useAccount();
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const signedIn = status === 'signedIn' && user !== null;
  const locked = signingOut || signingIn !== null || unsent !== null;
  const close = useCallback(() => closeAccountDialog(), [closeAccountDialog]);
  useDialog(ref, titleRef, close, locked, `${dialogOpen}:${signedIn}`);

  if (!dialogOpen || status === 'restoring') return null;

  const handleSignOut = async () => {
    if ((await signOutByChoice()) === 'done') closeAccountDialog();
  };
  const choose = async (c: 'stay' | 'keep' | 'anyway') => {
    await resolveUnsent(c);
    if (c !== 'stay') closeAccountDialog();
  };

  return (
    <div className={OVERLAY} onClick={() => { if (!locked) closeAccountDialog(); }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-sf="account"
        onClick={e => e.stopPropagation()}
        className={PANEL}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className={TITLE}>
            {signedIn ? ACCOUNT_SIGNED_IN_TITLE : ACCOUNT_SIGNED_OUT_TITLE}
          </h2>
          <button type="button" onClick={closeAccountDialog} aria-label={CLOSE} className={CLOSE_X}>×</button>
        </div>
        {signedIn && user ? <SignedInBody user={user} onSignOut={() => void handleSignOut()} /> : <SignedOutBody />}
      </div>
      {unsent && <UnsentPrompt question={unsent} onChoose={c => void choose(c)} />}
    </div>
  );
}

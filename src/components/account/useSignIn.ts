// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useState } from 'react';
import { useAuth } from '../../lib/AuthProvider';
import { signInErrorMessage, type Provider, type Segments } from '../../lib/spert-account';
import { SM_WORDS } from '../../account/words';

/**
 * The one way to start a sign-in (ACCOUNT-CONTRACT §6.3, T11): the Account dialog and the invitation banner both use
 * it, so both show the module's words for every failure code, and nothing is swallowed. The next attempt clears the
 * error. A cancelled Terms dialog shows nothing.
 */
export function useSignIn(): { error: Segments | null; busy: Provider | null; signIn: (provider: Provider) => Promise<void> } {
  const { requestSignIn, signingIn } = useAuth();
  const [error, setError] = useState<Segments | null>(null);

  const signIn = useCallback(async (provider: Provider) => {
    setError(null);
    const r = await requestSignIn(provider);
    if ('ok' in r && !r.ok) setError(signInErrorMessage(r.code, provider, SM_WORDS));
  }, [requestSignIn]);

  return { error, busy: signingIn ?? null, signIn };
}

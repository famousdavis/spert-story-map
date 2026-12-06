// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  OAuthProvider,
} from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, getDb, isFirebaseAvailable } from './firebase';
import { claimPendingInvitationsAndNotify } from './claimPendingInvitations';
import { signOutCleanup } from './signOutCleanup';
import { endAiSessionForSignOut } from './aiSessionTeardown';
import { clearTermsSignOutNotice, setTermsSignOutNotice } from './termsSignOutNotice';
import {
  isTosAcceptedLocally,
  isTosAcceptedInFirestore,
  writeTosAcceptance,
  cacheTosAcceptance,
  clearTosAcceptance,
} from './tosHelpers';
import { denormalizeLastFirst } from './auth-name';
import { sanitizeForFirestore } from './firestoreUtils';
import { PROFILES_COL } from './firestoreCollections';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  firebaseAvailable: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithMicrosoft: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(isFirebaseAvailable); // No loading if Firebase not configured
  // B-04: the previous auth state, so onAuthStateChanged can tell a real
  // signed-in → null transition (sign-out, including from another tab or a
  // token that cannot refresh) from a cold load where no one was signed in.
  // Only a transition ends the Connect AI session; a cold null must not, or a
  // local-mode session would be torn down on every page load.
  const previousUserRef = useRef<User | null>(null);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, async (firebaseUser) => {
      setLoading(false);

      const db = getDb();
      if (firebaseUser && db) {
        // A sign-in clears the notice of an earlier Terms sign-out (v0.55.16, R81); the
        // branches below set it again if this one fails too.
        clearTermsSignOutNotice();

        // ── Profile dual-write ──────────────────────────────────────────────
        const normalizedName = denormalizeLastFirst(firebaseUser.displayName || '');
        const normalizedEmail = (firebaseUser.email || '').toLowerCase();
        const photoURL = firebaseUser.photoURL ?? null;
        const profilePayload = {
          displayName: normalizedName,
          email: normalizedEmail,
          photoURL,
        };
        try {
          // Per-app profile (Lesson 29: sentinel merged after sanitize)
          await setDoc(
            doc(db, PROFILES_COL, firebaseUser.uid),
            { ...sanitizeForFirestore(profilePayload), updatedAt: serverTimestamp() },
            { merge: true },
          );
          // Suite-wide profile: read by uid, for names and emails (MemberRow's fallback here, and
          // other SPERT apps). Invitees are found through Firebase Auth, not this document (landing v2.6.3).
          // The current instance again, after the await (v0.62.0 replaces it at a sign-out).
          await setDoc(
            doc(getDb() ?? db, 'spertsuite_profiles', firebaseUser.uid),
            { ...sanitizeForFirestore(profilePayload), updatedAt: serverTimestamp() },
            { merge: true },
          );
        } catch (e) {
          console.error('Failed to upsert profile:', e instanceof Error ? e.message : 'Unknown error');
        }

        // ── ToS check ───────────────────────────────────────────────────────
        // UNCHANGED from v0.26.4 — do NOT add any emailVerified wrapper here.
        // ToS validation runs for ALL authenticated users regardless of verification.
        if (isTosAcceptedLocally()) {
          try {
            const providerData = firebaseUser.providerData?.[0];
            const authProvider = providerData?.providerId || 'unknown';
            await writeTosAcceptance(firebaseUser.uid, authProvider);
          } catch (e) {
            console.error('Failed to write ToS acceptance:', e instanceof Error ? e.message : 'Unknown error');
          }
        } else {
          // Returning user check: verify ToS acceptance in Firestore
          try {
            const accepted = await isTosAcceptedInFirestore(firebaseUser.uid);
            if (accepted) {
              cacheTosAcceptance();
            } else {
              // ToS outdated or missing — sign out. The notice is set first, so a
              // cleanup that throws still leaves it (v0.55.16).
              clearTosAcceptance();
              setTermsSignOutNotice();
              await signOutCleanup();
              return;
            }
          } catch (e) {
            console.error('Failed to check ToS acceptance:', e instanceof Error ? e.message : 'Unknown error');
            // Cannot verify ToS — sign out to prevent bypass. Also reached when the
            // cleanup above throws.
            clearTosAcceptance();
            setTermsSignOutNotice();
            await signOutCleanup();
            return;
          }
        }

        // ── Claim pending invitations ───────────────────────────────────────
        // Runs AFTER ToS check succeeds. Stale-ToS/error paths return above.
        // Covers both fresh sign-in and cached-session page load. It runs
        // before setUser below, so it never throws synchronously
        // (lib/claimPendingInvitations.ts).
        claimPendingInvitationsAndNotify(firebaseUser);
      }

      // B-04: end any Connect AI session on a signed-in → null transition that
      // did NOT go through signOutCleanup — another tab signing out, or a token
      // that cannot refresh. On an explicit sign-out, signOutCleanup already ran
      // endAiSessionForSignOut and firebaseSignOut then fires this; by now the
      // session id is gone, so this call does no server work AND, by design,
      // leaves any failure marker that run parked untouched (it does not clear
      // it — see aiSessionTeardown). The transition guard skips a cold load for
      // a never-signed-in (e.g. local-mode) user so its session is not torn down.
      if (!firebaseUser) {
        if (previousUserRef.current) void endAiSessionForSignOut();
        previousUserRef.current = null;
      } else {
        previousUserRef.current = firebaseUser;
      }

      setUser(firebaseUser);
    });
  }, []);

  const signInWithGoogle = async () => {
    if (!auth) return;
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  };

  const signInWithMicrosoft = async () => {
    if (!auth) return;
    const provider = new OAuthProvider('microsoft.com');
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  };

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      firebaseAvailable: isFirebaseAvailable,
      signInWithGoogle,
      signInWithMicrosoft,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- co-located hook for provider
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useContext, useState, useEffect } from 'react';
import { createLocalStorageDriver, createFirestoreDriver } from './storageDriver';
import { isFirebaseAvailable } from './firebase';
import { useAuth } from './AuthProvider';
import { registerDriverCleanup, clearDriverCleanup } from './driverCleanupRegistry';
import { setStorageNamespace } from './storage';
import type { StorageDriver, StorageMode } from '../types';

interface StorageContextValue {
  driver: StorageDriver | null;
  /**
   * 'cloud' exactly while a settled signed-in person's account driver is in use, else 'local' (v0.62.0: derived; there
   * is no stored mode). "Signed in" and "cloud" are the same thing now, so every consumer may read either.
   */
  mode: StorageMode;
  isCloudAvailable: boolean;
  storageReady: boolean;
}

const StorageContext = createContext<StorageContextValue | null>(null);

/**
 * Which driver the account state asks for: none while restoring (I10), the account's once settled, else the browser's.
 * An account driver stops with its session (`firestoreDriver.ts`), so the session is part of the key: the same person
 * signing in again gets a new one.
 */
function wantedKey(status: string, uid: string | undefined, session: number): string | null {
  if (status === 'restoring' && isFirebaseAvailable) return null;
  return status === 'signedIn' && uid ? `cloud:${session}:${uid}` : 'local';
}

/**
 * The three driver states (ACCT26, BUILD-SPEC §3, L-22):
 * - Firebase present, the hint present, not yet settled: NO driver. The frame draws, each page shows its own loading
 *   words, the chip shows Restoring.
 * - Settled signed in: `createFirestoreDriver(uid, session)`.
 * - Signed out, or no hint before settling, or no Firebase: the local driver.
 *
 * The local driver's preferences namespace is always `'local'` (`rp:local:preferences`), never a uid: a signed-in
 * person's settings are the account's. `spert-storage-mode` is not read or written here (R6 keeps it for a rollback).
 */
export function StorageProvider({ children }: { children: React.ReactNode }) {
  const { status, user, session } = useAuth();
  const uid = user?.uid;
  const want = wantedKey(status, uid, session);
  const [current, setCurrent] = useState<{ key: string; driver: StorageDriver } | null>(() => {
    setStorageNamespace('local');
    return want === 'local' ? { key: 'local', driver: createLocalStorageDriver() } : null;
  });

  /* eslint-disable react-hooks/set-state-in-effect -- the driver follows the settled account state */
  useEffect(() => {
    setStorageNamespace('local');
    if (want === null) {
      setCurrent(null);
      return;
    }
    if (current?.key === want) return;
    setCurrent({ key: want, driver: want === 'local' || !uid ? createLocalStorageDriver() : createFirestoreDriver(uid, session) });
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps -- `want` names the uid and the session; `current` is read to skip a needless swap
  /* eslint-enable react-hooks/set-state-in-effect */

  const driver = current && current.key === want ? current.driver : null;

  // Register driver teardown so the sign-out steps can cancel pending saves and detach listeners before the session
  // ends, whichever kind of sign-out it is. Leaving the page flushes pending writes wherever the app is (v0.55.14,
  // O32). A swap CANCELS here (a sign-out must not write after its session).
  useEffect(() => {
    if (!driver) return;
    registerDriverCleanup(async () => {
      driver.cancelPendingSaves();
      driver.tearDownListeners();
    });
    const flush = () => driver.flushPendingSaves();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      driver.cancelPendingSaves();
      driver.tearDownListeners();
      clearDriverCleanup();
    };
  }, [driver]);

  return (
    <StorageContext.Provider value={{
      driver,
      mode: driver?.mode === 'cloud' ? 'cloud' : 'local',
      isCloudAvailable: isFirebaseAvailable,
      storageReady: driver !== null,
    }}>
      {children}
    </StorageContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- co-located hook pattern
export function useStorage(): StorageContextValue {
  const ctx = useContext(StorageContext);
  if (!ctx) throw new Error('useStorage must be used within StorageProvider');
  return ctx;
}

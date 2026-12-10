// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useContext, type RefObject } from 'react';
import type { PerAccountResult } from '../account/perAccount';
import type { Product, StorageDriver } from '../types';

/** The account's first list load (§9.4): 'idle' signed out; 'unreachable' until a server read succeeds. */
export type AccountLoad = 'idle' | 'loading' | 'ready' | 'unreachable';

/** The upload dialog: open, and whether it opened as D10's first visit (with `firstVisitText`). */
export interface UploadOffer {
  open: boolean;
  d10: boolean;
  /** Rises at every opening: the upload dialog starts afresh at each one (and at each change of uid), review -03. */
  opening: number;
}

export interface AccountContextValue {
  dialogOpen: boolean;
  openAccountDialog: () => void;
  /** Closes the Account dialog and puts focus back on the chip. */
  closeAccountDialog: () => void;
  chipRef: RefObject<HTMLButtonElement | null>;
  upload: UploadOffer;
  openUpload: () => void;
  closeUpload: () => void;
  /** This account's per-account phase, or null signed out or before it ran. */
  phase: PerAccountResult | null;
  refreshCandidates: () => Promise<void>;
  /** "Don't show again for these". */
  dismissCandidates: (keys: readonly string[]) => void;
  accountLoad: AccountLoad;
  retryAccountLoad: () => void;
  /** A later list load failed: show §9.4's error and retry. */
  markUnreachable: (driver: StorageDriver) => void;
  /** The list the account's first server read returned (C-22), for the Products page. */
  firstList: { driver: StorageDriver; products: Product[] } | null;
  /** Rises whenever the Products page should load its list again (a move's Close, a retry). */
  listVersion: number;
  bumpList: () => void;
}

export const AccountContext = createContext<AccountContextValue | null>(null);

const SIGNED_OUT: AccountContextValue = {
  dialogOpen: false,
  openAccountDialog: () => {},
  closeAccountDialog: () => {},
  chipRef: { current: null },
  upload: { open: false, d10: false, opening: 0 },
  openUpload: () => {},
  closeUpload: () => {},
  phase: null,
  refreshCandidates: async () => {},
  dismissCandidates: () => {},
  accountLoad: 'idle',
  retryAccountLoad: () => {},
  markUnreachable: () => {},
  firstList: null,
  listVersion: 0,
  bumpList: () => {},
};

/**
 * The account's context. Outside an `AccountProvider` (a page mounted alone, in a test) it answers as signed out with
 * nothing to show, so a page never depends on the provider to render its browser list.
 */
export function useAccount(): AccountContextValue {
  return useContext(AccountContext) ?? SIGNED_OUT;
}

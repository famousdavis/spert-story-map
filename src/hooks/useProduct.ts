// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useCallback, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Product, ProductUpdater, UpdateOptions } from '../types';
import { useStorage } from '../lib/StorageProvider';
import { parseDate } from '../lib/formatDate';
import { migrateCardColors } from '../lib/ribCardColors';
import { isUnavailableError } from '../lib/firestoreErrors';
import { browserOrHoldHas } from '../account/session';
import { endBrowserAiSessions } from '../account/authSteps';

const MAX_UNDO = 30;

interface ProductState {
  product: Product | null;
  lastSaved: Date | null;
  loading: boolean;
  /** The account could not be reached for this product (§9.4, C7): the page shows the framed error and retries. */
  unreachable?: boolean;
}

/**
 * Where a refused load goes (§6.2, v0.62.0). An id this browser's store or a hold contains is a browser product the
 * account does not have (signing in from inside it, a release-day URL): its Connect AI session ends and the page goes
 * to the account's list, with NO notice. Anything else is a real revocation: today's access-denied notice.
 */
function leaveRefusedProduct(productId: string, navigate: (to: string, opts: object) => void): void {
  if (browserOrHoldHas(productId)) {
    endBrowserAiSessions();
    navigate('/', { replace: true });
    return;
  }
  navigate('/', { replace: true, state: { productAccessDenied: true } });
}

// `productId` may be undefined — it comes from useParams(), and every use of
// it below is already inside an `if (productId && driver)` guard.
export function useProduct(productId: string | undefined) {
  const { driver, mode, storageReady } = useStorage();
  // Signed in and settled: the account's driver is in use (`mode` is 'cloud' exactly then, v0.62.0).
  const signedIn = mode === 'cloud';
  const navigate = useNavigate();
  const [state, setState] = useState<ProductState>({ product: null, lastSaved: null, loading: true });
  const [attempt, setAttempt] = useState(0);
  const undoStackRef = useRef<Product[]>([]);
  const redoStackRef = useRef<Product[]>([]);
  // Stable navigate ref so the loadProduct effect doesn't re-fire on every
  // route change. navigate's identity is unstable across renders in some
  // react-router versions; effect-write per React 19 rule (`react-hooks/refs`)
  // bans assigning to ref.current during render.
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  // Load product when driver is ready or productId changes.
  //
  // Cold-start permission-denied handling: if Firestore rejects the load
  // because the caller is no longer a member of the project (e.g. the
  // owner revoked their access between sessions), we navigate to / with
  // router state so ProductList can show a one-shot "access denied"
  // banner. Other errors fall through to the spinner-stops branch and
  // let ProductLayout's "Product not found" UI render.
  /* eslint-disable react-hooks/set-state-in-effect -- loading async data requires setState in effect */
  useEffect(() => {
    if (!storageReady || !driver || !productId) {
      setState({ product: null, lastSaved: null, loading: !storageReady });
      return;
    }
    let cancelled = false;
    setState(prev => ({ ...prev, loading: true }));
    driver.loadProduct(productId)
      .then(data => {
        if (cancelled) return;
        setState({
          product: migrateCardColors(data),
          lastSaved: data ? parseDate(data.updatedAt) : null,
          loading: false,
        });
        undoStackRef.current = [];
        redoStackRef.current = [];
      })
      .catch(err => {
        if (cancelled) return;
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied') {
          leaveRefusedProduct(productId, navigateRef.current);
        } else if (isUnavailableError(err)) {
          setState({ product: null, lastSaved: null, loading: false, unreachable: true });
        } else {
          // Stop the spinner so ProductLayout's `!loading && !product`
          // branch renders the "Product not found" fallback. We do NOT
          // route through setSaveError here — that lives in ProductLayout
          // scope and is appropriate for write failures, not read ones.
          console.error('Failed to load product:', err);
          setState({ product: null, lastSaved: null, loading: false });
        }
      });
    return () => { cancelled = true; };
  }, [productId, driver, storageReady, attempt]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /** §9.4's retry, by itself (ProductLayout's `useAutoRetry`) or from "Try again". */
  const retryLoad = useCallback(() => setAttempt(n => n + 1), []);

  // Subscribe to remote changes (cloud mode only).
  //
  // INVARIANT: onProductChange echoes are WHOLESALE REPLACEMENTS of the
  // product tree. Components that buffer in-progress user input (text fields,
  // inline edits) MUST gate sync on focus state, or an echo arriving mid-type
  // will overwrite the user's pending characters. See useBufferedField and
  // InlineEdit for the buffer pattern.
  //
  // Live permission-denied handling: if the owner revokes our access mid-
  // session, the listener fires with `permission-denied`. We unsubscribe via
  // the unsub ref AND navigate to / with router state — without unsubscribe,
  // the listener keeps firing as Firestore retries; without navigation, the
  // user is stranded on a "Product not found" dead end after the next
  // setState(null) (which we deliberately avoid here — no state change keeps
  // the previous render visible until navigation completes).
  useEffect(() => {
    if (!storageReady || !driver || !productId || !signedIn) return;
    let unsub: (() => void) | null = null;
    unsub = driver.onProductChange(
      productId,
      (remoteProduct) => {
        if (!remoteProduct) return;
        setState(prev => ({
          ...prev,
          product: migrateCardColors(remoteProduct),
          lastSaved: parseDate(remoteProduct.updatedAt),
        }));
        // Don't clear undo stack — user may still want to undo local changes
      },
      (error) => {
        const code = (error as { code?: string })?.code;
        if (code === 'permission-denied') {
          unsub?.();
          unsub = null;
          leaveRefusedProduct(productId, navigateRef.current);
        }
      },
    );
    return () => { unsub?.(); };
  }, [productId, driver, signedIn, storageReady]);

  // A client's own save never reaches the listener above, so it is reported apart.
  // ⚠️ Only the time, never the product: replacing the product on your own save loses
  // an edit made while that save was on its way. See the note at `onProductChange`.
  useEffect(() => {
    if (!storageReady || !driver || !productId || !signedIn) return;
    return driver.onProductSaved((savedId, updatedAt) => {
      if (savedId !== productId) return;
      setState(prev => ({ ...prev, lastSaved: parseDate(updatedAt) }));
    });
  }, [productId, driver, signedIn, storageReady]);

  // Stable updater that only touches product
  const setProduct = useCallback((updater: ProductUpdater) => {
    setState(prev => {
      if (typeof updater !== 'function') return { ...prev, product: updater };
      // Nothing loaded yet — there is no previous product to transform. Every
      // caller runs from a rendered view, which only mounts once the product
      // exists, so this is unreachable; previously the functional updater was
      // handed `null` and would have thrown on its first spread.
      if (!prev.product) return prev;
      return { ...prev, product: updater(prev.product) };
    });
  }, []);

  // Hand the update directly to the driver — the driver owns the debounce
  // (200ms). The previous 500ms outer setTimeout stacked on top of the driver's
  // 500ms inner debounce, producing ~1s of perceived input latency on saves.
  //
  // lastSaved is mode-aware:
  //   - local: set optimistically (write is synchronous and very reliable)
  //   - cloud: do NOT set here, where nothing has been written yet and a write
  //     may yet be refused or wait offline. `onProductSaved` above sets it from
  //     the stored `updatedAt` when the write lands.
  //
  // Both `driver` and `mode` must be in the deps — a stale mode capture
  // would keep showing the optimistic local time after a swap to cloud.
  const scheduleSave = useCallback((next: Product) => {
    if (!driver) return;
    driver.saveProduct(next);
    if (!signedIn) {
      setState(prev => ({ ...prev, lastSaved: new Date() }));
    }
  }, [driver, signedIn]);

  // `resetHistory` clears undo and redo INSIDE the same updater that would push, so a push can
  // never land after the clear (v0.56.2, R101: DataSection's replace passes it).
  const updateProduct = useCallback((updater: ProductUpdater, options?: UpdateOptions) => {
    setProduct(prev => {
      if (!prev) return prev;
      const next = typeof updater === 'function' ? updater(prev) : updater;

      // Push current state onto undo stack
      undoStackRef.current = options?.resetHistory
        ? []
        : [...undoStackRef.current.slice(-MAX_UNDO + 1), prev];
      redoStackRef.current = [];

      scheduleSave(next);
      return next;
    });
  }, [setProduct, scheduleSave]);

  const undo = useCallback(() => {
    setProduct(prev => {
      if (!prev) return prev;
      const stack = undoStackRef.current;
      if (stack.length === 0) return prev;

      const previous = stack[stack.length - 1];
      if (!previous) return prev; // unreachable: stack.length was checked above
      undoStackRef.current = stack.slice(0, -1);
      redoStackRef.current = [...redoStackRef.current, prev];

      scheduleSave(previous);
      return previous;
    });
  }, [setProduct, scheduleSave]);

  const redo = useCallback(() => {
    setProduct(prev => {
      if (!prev) return prev;
      const stack = redoStackRef.current;
      if (stack.length === 0) return prev;

      const next = stack[stack.length - 1];
      if (!next) return prev; // unreachable: stack.length was checked above
      redoStackRef.current = stack.slice(0, -1);
      undoStackRef.current = [...undoStackRef.current, prev];

      scheduleSave(next);
      return next;
    });
  }, [setProduct, scheduleSave]);

  // Flush pending debounced saves before the tab closes AND on driver swap.
  // pagehide fires reliably on mobile (where beforeunload often doesn't) and
  // on bfcache navigations; beforeunload is kept for desktop browsers that
  // don't fire pagehide on tab close.
  useEffect(() => {
    const flush = () => { if (driver) driver.flushPendingSaves(); };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      // Driver about to be replaced (mode swap / sign-out) — land any
      // buffered writes against the OUTGOING driver before its closure
      // is torn down. cancelPendingSaves in the registry will fire too,
      // but only after this flush.
      if (driver) driver.flushPendingSaves();
    };
  }, [driver]);

  const forceRefresh = useCallback(() => {
    if (productId && driver) {
      driver.loadProduct(productId).then(data => {
        setState({
          product: data,
          lastSaved: data ? parseDate(data.updatedAt) : null,
          loading: false,
        });
        undoStackRef.current = [];
        redoStackRef.current = [];
      });
    }
  }, [productId, driver]);

  return {
    product: state.product,
    loading: state.loading,
    unreachable: !!state.unreachable,
    retryLoad,
    lastSaved: state.lastSaved,
    updateProduct,
    forceRefresh,
    undo,
    redo,
  };
}

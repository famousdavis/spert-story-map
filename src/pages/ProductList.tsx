// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { exportProduct, createNewProduct, duplicateProduct } from '../lib/storage';
import { exportAllProductsBundled } from '../lib/importExport';
import { useImportState } from '../hooks/useImportState';
import { useProjectOrder } from '../hooks/useProjectOrder';
import { useProductArchive } from '../hooks/useProductArchive';
import { isArchived, prefOf } from '../lib/projectPrefs';
import ImportPreviewSection from '../components/product/ImportPreviewSection';
import { createSampleProduct } from '../lib/sampleData';
import { getTotalProjectPoints, getAllRibItems, getProjectPercentComplete, isRibUnsized } from '../lib/calculations';
import { getStrandedRows } from '../lib/reconciliation';
import { cloneName } from '../lib/cloneName';
import { sampleName, sampleAddedMessage } from '../lib/sampleName';
import { announceApp } from '../lib/appAnnouncer';
import { LEAVE_BUTTON, LEAVE_TITLE, leaveConfirmBody, leftNotice } from '../lib/leaveProductText';
import { useTileLeave } from '../hooks/useTileLeave';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { swallowRestOfGesture } from '../lib/gestureGuard';
import { useStorage } from '../lib/StorageProvider';
import { useAuth } from '../lib/AuthProvider';
import { INVITATIONS_ENABLED } from '../lib/featureFlags';
import ProjectsToolbar from '../components/product/ProjectsToolbar';
import { type GridProject } from '../components/product/ProjectGrid';
import ProductsBody from '../components/product/ProductsBody';
import { ShowArchivedFilter, GridNote } from '../components/product/ArchiveControls';
import { SETTINGS_UNREAD_NOTICE } from '../components/product/archive-text';
import ProjectDialog, { type ProjectEdits } from '../components/product/ProjectDialog';
import DeleteProjectDialog from '../components/product/DeleteProjectDialog';
import { findTile, findTileControl } from '../components/product/tile-focus';
import ShareDialog from '../components/product/ShareDialog';
import { useExportAll } from '../components/product/useExportAll';
import { useAccount } from '../contexts/accountContext';
import { UnreachableBody } from '../components/account/AccountBody';
import { listAllRecords } from '../account/records';
import type { MemberRole, Product, StorageDriver } from '../types';

function enrichProduct(product: Product) {
  const allRibs = getAllRibItems(product);
  const totalPoints = getTotalProjectPoints(product);
  const unsized = allRibs.filter(r => isRibUnsized(r, product.sizeMapping)).length;
  const pctComplete = getProjectPercentComplete(product);
  const stranded = getStrandedRows(product).length;
  return {
    ...product, totalItems: allRibs.length, totalPoints, unsized, pctComplete, stranded,
    releaseCount: product.releases.length, sprintCount: product.sprints.length,
  };
}

/** A Product plus the derived figures its tile displays. */
type EnrichedProduct = ReturnType<typeof enrichProduct>;

/**
 * Each project on its own: one that cannot be summarised is left off the list rather than leaving the whole list
 * empty. The shape guard on both read paths makes this unreachable; this is the containment behind it.
 */
function enrichAll(all: Product[]): EnrichedProduct[] {
  return all.filter(Boolean).flatMap(p => {
    try {
      return [enrichProduct(p)];
    } catch (e) {
      console.warn('[load-guard] project left off the list:', p.id, e instanceof Error ? e.name : 'Error');
      return [];
    }
  });
}

/** This browser's products kept as copies after a move into an account (§7.4): the tile's marker, signed out. */
function keptCopyIds(): Set<string> {
  return new Set(listAllRecords().filter(r => r.src === 'local' && r.rec.state === 'kept').map(r => r.id));
}

type DialogState = { kind: 'new' } | { kind: 'edit'; id: string; name: string; description: string };
type DeleteTarget = { id: string; name: string; next?: string; prev?: string };
/**
 * After a delete (v0.55.0) or a tile's Leave (v0.60.4). Load Sample's welcome-panel focus request went in
 * v0.58.0: it now leaves the page.
 */
type FocusRequest = { kind: 'deleted' | 'left' } & DeleteTarget;

/**
 * The person's role on a project, as the Firestore rules decide it (`members[uid]`). Local mode:
 * owner. In the cloud anything else, an absent entry included, counts as a viewer: fail closed.
 */
function roleOf(p: Product, isCloud: boolean, uid: string | undefined): MemberRole | undefined {
  if (!isCloud) return 'owner';
  return uid ? p._members?.[uid] : undefined;
}

/**
 * Leave in Delete's place on the tile (v0.60.4, A-01): cloud, signed in, NOT the `owner` field, and
 * the person's own key in the members map. The Sharing panel's and the driver's test. Never the
 * role (someone holding the role 'owner' who is not the owner leaves), and never `isShared`, which
 * is false when `_owner` is null.
 */
function canLeaveOf(p: Product, isCloud: boolean, uid: string | undefined): boolean {
  return isCloud && !!uid && p._owner !== uid && !!p._members && Object.prototype.hasOwnProperty.call(p._members, uid);
}

/**
 * The account's first server read is shown ONCE (C-22), however many times this page mounts: a later mount reads the
 * list again, so a return to Products never shows the list as it was at sign-in (v0.62.1). Page memory only.
 */
const usedFirstLists = new WeakSet<object>();

interface ProductListProps {
  /** Told whether one of this page's windows is open. */
  onWindowOpen?: (open: boolean) => void;
  /** At this page's start, put focus on New Product if nothing has it (`ProductsPage`). */
  focusNewProduct?: boolean;
}

export default function ProductList({ onWindowOpen, focusNewProduct = false }: ProductListProps = {}) {
  const { driver, mode, storageReady } = useStorage();
  const [products, setProducts] = useState<EnrichedProduct[]>([]);
  // "Loading products..." is for the first load on a driver only. Every later refresh (an action,
  // an import, an invitation) updates the list in place, so untouched tiles keep their DOM nodes
  // and focus stays where it was.
  const [loadedFor, setLoadedFor] = useState<StorageDriver | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [scrollTarget, setScrollTarget] = useState<{ id: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const announceTimerRef = useRef<number | null>(null);
  const [cloudDataLoaded, setCloudDataLoaded] = useState(false);
  const [shareTarget, setShareTarget] = useState<{ id: string; name: string } | null>(null);
  // One-shot banner shown when useProduct redirects here with router state
  // because of a permission-denied (collaborator removed mid-session OR
  // cold-load against a now-inaccessible project). Cleared by the explicit
  // Dismiss button or by router-state cleanup below.
  const [accessDeniedMsg, setAccessDeniedMsg] = useState(false);
  /** The product the person just left (v0.60.3), from the router state SharingSection sends. */
  const [leftName, setLeftName] = useState<string | null>(null);
  // Save error banner — multi-subscriber to driver.onSaveError. ProductLayout
  // also subscribes; both surface independently because users can hit save
  // failures from either screen.
  const [saveError, setSaveError] = useState(false);
  const { user } = useAuth();
  // Signed in and settled: the account's driver is in use (`mode` is 'cloud' exactly then, v0.62.0).
  const signedIn = mode === 'cloud';
  const account = useAccount();
  // §9.4 (K7): the account's list could not be read. Never an empty list; the account provider retries by itself.
  const unreachable = signedIn && account.accountLoad === 'unreachable';
  // With the account provider, its first server read feeds this page (C-22); without it (a page mounted alone) the
  // page reads for itself.
  const viaAccount = signedIn && account.accountLoad !== 'idle';
  const navigate = useNavigate();
  const location = useLocation();

  // The page's own root inside the frame's `main`: tile focus and the archive look for tiles here.
  const mainRef = useRef<HTMLDivElement>(null);
  const newProjectRef = useRef<HTMLButtonElement>(null);
  // The button that opened the New Product dialog: the toolbar's, or the welcome panel's.
  const newOpenerRef = useRef<HTMLElement | null>(null);
  const deleteConfirmedRef = useRef(false);
  // Load Sample: a second click while one load is in flight is ignored (v0.58.0).
  const sampleInFlightRef = useRef(false);

  const order = useProjectOrder(driver, products);
  // R71 R-6: Export All bundles every product the driver lists; signed out that is everyone's who uses this browser.
  const exportAll = useExportAll(driver, !signedIn, products.length, () => { if (driver) void exportAllProductsBundled(driver, driver.getWorkspaceId()); });
  const { refreshStarted, listed } = order;
  // v0.56.0 (R-3): the grid waits for the first settings read too, so an archived tile never shows
  // and then vanishes.
  const loading = loadedFor !== driver || order.settings.status === 'loading';

  /** Shows a loaded list. */
  const show = useCallback((allProducts: Product[], gen: number): EnrichedProduct[] => {
    const detailed = enrichAll(allProducts);
    listed(detailed, gen);
    setProducts(detailed);
    if (signedIn) setCloudDataLoaded(true);
    setLoadedFor(driver);
    return detailed;
  }, [driver, signedIn, listed]);

  const { markUnreachable } = account;
  /**
   * The list as loaded, or null; also shown. Signed in, every read is from the server (K7): a failure is §9.4, never an
   * empty list, and the account provider then retries by itself.
   */
  const refresh = useCallback(async (): Promise<EnrichedProduct[] | null> => {
    if (!driver) return null;
    const gen = refreshStarted();
    let allProducts: Product[];
    try {
      allProducts = await driver.loadProductIndex();
    } catch (e) {
      if (!signedIn) {
        setLoadedFor(driver);
        throw e;
      }
      markUnreachable(driver);
      return null;
    }
    return show(allProducts, gen);
  }, [driver, signedIn, refreshStarted, show, markUnreachable]);

  // The first list: signed out, read now; signed in, the account's first server read once it is ready (C-22), and a
  // fresh read whenever the account asks (a move's Close, a retry that succeeded).
  const { accountLoad, firstList, listVersion } = account;
  // A first list already there when this page mounted predates the visit (a reload inside a product, then Products):
  // read again (Rev-ACCT-SMPR2-C -01).
  const readyAtMountRef = useRef(account.accountLoad === 'ready' ? account.firstList : null);
  useEffect(() => {
    if (!storageReady) return;
    if (!viaAccount) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the list is loaded data; refresh sets it when it arrives
      void refresh();
      return;
    }
    if (accountLoad !== 'ready' || !firstList || firstList.driver !== driver) return;
    if (!usedFirstLists.has(firstList) && readyAtMountRef.current !== firstList) {
      usedFirstLists.add(firstList);
      show(firstList.products, refreshStarted());
      return;
    }
    void refresh();
  }, [storageReady, viaAccount, accountLoad, firstList, listVersion, driver, refresh, show, refreshStarted]);
  const refreshList = useCallback(async () => { await refresh(); }, [refresh]);

  // Reset cloud hydration flag when mode or driver changes (e.g., uid-change
  // driver swap). Each change is followed by exactly one refresh() call →
  // cloudDataLoaded=true; the briefly-disabled Import button is acceptable.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional hydration-flag reset on driver swap
    setCloudDataLoaded(false);
  }, [mode, driver]);

  // One-shot capture of router-state from useProduct redirects. Mount-only:
  // StrictMode double-invokes the effect, but the second run finds the
  // flag already cleared (location.state was nulled by the first run) and
  // is a no-op.
  /* eslint-disable react-hooks/exhaustive-deps -- mount-once; StrictMode double-fire is no-op after first clear */
  useEffect(() => {
    const routed = location.state as { productAccessDenied?: boolean; leftProduct?: unknown } | null;
    const denied = routed?.productAccessDenied;
    const left = typeof routed?.leftProduct === 'string' ? routed.leftProduct : null;
    if (left !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot notice from router state
      setLeftName(left);
      navigate(location.pathname, { replace: true, state: null });
    }
    if (denied) {
      // No directive here: the rule reports only the effect's first setState, which is above.
      setAccessDeniedMsg(true);
      // Clear the router state so a subsequent navigation (back/forward, link
      // click) doesn't re-trigger the banner on re-mount.
      navigate(location.pathname, { replace: true, state: null });
    }
  }, []);
  /* eslint-enable react-hooks/exhaustive-deps */

  // Subscribe to driver save errors. ProductLayout subscribes on the product
  // detail screens; this subscription covers actions taken from the project
  // list (create, duplicate, delete) so a failed save there isn't silent.
  useEffect(() => {
    if (!driver) return;
    const unsub = driver.onSaveError(() => setSaveError(true));
    return unsub;
  }, [driver]);

  const {
    phase: importPhase,
    fileInputRef,
    handleFileChange,
    setDecision: setImportDecision,
    handleConfirmImport,
    handleCancel: cancelImport,
  } = useImportState(driver, mode, cloudDataLoaded, refreshList);

  // Refresh project list when a pending invitation is claimed.
  // `refresh` is useCallback([driver, mode]) — stable; effect re-attaches
  // only when mode or driver changes, both legitimate triggers.
  //
  // J2 peer-refresh gate: drop the hydrated flag BEFORE re-refreshing so the
  // Import button briefly disables (it gates on cloudDataLoaded). Without
  // the gate flip, a user who clicks Import in the ~100ms refresh window
  // could race the project list and see partial data.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    const onModelsChanged = async () => {
      if (!signedIn) return;
      setCloudDataLoaded(false);
      await refresh();
    };
    window.addEventListener('spert:models-changed', onModelsChanged);
    return () => window.removeEventListener('spert:models-changed', onModelsChanged);
  }, [signedIn, refresh]);

  // Focus moves from an effect, after the re-render that shows the result: never from a handler
  // or a dialog's cleanup, which run before the list holds it.
  useEffect(() => {
    if (!focusRequest) return;
    const root = mainRef.current;
    // A refused delete or Leave leaves the project listed: focus goes back to its Delete or Leave.
    // Otherwise the next tile's open button, else the previous one's, else New Product.
    const { id, next, prev } = focusRequest;
    const target = findTileControl(root, id, 'delete')
      ?? findTileControl(root, id, 'leave')
      ?? (next ? findTileControl(root, next, 'open') : null)
      ?? (prev ? findTileControl(root, prev, 'open') : null)
      ?? newProjectRef.current;
    target?.focus();
  }, [focusRequest]);

  // A new tile (a clone) is scrolled into view once it is on the page.
  useEffect(() => {
    if (scrollTarget) findTile(mainRef.current, scrollTarget.id)?.scrollIntoView({ block: 'nearest' });
  }, [scrollTarget]);

  // A live region speaks only when its text changes, so the same message twice (two archives of
  // one product) would be silent. Empty it first, in its own render, then set the message a tick later.
  const announce = (message: string) => {
    if (announceTimerRef.current !== null) window.clearTimeout(announceTimerRef.current);
    flushSync(() => setAnnouncement(''));
    announceTimerRef.current = window.setTimeout(() => {
      announceTimerRef.current = null;
      setAnnouncement(message);
    }, 0);
  };
  useEffect(() => () => {
    if (announceTimerRef.current !== null) window.clearTimeout(announceTimerRef.current);
  }, []);

  // Tile colour, Archive and "Show archived (N)" (v0.56.0): the person's own settings, never the product.
  const archive = useProductArchive({
    driver, products: order.sorted, settings: order.settings, rootRef: mainRef, newProductRef: newProjectRef, announce,
    importOutcome: importPhase.tag === 'done' ? importPhase.outcome : null,
  });

  const handleCreate = async (name: string, desc: string) => {
    if (!driver) return;
    const product = createNewProduct(name, desc, driver.getWorkspaceId());
    await driver.createProduct(product);
    setDialog(null);
    navigate(`/product/${product.id}/structure`);
  };

  // Edit writes only what changed, onto a fresh load: an untouched field is left as stored, so a
  // description written meanwhile elsewhere survives a rename. No changelog entry, as before.
  const handleUpdate = async (id: string, edits: ProjectEdits) => {
    setDialog(null);
    if (!driver) return;
    const product = await driver.loadProduct(id);
    if (!product) return;
    await driver.saveProductImmediate({ ...product, ...edits });
    await refresh();
  };

  // Load Sample (v0.58.0, contract §7), from the toolbar or the Welcome panel: adds "Sample: Billing System v2", or the
  // next free number, opens it at once on the Map, and says so in the app's own live region, which outlives this page.
  // - The names checked are read fresh, every product the person has (archived ones included: archive is a setting,
  //   not a removal), plus any clone still in flight: the list on screen is empty before the first load finishes,
  //   and knows nothing of a sample another tab just added.
  // - The rest of a mouse double-click is swallowed, as the tile's open does: it would land on the Map, where a click
  //   on a rib card opens its editor. A second click while one load is in flight is ignored, so two clicks never make
  //   two products of one name.
  // - In the cloud it saves where the person's products are, as New Product does; samples loaded before keep their names.
  const handleLoadSample = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!driver || sampleInFlightRef.current) return;
    if (e.detail === 1) swallowRestOfGesture();
    sampleInFlightRef.current = true;
    try {
      const current = await driver.loadProductIndex();
      const sample = createSampleProduct();
      const name = sampleName(sample.name, [...current.filter(Boolean).map(p => p.name), ...order.takenNames()]);
      await driver.createProduct({ ...sample, name });
      announceApp(sampleAddedMessage(name));
      navigate(`/product/${sample.id}/storymap`);
    } finally {
      sampleInFlightRef.current = false;
    }
  };

  // Clone: import's numbering against every name taken, so a double-click gives (Copy) and
  // (Copy 2), never longer than a name may be; placed right after its source. `duplicateProduct`
  // is unchanged and still writes the one `duplicate` changelog entry.
  const handleClone = async (id: string) => {
    if (!driver) return;
    const original = await driver.loadProduct(id);
    if (!original) return;
    const name = cloneName(original.name, order.takenNames());
    const dup = { ...duplicateProduct(original, driver.getWorkspaceId()), name };
    const flight = order.placeClone(id, dup.id, name);
    archive.copyColor(id, dup.id);
    await driver.createProduct(dup);
    flight.settled();
    await refresh();
    announce(`Cloned "${original.name}" as "${name}".`);
    setScrollTarget({ id: dup.id });
  };

  const openDelete = (id: string) => {
    const shown = archive.shown;
    const index = shown.findIndex(p => p.id === id);
    const p = shown[index];
    if (!p) return;
    deleteConfirmedRef.current = false;
    setDeleteTarget({ id, name: p.name, next: shown[index + 1]?.id, prev: shown[index - 1]?.id });
  };

  // The dialog closes at once; then the delete, then the in-place refresh; then focus moves.
  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target || !driver) return;
    deleteConfirmedRef.current = true;
    setDeleteTarget(null);
    await driver.deleteProduct(target.id);
    const list = await refresh();
    // R-5: the entry goes only once the list no longer holds the product (a refused delete keeps it).
    if (list && !list.some(p => p.id === target.id)) archive.dropEntry(target.id);
    setFocusRequest({ kind: 'deleted', ...target });
  };

  // Leave from the tile (v0.60.4): the in-product Leave's write, dialog and words.
  const leave = useTileLeave({
    driver,
    shown: archive.shown,
    refresh,
    onGone: archive.dropEntry,
    onLeft: setLeftName,
    requestFocus: target => setFocusRequest({ kind: 'left', ...target }),
  });

  const handleExport = async (id: string) => {
    if (!driver) return;
    const product = await driver.loadProduct(id);
    if (product) await exportProduct(product, driver, driver.getWorkspaceId());
  };

  // `ProductsPage` starts this page afresh when an account session ends; a window open then takes focus with it, and so
  // do an import preview and a tile's colors.
  const windowOpen = !!(dialog || deleteTarget || leave.target || shareTarget || archive.colorOpenFor) || importPhase.tag === 'preview';
  useEffect(() => {
    if (focusNewProduct && document.activeElement === document.body) newProjectRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, at this page's start
  useEffect(() => { onWindowOpen?.(windowOpen); }, [onWindowOpen, windowOpen]);

  const openNew = (e: React.MouseEvent<HTMLButtonElement>) => {
    newOpenerRef.current = e.currentTarget;
    setDialog({ kind: 'new' });
  };

  const openEdit = (id: string) => {
    const p = products.find(x => x.id === id);
    if (p) setDialog({ kind: 'edit', id, name: p.name, description: p.description ?? '' });
  };

  const openShare = (id: string) => {
    const p = products.find(x => x.id === id);
    if (p) setShareTarget({ id, name: p.name });
  };

  const openProject = (id: string, e: React.MouseEvent<HTMLButtonElement>) => {
    // A mouse or touch click (not a key): the rest of a double-click must not land on Structure.
    if (e.detail === 1) swallowRestOfGesture();
    // R61 with R86: an archived tile's open button says it unarchives; nothing is said after.
    archive.unarchiveForOpen(id);
    navigate(`/product/${id}/structure`);
  };

  const kept = signedIn ? null : keptCopyIds();
  const gridProjects: GridProject[] = archive.shown.map(p => {
    const role = roleOf(p, signedIn, user?.uid);
    return {
      ...p,
      color: prefOf(archive.prefs, p.id).color,
      archived: isArchived(archive.prefs, p.id),
      prefsDisabledReason: archive.disabledReason(p.id),
      isShared: !!(p._owner && user && p._owner !== user.uid),
      canEdit: role === 'owner' || role === 'editor',
      canDelete: role === 'owner',
      canLeave: canLeaveOf(p, signedIn, user?.uid),
      showShare: signedIn && role === 'owner',
      keptCopy: kept?.has(p.id) ?? false,
    };
  });

  const editTarget = dialog?.kind === 'edit' ? dialog : null;

  const settingsUnread = order.settings.status === 'failed';
  const showFilters = !loading && (archive.archivedCount > 0 || settingsUnread || !!archive.notice);

  // Inside the frame (FRAME26, v0.57.0): the heading row ("Products", the toolbar), then the filter row
  // (`data-sf="filters"`, 16 px below it: "Show archived (N)" and the one status line about the tiles' own
  // controls), then this page's own notices in today's order, then the grid or the empty panel (D12, CFD's order).
  // The app-wide notices are the frame's, above `main`.
  return (
    <div ref={mainRef}>
      <ProjectsToolbar
        hasProjects={products.length > 0}
        importDisabled={unreachable || (signedIn && !cloudDataLoaded) || importPhase.tag === 'applying'}
        createDisabled={unreachable}
        newProjectRef={newProjectRef}
        onExportAll={exportAll.onExportAll}
        onImport={() => fileInputRef.current?.click()}
        onLoadSample={handleLoadSample}
        onNewProject={openNew}
      />
      {unreachable && <UnreachableBody onRetry={account.retryAccountLoad} />}

      {showFilters && !unreachable && (
        <div className="sf-below flex flex-col items-start gap-2" data-sf="filters">
          {archive.archivedCount > 0 && <ShowArchivedFilter count={archive.archivedCount} checked={archive.showArchived} onChange={archive.setShowArchived} />}
          {settingsUnread && <GridNote text={SETTINGS_UNREAD_NOTICE} />}
          {archive.notice && <GridNote text={archive.notice} />}
        </div>
      )}

      {/* After Leave product (v0.60.3): one-shot, from SharingSection's router state. */}
      {leftName !== null && (
        <div role="status" className="sf-notice sf-notice--success sf-below">
          <p>{leftNotice(leftName)}</p>
          <button type="button" onClick={() => setLeftName(null)} className="sf-notice-dismiss">
            Dismiss
          </button>
        </div>
      )}

      {/* A refused Leave from a tile (v0.60.4): always shown, never swallowed. */}
      {leave.refusal !== null && (
        <div role="alert" className="sf-notice sf-notice--error sf-below">
          <p>{leave.refusal}</p>
          <button type="button" onClick={leave.dismissRefusal} className="sf-notice-dismiss">
            Dismiss
          </button>
        </div>
      )}

      {/* Access-denied notice — one-shot, shown after useProduct redirects
          here because Firestore returned permission-denied (owner revoked
          collaborator access mid-session, or revoked between sessions). */}
      {accessDeniedMsg && (
        <div className="sf-notice sf-notice--caution sf-below">
          <p>You no longer have access to that product.</p>
          <button type="button" onClick={() => setAccessDeniedMsg(false)} className="sf-notice-dismiss">
            Dismiss
          </button>
        </div>
      )}

      {/* Save error notice — mode-aware copy (matches ProductLayout). */}
      {saveError && (
        <div className="sf-notice sf-notice--error sf-below">
          <p>
            {signedIn
              ? 'Changes may not have saved. Check your connection.'
              : 'Your browser may be out of storage or in private mode. Latest changes may not have been saved.'}
          </p>
          <button type="button" onClick={() => setSaveError(false)} className="sf-notice-dismiss">
            Dismiss
          </button>
        </div>
      )}

      <ImportPreviewSection
        phase={importPhase}
        mode={mode}
        cloudDataLoaded={cloudDataLoaded}
        fileInputRef={fileInputRef}
        onFileChange={handleFileChange}
        onSetDecision={setImportDecision}
        onConfirm={handleConfirmImport}
        onCancel={cancelImport}
        archivedNote={archive.importNote}
      />

      {exportAll.dialog}

      {!unreachable && <ProductsBody
        loading={loading}
        settingsUnread={settingsUnread}
        listedCount={products.length}
        archivedCount={archive.archivedCount}
        onCreateNew={openNew}
        onLoadSample={handleLoadSample}
        projects={gridProjects}
        onOpen={openProject}
        onShare={openShare}
        onExport={handleExport}
        onEdit={openEdit}
        onClone={handleClone}
        onDelete={openDelete}
        onLeave={leave.open}
        leavingId={leave.leavingId}
        onMove={(draggedId, targetId) => { void order.moveOnto(draggedId, targetId, archive.hiddenIds); }}
        colorOpenFor={archive.colorOpenFor}
        onColorOpenChange={archive.setColorOpen}
        onPickColor={archive.pickColor}
        onArchive={archive.archiveId}
        onUnarchive={archive.unarchiveId}
      />}

      {/* What Clone and Archive did, for a screen reader: the tile may be out of sight. Load Sample leaves the page,
          so it speaks through the app's own region (AppShell's AppAnnouncer). */}
      <div role="status" className="sr-only">{announcement}</div>

      {dialog && (
        <ProjectDialog
          key={editTarget ? `edit:${editTarget.id}` : 'new'}
          project={editTarget ? { name: editTarget.name, description: editTarget.description } : null}
          onCancel={() => setDialog(null)}
          onCreate={handleCreate}
          onUpdate={edits => { if (editTarget) handleUpdate(editTarget.id, edits); }}
          onUnchanged={() => setDialog(null)}
          returnFocusTo={() => (editTarget
            ? findTileControl(mainRef.current, editTarget.id, 'edit')
            : newOpenerRef.current)}
        />
      )}

      {deleteTarget && (
        <DeleteProjectDialog
          projectName={deleteTarget.name}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
          returnFocusTo={() => (deleteConfirmedRef.current
            ? null
            : findTileControl(mainRef.current, deleteTarget.id, 'delete'))}
        />
      )}

      {leave.target && (
        <ConfirmDialog
          open
          onClose={leave.cancel}
          onConfirm={() => void leave.confirm()}
          title={LEAVE_TITLE}
          message={leaveConfirmBody(leave.target.name)}
          confirmLabel={LEAVE_BUTTON}
          cancelLabel="Cancel"
          danger
        />
      )}

      {shareTarget && (
        <ShareDialog
          productId={shareTarget.id}
          productName={shareTarget.name}
          onClose={() => setShareTarget(null)}
        />
      )}
    </div>
  );
}

# Architecture

## Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Language | TypeScript | 5.x (strict mode) |
| Framework | React | 19.3.1 |
| Routing | React Router DOM | 7.18.5 |
| Build | Vite | 7.3.1 |
| Styling | Tailwind CSS | 4.2.1 |
| Charts | Recharts | 3.10.1 |
| Persistence | Browser localStorage | — |

## Directory Structure

```
src/
├── main.tsx                          # Entry point, mounts BrowserRouter + App
├── App.tsx                           # Route definitions, all inside the AppShell layout route (the suite frame)
├── index.css                         # Tailwind + the vendored frame stylesheet + dark mode variant + the title's two ramps + scrollbars of the app's own panels (#root *)
├── styles/
│   └── spert-frame.css               # The SPERT® Suite app frame's stylesheet, vendored byte for byte (never edited here; md5 pinned)
│
├── types/
│   └── index.ts                      # Core domain interfaces (Product, Theme, Backbone, RibItem, etc.)
│
├── lib/                              # Pure logic, no React
│   ├── constants.ts                  # Storage keys, schema version, size defaults
│   ├── version.ts                    # APP_VERSION constant (single source of truth)
│   ├── storage.ts                    # localStorage CRUD with debouncing, workspace identity
│   ├── changeLogTrim.ts              # The one rule that shortens a change log (import, local store writes): origin entries and upload units kept, newest fill, one marker per removed stretch
│   ├── prefEntries.ts                # Settings written field by field: entries, the overlap rule, refused paths, the one masked-write builder
│   ├── projectPrefs.ts               # Tile colours and archive (per person, in settings): the normaliser, the 1000-entry cap, entries, the hidden-tile slot rule
│   ├── importExport.ts               # Export product JSON, bundled export, legacy single-file import helper
│   ├── import-utils.ts               # Multi-project import: parse, conflict detection, applyImport (Layer 2 drift re-validation)
│   ├── validateProduct.ts            # Comprehensive schema validation for imported products
│   ├── schemaVersion.ts              # THE single predicate deciding if the destructive v1→v2 migration runs
│   ├── validatorObserver.ts          # Flag-gated observer: runs validateProduct against a CLONE at the read seams, reports only
│   ├── validatorObserverDiff.ts      # Own-key structural diff (live vs. validated clone) used by the observer
│   ├── validatorObserverRegistry.ts  # Synchronous no-op-unless-registered slot the read seams call
│   ├── cloudLoadGuard.ts             # Shape check on projects read from either store: sets aside what cannot be read, gives a missing or unreadable size list the default rows, never rejects a project
│   ├── cloudLoadNotices.ts           # Which open projects had data set aside (read by CloudLoadNotice)
│   ├── sortByOrder.ts                # Pure sort utility for persisted order arrays
│   ├── cloneName.ts                  # A copy's name (Clone, Import as copy): import's (Copy) numbering, never longer than 1000 characters
│   ├── gestureGuard.ts               # Swallows the rest of a double-click after a tile opens its project
│   ├── undoKeys.ts                   # The one rule for the undo keys on the Map and Sizing tabs (Ctrl/Cmd+Z, Shift+Z, Y) and the Mac check
│   ├── framePlace.ts                 # Where a route sits in the frame: the current nav item, a product's tabs, canvas / capped / sticky; the canvas height
│   ├── aiSessionRecords.ts           # Which Connect AI session this browser holds for each product (one localStorage key per product)
│   ├── aiSessionTeardown.ts          # Ending Connect AI sessions outside the hook: sign-out, other sessions ended in the background, and the retry of a failed end
│   ├── progressViewHelpers.ts        # Pure helpers for progress view (pct, delta, comments)
│   ├── sampleData.ts                 # Sample "Billing System v2" product factory
│   ├── progressRule.ts              # The one rule for what counts: sprint order, effective entries, share, completion, lock, a row's records
│   ├── calculations.ts              # Pure totals over the rule (points, project and release figures, stats)
│   ├── doneCard.ts                  # How a finished card looks on the Map and Sizing boards (surface, text)
│   ├── missingSize.ts               # A size label the size list no longer holds: the one test for naming it, and the wording
│   ├── reconciliation.ts            # Unallocated / Over-allocated / Unknown release / Total rows, and the stranded list
│   ├── progressMutations.ts         # Progress helpers (update, remove, comment) + carry on move, allocation save, Bring here, Remove, Clear progress
│   ├── settingsMutations.ts         # Pure cascade deletion (release, sprint) + what a delete would take with it
│   ├── ribHelpers.ts                # forEachRib / reduceRibs / isRibLocked / transferAllocation / computeRibSiblingName
│   ├── productTransforms.ts         # Pure (prev:Product)=>Product transforms shared by useProductMutations + aiOps
│   ├── firestoreCollections.ts      # Centralized Firestore collection-name constants (PROJECTS/PROFILES/SETTINGS/SESSIONS)
│   ├── projectsMembersQuery.ts      # The one members query on projects (the dashboard list and the upload), pinned by landing's rules tests
│   ├── themeColors.ts               # Centralized 8-color palette for themes (solid, light, dot, swatch)
│   ├── exportForForecaster.ts       # Pure transformation: Story Map → SPERT Release Forecaster import format
│   ├── sendToForecaster.ts          # Direct handover to a Forecaster tab (postMessage); returns reasons, never throws
│   ├── crosslinkProtocol.ts         # Pure sender-side handshake reducer (shared shape with Forecaster's copy)
│   ├── exportForExcel.ts            # Excel export: buildExcelWorkbook (pure, testable) + downloadExcelExport (dynamic import)
│   ├── tosConstants.ts              # ToS version, URLs, localStorage keys, app ID
│   └── tosHelpers.ts                # ToS acceptance state management (localStorage + Firestore)
│
├── hooks/
│   ├── useProduct.ts                 # Load/save product state with debounced persistence
│   ├── useProductMutations.ts        # Reusable CRUD hook (pure transforms live in lib/productTransforms.ts)
│   ├── useAiConnectivity.ts          # Connect AI: start, resume and stop a session, the op and session listeners, the heartbeat, the Read-mode snapshot
│   ├── aiSessionStart.ts             # startSession's decisions about the open product's own session: what its read means, the resume write, the create write
│   ├── aiConnectivityUtils.ts        # Pure helpers for useAiConnectivity (seq cursor, consent parse, ops query)
│   ├── aiSessionLock.ts              # A shared Web Lock per live Connect AI session, so another tab can see it is in use
│   ├── aiSessionSwitch.ts            # Starting a session: read, judge and end the other sessions this browser holds
│   ├── useReleaseDrag.ts             # DnD hook for release planning (card + column drag) + pure applyCardDrop
│   ├── useImportState.ts             # State machine for multi-project import (idle/preview/applying/done/error)
│   ├── useProjectOrder.ts            # Projects page order: saved order, drops, and where a clone goes; each order write reads the stored order first; the first settings read
│   ├── useProductArchive.ts          # Products page tile colour, Archive, Show archived (N), their focus and messages, a delete's entry removal
│   └── useDarkMode.ts                # Theme toggle hook (localStorage + system preference)
│
├── components/
│   ├── ui/                           # Generic, reusable UI primitives
│   │   ├── CategoryBadge.tsx         # Core/non-core toggle button
│   │   ├── InlineEdit.tsx            # Click-to-edit text field
│   │   ├── SizePicker.tsx            # T-shirt size dropdown with color coding
│   │   ├── LockedSize.tsx            # A size that cannot change, shown where a SizePicker would be
│   │   ├── Modal.tsx                 # Overlay dialog with Escape/backdrop close
│   │   ├── ConfirmDialog.tsx         # Confirm/cancel dialog (wraps Modal)
│   │   ├── ProgressBar.tsx           # Animated horizontal progress bar
│   │   ├── CollapsibleSection.tsx    # Collapsible section with toggle
│   │   ├── Tooltip.tsx               # Fast tooltip (200ms) via useTooltip hook
│   │   ├── Section.tsx               # Reusable Section and Field layout components
│   │   ├── ThemeToggle.tsx           # The frame's theme button (.sf-theme): Light → Dark → System
│   │   ├── StorageStatusPill.tsx    # The frame's account chip (.sf-chip): local / cloud / sign-in, three states
│   │   └── FirstRunBanner.tsx       # Dismissible first-run ToS informational banner
│   ├── layout/                       # The SPERT® Suite app frame (FRAME26, v0.57.0)
│   │   ├── AppShell.tsx              # The layout route around every page: skip link, brand row, nav row, notices slot, main, footer, Settings dialog
│   │   ├── AppHeader.tsx             # Brand row: the brand link (favicon + gradient title), tagline, theme button, account chip
│   │   ├── AppNav.tsx                # Navigation row: Products (+ a product's seven tabs) · Connect AI · Settings · About · Help Center
│   │   ├── AppFooter.tsx             # The footer (two lines; wording and links unchanged)
│   │   ├── HeadingRow.tsx            # A page's heading row: its h1, optional status text, toolbar
│   │   └── ProductLayout.tsx         # A product's heading row (name, Saved), its notices, its Connect AI session, outlet context
│   ├── settings/                     # Global and per-project settings components
│   │   ├── AppSettingsModal.tsx      # Global settings modal (storage mode + export attribution)
│   │   ├── StorageSection.tsx        # Storage mode toggle, auth UI, migration controls
│   │   ├── SharingSection.tsx        # Product sharing (cloud mode): the owner's members and invitations; a member's Leave product (v0.60.3)
│   │   ├── LeaveProductSection.tsx   # Leave product: confirm, the driver's leaveProduct, then Products (v0.60.3)
│   │   ├── TosConsentModal.tsx       # Clickwrap ToS/Privacy consent modal for cloud sign-in
│   │   ├── SizeMappingSection.tsx    # T-shirt size mapping editor
│   │   └── DataSection.tsx           # Per-project import (parseImportFile + updateProduct) and export buttons
│   ├── product/
│   │   ├── ProjectsToolbar.tsx       # "Products" heading row (the frame's): Export All · Import · Load Sample · New Product
│   │   ├── ProjectGrid.tsx           # Grid of tiles (the frame's .sf-tiles: 3 columns at 1280 and 1440, 4 at 1920); grip drag, drop takes the target's place
│   │   ├── ProjectTile.tsx           # One project's tile: grip, open button over the whole tile, lines, Delete, revealed Share · Export · Edit · Clone · Archive · Tile color; the archived look
│   │   ├── tile-meta.ts              # A tile's lines: items/points/% complete, releases/sprints, unsized and progress not counting
│   │   ├── tile-focus.ts             # Finds a tile's controls by project id and name, never by a selector built from them
│   │   ├── ProductsBody.tsx          # Under the toolbar: the notes, Show archived (N), Loading, the welcome panel, the all-archived line or the grid
│   │   ├── ArchiveControls.tsx       # Show archived (N), the all-archived line and the one-line notes above the grid
│   │   ├── ProjectColorControl.tsx   # A tile's Tile color button and its popover (radio swatches; Escape stops there)
│   │   ├── tile-color-styles.ts      # Tile tints (and the archived half tint), swatches and the colour popover's class strings
│   │   ├── archive-text.ts           # Every sentence tile colour and archive add to the screens
│   │   ├── IconButtons.tsx           # The tile's icon buttons and six-dot grip
│   │   ├── ProjectsEmptyState.tsx    # Welcome panel with Create New Project and Load Sample Project
│   │   ├── DialogShell.tsx           # The page's own dialog shell: portal, inert page, Tab wrap, capture-phase Escape and Ctrl/Cmd+S
│   │   ├── ProjectDialog.tsx         # New Project / Edit Project dialog; Update writes only the fields changed
│   │   ├── DeleteProjectDialog.tsx   # Delete confirmation (alertdialog, focus on Cancel)
│   │   ├── dashboard-styles.ts       # The dashboard's class strings (copied from SPERT Forecaster through a token map)
│   │   ├── button-styles.ts          # Toolbar and icon-button class strings
│   │   ├── ShareDialog.tsx           # Cloud-mode project sharing dialog
│   │   └── ImportPreviewSection.tsx  # Homepage import preview UI: phase rendering + decision rows + result banner
│   ├── insights/
│   │   ├── ReleaseBreakdownTable.tsx # Per-release table plus the rows that add it up to the project
│   │   └── NeedsAttention.tsx        # Unsized, unassigned, incomplete, and progress not counting
│   ├── progress/
│   │   ├── ProgressHeader.tsx        # Sprint selector, group-by buttons, expand/collapse toggle
│   │   ├── SprintSummaryCard.tsx     # Sprint summary stats card
│   │   ├── BurnUpChart.tsx           # Burn-up progress chart
│   │   ├── ProgressRow.tsx           # Individual progress table row
│   │   ├── GroupSummaryHeader.tsx    # Collapsible group header with summary stats
│   │   ├── GroupsFooter.tsx          # What the groups leave out, so they add up to the header
│   │   ├── progressGroups.ts         # Builds the table's groups and rows from current allocations
│   │   └── CommentPanel.tsx          # Assessment note panel for progress rows
│   ├── structure/                    # Structure view sub-components
│   │   ├── BackboneSection.tsx       # Backbone header + rib table grid
│   │   └── RibRow.tsx                # Individual rib item row with drag, edit, stats
│   ├── releases/
│   │   ├── RibCard.tsx               # Draggable card for release kanban
│   │   └── AllocationModal.tsx       # Split-allocation editor modal
│   ├── sizing/                       # Sizing view components
│   │   ├── SizingContent.tsx         # Sizing board renderer (unsized zone, size columns, cells)
│   │   ├── SizingFilterPanel.tsx     # Filter overlay: theme chips + hide-completed toggle
│   │   ├── useSizingLayout.ts        # Layout computation + constants + SizingFilter type
│   │   └── useSizingDrag.ts          # Pointer-event drag hook for sizing (rib drags only)
│   └── storymap/                     # Interactive story map components
│       ├── MapCanvas.tsx             # Pan/zoom container with pointer events
│       ├── MapContent.tsx            # Map rendering (headers, lanes, cells, add buttons)
│       ├── ThemeHeader.tsx           # Theme label: click opens its panel, double-click renames, drag handle, delete
│       ├── BackboneHeader.tsx        # Backbone label: click opens its panel, double-click renames, drag handle, delete
│       ├── HeaderName.tsx            # Name wrapper shared by both headers: click vs double-click, description glyph and tooltip
│       ├── MapEntityPanel.tsx        # Docked theme/backbone panel: name, counts, description
│       ├── useMapSelection.ts        # The map's one selection (rib/release/theme/backbone) and the pending name-click open
│       ├── mapEntity.ts              # Pure helpers: entity keys, backbone resolver, description lookup
│       ├── RibCell.tsx               # Rib card on the map with drag grip and delete
│       ├── ReleaseDivider.tsx        # Release lane divider with clickable label
│       ├── UnassignedLane.tsx        # Unassigned lane at bottom of map; also draws the Unknown release lane above it
│       ├── DropHighlight.tsx         # Visual drop target indicator
│       ├── InsertionIndicator.tsx    # Blue line showing drop position (rib/backbone/theme)
│       ├── DragGhost.tsx             # Card-stack preview following cursor during drags
│       ├── RibDetailPanel.tsx        # Slide-out panel for rib details (rename, category, size, notes)
│       ├── ReleaseDetailPanel.tsx    # Slide-out panel for release details
│       ├── useMapLayout.ts           # Layout computation + constants (columns, lanes, cells)
│       ├── useMapDrag.ts             # Pointer-event drag hook (rib/backbone/theme drags)
│       ├── useInlineEdit.ts          # Shared inline-edit hook for map headers
│       ├── mapMutations.ts           # Pure mutation helpers (move rib/backbone/theme)
│       └── mapDragHelpers.ts         # Drag commit logic (dispatches to mapMutations)
│
└── pages/                            # Route-level views
    ├── ProductList.tsx               # Home: the Projects dashboard (tiles, dialogs, order, focus)
    ├── StructureView.tsx             # Story map editor (themes/backbones/ribs)
    ├── StoryMapView.tsx              # Interactive visual story map
    ├── SizingView.tsx                # Drag-and-drop t-shirt sizing board
    ├── ReleasePlanningView.tsx       # Kanban release board
    ├── ProgressTrackingView.tsx      # Sprint progress tracking
    ├── InsightsView.tsx              # Analytics dashboard
    ├── SettingsView.tsx              # Product configuration
    ├── ChangelogView.tsx             # Version history (reads CHANGELOG.md)
    ├── AboutView.tsx                 # About page (purpose, data security, license)
    └── NotFoundView.tsx              # An address no route matches: "Page not found", inside the frame

legal/
├── TOS.pdf                           # Reference copy of Terms of Service
└── PRIVACY.pdf                       # Reference copy of Privacy Policy
```

## Data Model

```
Product
├── id, name, description, schemaVersion
├── sizeMapping: [{ label, points }]
├── releases: [{ id, name, order, description, targetDate }]
├── sprints: [{ id, name, order, endDate }]
├── releaseCardOrder: { [colId]: [ribId, ...] }
├── sizingCardOrder: { [sizeLabel|'unsized']: [ribId, ...] }
├── _originRef                                      # Workspace reconciliation token (set at creation)
├── _changeLog: [{ t, op, entity, id?, source? }]   # Structural operation log (capped at 500). op: 'create'|'add'|'delete'|'import'|'cloud-migration'|'duplicate'|'split'. source: originating entity ID for 'duplicate' (product) and 'split' (rib).
└── themes: [Theme]
    ├── color?                                      # Optional color key (blue, teal, violet, etc.)
    ├── description?                                # Theme description (max 2,000 chars at the editor and AI; absent reads as '')
    └── backboneItems: [Backbone]
        ├── description?                            # Backbone description (same rules)
        └── ribItems: [RibItem]
            ├── size, category (core/non-core)
            ├── notes?                                  # Free-form notes (max 2,000 chars)
            ├── releaseAllocations: [{ releaseId, percentage, memo }]
            └── progressHistory: [{ sprintId, releaseId, percentComplete, comment?, updatedAt? }]

Export-time only fields (injected by exportProduct, not stored in localStorage):
├── _storageRef                                     # Exporting browser's workspace token
├── _exportedBy                                     # User name from Export Attribution preferences
└── _exportedById                                   # User identifier from Export Attribution preferences
```

## Data Flow

```
localStorage ──load──> useProduct hook ──context──> Views
                                          │
                                     updateProduct()
                                          │
                              useProduct ──debounced save──> localStorage
```

All state mutations flow through `updateProduct(prev => next)`. The `useProductMutations` hook provides convenience wrappers for common operations (update theme, backbone, rib; add items; reorder). Structural mutations (add/delete) also append entries to the product's `_changeLog` for export pipeline diagnostics.

## Key Design Decisions

1. **Pure calculations** — `calculations.js` has zero side effects. Every function derives values from the product object. This makes the logic testable and cacheable with `useMemo`.

2. **Dual DnD systems** — Release planning uses native HTML5 DnD with refs (`dropTargetRef`, `dropBeforeRef`) to avoid stale closures. The story map uses pointer events (`useMapDrag`) for smoother drag with three types: `'rib'`, `'backbone'`, `'theme'`. Window-level `pointermove`/`pointerup` listeners ensure reliable delivery.

3. **Atomic state updates** — Cross-column card moves combine allocation changes + card order into a single `updateProduct` call to prevent race conditions between separate state updates.

4. **Per-release progress** — Progress is tracked per-release per-sprint. Each `progressHistory` entry has a `releaseId` and a `percentComplete`, the share of the WHOLE rib done, credited to that release. `progressRule.ts` is the one statement of what counts: only the first entry for a (sprint, release) whose sprint exists, only on a current allocation, up to that allocation; a rib is the sum of its shares, capped at 100. Anything else is an inert record: it stays stored, counts in no total and locks nothing. Inert records above 0 are listed in Insights' Needs Attention. Every figure the app shows adds points over that rule, so two views cannot disagree. Schema migration (v1→v2) uses a waterfall algorithm to distribute old global entries across allocations.

5. **Assessment notes** — Each progress entry can carry an optional `comment` and `updatedAt` timestamp. Notes are entered via expandable rows in the progress table, with full history shown newest-first. Clearing a progress value removes the entry entirely unless it has a comment attached.

6. **Sprint-aware progress** — `progressAsOf()` takes the effective value at the latest sprint at or before the one asked for, by sprint order, never array position, enabling historical views. Progress regression (negative deltas) is allowed to keep data honest.

7. **Debounced persistence** — Saves are debounced (500ms for products, 100ms for index) to avoid excessive writes during rapid edits, while `saveProductImmediate` is used for critical operations like create/import.

8. **Interactive story map** — The visual map uses absolute positioning with a computed layout (`useMapLayout`). Pan/zoom is handled via CSS `transform` on a container div. Pointer events (not HTML5 DnD) power drag-and-drop: after an 8px threshold, rib drags are free-form 2D (track both release lane and backbone column simultaneously), backbone drags are X-axis only, theme drags are X-axis only. `computeLayout` sorts cells by `releaseCardOrder`; `mapMutations.js` translates per-column insert indices to global card order positions via `spliceCardOrderByColumn`. Window-level `pointermove`/`pointerup` listeners ensure reliable event delivery even when the pointer moves over child elements. Themes with no backbones emit placeholder `themeSpan` entries (`isEmpty: true`) that reserve a grid slot, so every theme is visible on the map immediately after creation.

9. **Undo/redo** — An in-memory stack of product snapshots (capped at 30) stored in `useProduct`. Every `updateProduct` call pushes the previous state onto the undo stack. Ctrl+Z pops undo, Ctrl+Shift+Z pops redo. No persistence — undo history resets on page refresh.

10. **Map pan vs click disambiguation** — `MapCanvas` uses a blacklist approach: `setPointerCapture` starts panning on any pointerdown except when the target is inside an element with `data-rib-id` or `data-release-id`. This allows clicks on rib cards and release labels to reach their handlers while panning works everywhere else.

11. **Sizing view** — A dedicated tab for bulk-sizing rib items. Reuses `MapCanvas` (pan/zoom) and `DragGhost`. Layout is computed by `useSizingLayout` with an unsized grid zone on top and t-shirt size columns below. Rib items with progress > 0% are locked (visually dimmed, no drag handle) to prevent re-sizing active work. Drag hook (`useSizingDrag`) commits both size change and `sizingCardOrder` position in a single `updateProduct` call. `computeSizingLayout` sorts cells by `sizingCardOrder` (keyed by size label or `'unsized'`). An optional `SizingFilter` (theme chips + hide-completed toggle) gates the `forEachRib` loop inside `computeSizingLayout`; filter state is ephemeral (not persisted). `SizingFilterPanel` is a dumb UI component rendered via `MapCanvas`'s `overlayControls` prop.

12. **MapCanvas overlay slot** — `MapCanvas` accepts an optional `overlayControls` ReactNode prop. It renders in a flex column alongside the zoom controls at `top-3 right-3`, stacking naturally below the zoom bar via `flex-col gap-2`. This keeps view-specific overlay controls (e.g., sizing filter) positioned relative to the zoom bar without pixel guessing across zoom levels.

13. **Click/double-click disambiguation** — Release labels use a 200ms timer to distinguish single-click (open detail panel) from double-click (inline rename). The timer is cancelled if a double-click fires within the window.

14. **Dark mode** — Class-based dark mode using Tailwind CSS 4's `@custom-variant dark`. The `.dark` class toggles on `<html>`. A synchronous inline script in `index.html` reads localStorage before React renders to prevent FOUC. The `useDarkMode` hook manages state, persists preference to `spert-theme` in localStorage, and falls back to `prefers-color-scheme`. Recharts components use conditional JS hex values (not Tailwind classes) via `isDark` from the hook.

15. **Theme colors** — Each theme has an optional `color` field (e.g. `'blue'`, `'teal'`). `themeColors.js` defines 8 color options with Tailwind classes for solid (theme header), light (backbone header), dot, and swatch contexts. `getThemeColorClasses(theme, index)` resolves the color: uses `theme.color` if set, otherwise falls back to index-based cycling. No schema migration needed — themes without a `color` field use the fallback.

16. **Forecaster export** — `exportForForecaster.js` transforms Story Map data into the SPERT Release Forecaster's import format. Releases map to milestones with incremental `backlogSize` — the work REMAINING in each release (allocated points less recorded progress, via `getReleasePoints`, as of the last exported sprint), not cumulative and not the release total. A fully done release is sent as `0`, Forecaster's "completed" value. The payload declares this with `milestoneBacklog: 'remaining'`, because exports before v0.53.8 sent release totals in the same field. Sprint velocity (`doneValue`) is project completed at the sprint less at the sprint before, and `backlogAtSprintEnd` is total points less completed, both from `getProjectTotals`, so the Progress tab's remaining is what Forecaster receives. Zero-point releases are skipped. The export is a pure function with no side effects; `downloadForecasterExport` handles the browser download. Both `downloadForecasterExport` and `sendToForecaster` gate on `checkForecasterExport` (v0.53.10): first `checkSprintFinishDates`, which refuses a product with any sprint that has no finish date (the builder would otherwise drop it silently, and a project whose Sprint 1 was never dated has no dated sprints at all), then `checkForecasterCompatibility`. One predicate, `hasFinishDate`, decides both what the builder drops and what the check names.

16. **Collapsible group summaries** — Progress tab group headers display item count, total points, % done, and a mini progress bar. Groups are collapsible via a `collapsedGroups` Set (reset on groupBy or sprint change). Both follow the selected sprint. Release groups show allocated points and `getReleasePercentComplete`; backbone/theme groups show whole ribs weighted by points. A footer shows what the groups leave out, so they add up to the header. Release Planning column headers also show a progress bar via the same `ProgressBar` component.

17. **ToS & Privacy Policy acceptance (v0.17.0)** — Browsewrap footer links (ToS + Privacy Policy) render on all pages via the frame's `AppFooter` (every page but the Map and Sizing). A first-run banner (dismissed via `spert_firstRun_seen` localStorage key) informs new visitors that Cloud Storage requires agreement. A clickwrap consent modal (`TosConsentModal`) gates Cloud Storage sign-in — users must check a checkbox and click "Enable Cloud Storage" before Firebase Auth fires. Post-auth, `AuthProvider` writes acceptance to Firestore at `users/{uid}` with version, timestamp, auth provider, and originating app ID. Returning users are verified on app load: if the stored ToS version doesn't match the current version, the user is signed out and must re-accept. `tosHelpers.js` provides pure async functions for localStorage caching and Firestore read/write; `tosConstants.js` centralizes version strings and keys.

19. **Excel export** — `exportForExcel.ts` transforms a `Product` into a three-sheet ExcelJS workbook, ordered high level to detail since v0.54.3 (Excel opens on the first): Sheet 1 (Themes & Backbones, added v0.54.2 as "Backbone Items") walks the themes themselves, so a theme with no backbones and a backbone with no ribs still appear: a shaded theme row carrying the theme's description, then one row per backbone (theme name repeated in column A for filtering) with its description; Sheet 2 (Release Summary) has one row per release; Sheet 3 (Rib Items) has one data row per rib item with a color-coded theme group header row before each theme. Each sheet is built by its own function (`addThemesAndBackbonesSheet`, `addReleaseSummarySheet`, `addRibItemsSheet`), and `buildExcelWorkbook` calls them in sheet order. Until v0.54.2 Rib Items was the first sheet, so anything reading the export by sheet position, rather than by name, changed with v0.54.3. `buildExcelWorkbook(product, ExcelJS)` accepts the ExcelJS constructor as a parameter so it is a pure async function testable in Vitest without a browser. `downloadExcelExport(product)` owns the dynamic `import('exceljs')` so ExcelJS (~1 MB) stays out of the initial bundle and loads on demand. Theme group header rows span all 10 Rib Items columns (`RIB_ITEM_COLUMNS`) via `mergeCells` (called before setting value/style). % Complete cells are conditionally filled: green (`FFD1FAE5`) at 100%, yellow (`FFFEF3C7`) for partial progress. The rib Description column (width 60, v0.54.2, placed just before Notes so columns A–H keep their places) and the Notes column (width 80) use `wrapText: true` + `vertical: 'top'` alignment on data cells only. Every text cell goes through `safeCell` (formula-injection guard).

18. **Workspace reconciliation** — Each browser gets a persistent workspace token (`rp_workspace_id` in localStorage, generated once via `getWorkspaceId()`). Products carry `_originRef` (set at creation, preserved across imports) for data provenance tracking. `_storageRef` is injected at export time from the current workspace token for cross-session identification. `appendChangeLogEntry()` maintains a capped (500-entry) structural operation log (`_changeLog`) for export pipeline diagnostics. Export Attribution preferences (`exportName`, `exportId`) are stored in `rp_app_preferences` and injected as `_exportedBy`/`_exportedById` at export time for team workflow traceability.

20. **Crosslink transport to SPERT Forecaster (v0.53.0)** — `sendToForecaster.ts` hands a project
directly to a Forecaster tab in the same browser, replacing the JSON download/upload round trip.
`window.open` targets Forecaster with `?crosslink=storymap&xid=…`, then the export is transferred
over `postMessage`: `OPEN → OFFER → ACK|NACK`, keyed on `opcode` / `protocol` / `exchangeId`.
`crosslinkProtocol.ts` holds the handshake as a **pure reducer**, which is what makes the state
machine testable without a browser (jsdom's `window.open` returns `undefined`, so the real one is
injected via `SendDeps`).
**The JSON download is retained deliberately** — `postMessage` is same-browser only, so the file
remains the cross-device path; removing it would remove a capability.
`sendToForecaster` **returns reasons and never throws**, matching `downloadForecasterExport`: a
malformed sprint date throws out of the builder while a blocked popup is the house `if (!w) throw`
pattern, so a single try/catch would tell a popup-blocked user their sprint dates are invalid.
Both paths serialise through the **one** `serialiseForecasterExport`, so the bytes Forecaster
receives are identical to the bytes the file would have contained.
`window.opener` is the transport, so the `window.open` deliberately omits `noopener`/`noreferrer`
— unlike every other `_blank` in this app.

21. **Progress carries with a moved rib (v0.53.17)** — Progress entries are keyed by release, so a rib that changes release has to take them along. `carryProgress` in `progressMutations.ts` trades the two releases' keys: nothing merges and nothing is dropped, which is why a move changes no rib-level figure and dragging back restores the array. The one exception is a rib with nothing recorded on its source and positive records on its target: history is left alone and those records count again. A real 0 is a record, so it swaps. Every writer changes allocations and history in one `updateProduct`, so undo restores both. `applyRibTransfer` serves the two drag systems; the allocation dialog (`saveRibAllocations`) and the AI's `moveRibInProduct` keep their own allocation writes and carry through `withCarriedProgress`. `detectAllocationMove` is the one statement of what counts as a move: exactly one release out and one in, with a 0% row absent on both sides. A drop (to Unassigned, or a release removed) deletes nothing.

22. **Acting on progress that is not counting (v0.53.19)** — Needs Attention lists records that do not count, and only a user's click changes them. A row's records are stated once, by `rowRecords` in `progressRule.ts`: the entries on a release, with a known sprint, that do not count. The list, "Bring here" and "Remove" all read it, and it compares entries by identity, because a row can be a duplicate behind an effective entry, with the same (sprint, release) as the entry that counts. "Bring here" is the one place two series combine: `min(100, row + current)` for each sprint, offered only by `bringHereTarget`. A comment is never cut: when two will not fit `MAX_MEMO` together, the row's stays under its old release. Every action is one `updateProduct`, and every confirm says where undo is, because only Map and Sizing have undo keys; the stack lives in `ProductLayout`, so it survives the tab change. `lockingSprint` is the one statement of what locks a rib, and `hasCountingProgress` reads it.

23. **The Unknown release lane (v0.53.21)** — An allocation to a release the project does not hold has no lane in `releaseLanes`, and its rib is not unassigned. `computeLayout` puts each such allocation in a separate `unknownLane`, between the releases and Unassigned, present only when it holds a card. It is a field of its own rather than an entry in `releaseLanes`, so nothing that reads lanes has to exclude it: hit-testing never returns it, so a card cannot be dropped into it, and it offers no "+ Rib". A card there keeps the id it holds as `releaseId`, which is what lets a drag move that allocation and carry its progress. The cards stay in rib order, because `releaseCardOrder` cannot be reordered from a lane that is not a drop target. `validateProduct` removes such allocations from any file holding a release, so the state comes from a file holding none. A drop on Unassigned clears the allocation and leaves its records counting nowhere and unlisted, because `strandedSeries` shows only records on a release that exists.

24. **The size lock on every surface (v0.53.22)** — A rib is locked when an effective entry above 0 sits on a current allocation, in any sprint. Sizing, the AI's guards and the AI snapshot read that through `isRibLocked`; the Structure tab and the Map's detail panel read it through `ribSizeLockNote`, which is null exactly when `isRibLocked` is false, so the lock and its explanation arrive together. Both offer `LockedSize` in place of `SizePicker`, so no size write is reachable. The Sizing dialog keeps its strip at the save boundary, because its form state can hold a size. There is no exception for a rib with no size yet. A rib in Unassigned is not locked, by the same rule, so dragging one out, resizing it and dragging it back still works; it is the way to re-estimate a rib without deleting its records. Editing a size's points in Settings is not covered by the lock.

25. **A client's own save, in the cloud (v0.53.29)** — `onProductChange` never reports a client's own save: the local write fires with `hasPendingWrites`, which it skips, and the ack is a metadata-only change, which `onSnapshot` does not deliver. That is what keeps an edit made while a save is on its way, because a listener callback replaces the whole product. So `onProductSaved` reports each landed save with the `updatedAt` it stored, and `useProduct` takes the time from it and nothing else. A refused save does not report, and a save waiting offline reports when it lands.

26. **Theme and backbone descriptions on the Map (v0.54.0)** — A single click on a theme or backbone name opens its panel 200 ms later; a double click renames instead. `useMapSelection` holds the map's one selection, so the rib, release, theme and backbone panels cannot be open together, and it owns the one pending name-click open: a different name replaces it, and any other selection, a press in the map or the panel, or a drag armed when it fires (read from `dragPointerRef`, never from state) cancels it. The theme/backbone panel has no backdrop: from `md` up it docks beside the map (the map area narrows and its controls, legend and badges move with it), below `md` it covers the map. Its description editor is keyed by entity (a backbone's key carries the theme it was clicked in, so two backbones sharing an id get separate editors), commits on blur, and commits on unmount while focused and changed (`useBufferedField`'s opt-in `commitOnUnmount`), because a rib-card press cancels pointerdown and moves no focus. A capture-phase pointerdown on the map area blurs the panel's field first. A backbone is resolved by id in the theme it was clicked in, else in whichever theme now holds it; nothing is written if it resolves nowhere. Import clears a non-text theme or backbone description to `''` and never asserts its length; the read guard does the same. Connect AI's snapshot carries both descriptions with a positive `themeBackboneDescriptionsIncluded` marker, and a third rung drops them (marker `false`) before the snapshot is skipped.

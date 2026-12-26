# ACCT26 T12 fixtures — Story Map (Pilot-ACCT-SM capture)

Browser-storage snapshots for v0.62.0's adoption tests (T12), each produced by running **that release's own code** in jsdom,
in a scratch `git archive` export of the release made outside the repository (`/private/tmp/claude-501/s/109191207227/scratchpad/capture-<tag>/`,
`npm ci` from that release's own lockfile). No real browser, no Firestore, no sign-in; every value is synthetic
(uids `uid-U` / `uid-V`, names "Test Student …", ids `<8-hex fixture prefix>-0000-4000-8000-<n>`).

## Layout

- `fixtures/<F>.json` — `{ fixture, release, commit, capturedBy, planted[], localStorage, sessionStorage, account?, notes }`. Keys are sorted. `account` (when present) is the stand-in Firestore's documents by path, as the release's own code wrote them.
- `scripts/<tag>-<F>.test.tsx` — the capture script; `scripts/<tag>-helpers.tsx` (copied in as `zzhelpers.tsx`) and `scripts/zzcapUtil.ts` (serialiser, deterministic uuids, fixed clock).
- `run.sh <tag> <script>` copies the helper(s) and one script into that export's `src/__tests__/` and runs `npx vitest run` there. `run-all.sh` re-captures all of them in dependency order (F7 reads `F5.json`). Two full runs gave byte-identical JSON (md5 compared).

Determinism: `crypto.randomUUID` is spied to a counter (prefix per fixture, so fixtures can be combined in one store), and `Date` is faked (`toFake: ['Date']`; real timers, so debounced writes run as shipped, then flushed).

Releases: v0.61.0 = `ed151fe528be67080f6a01ce924fb87ac6b7f942` (tag v0.61.0); v0.56.0 = `a687368ca3bc2b87f38c382ecc8ad39cb3efe937` (tag v0.56.0); v0.53.13 = `92a365bc3a3fc631c590f60ea08ce95b3b0be3ba` (tag v0.53.13, the last release with TOS_VERSION `10-05-2026`: introduced v0.53.9 `9bb57a1`, replaced v0.53.14 `5e613c4`); v0.32.1 = `9dd80a77b3dd38c3334719ed9003709b224dba35` (**no git tag**; commit "chore(release): v0.32.1").

## In this folder

F1, F2, F3, F5, F6, F7, F8, F9, F13, F13b, F13c and F14 came with the engine (Step 2's first commits); F4, F10, F11,
F11b and F12 were copied in, byte for byte, with the contract tests (T12, `src/__tests__/account/T12-adoption.test.tsx`).
**F15 (the near-full store, 4.5 MB) is not copied:** a full store is modelled by a refusing `setItem` in
`account/upload.test.ts` ("a full store …", L-14), which tests the same branch without a 4.5 MB file in the repository.

Every capture from v0.33.0 on lacks the legacy-key migration's marker `_rp:migration-v1-done`: the scripts drove each
release's modules, not its `main.tsx`, which writes the marker at every page load from v0.33.0 on. A real browser of
those releases always holds it, so T12 adds it to those fixtures (`seedPostV033()`); without it `runLegacyMigration`
treats the store as pre-v0.33.0 and rewrites `rp:local:products_index` from the absent legacy index. F9 (v0.32.1) is
loaded without it, so the migration runs, as it would.

**The Terms version was edited after the capture (v0.63.1).** Every capture made at `10-26-2026` means "has accepted the
current Terms", so when TOS_VERSION moved, its literal strings moved with it, to `12-31-2026`: F2, F3 (the browser and
`users/uid-U`), F4, F5, F7, F8, F11, F12 (the browser and `users/uid-U`), F13, F13b and F13c. Nothing else in them was
touched. F9 (`04-05-2026`) and F11b (`10-05-2026`) mean "an old version" and keep what their releases stored. Do the same
at the next edition.

## Fixtures

| Fixture | Release | Commit | Script | Planted (and why) |
|---|---|---|---|---|
| F1 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F1.test.tsx` | — |
| F2 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F2.test.tsx` | — |
| F3 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F3.test.tsx` | — |
| F4 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F4.test.tsx` | — |
| F5 | v0.56.0 | `a687368ca3bc` | `scripts/v0.56.0-F5.test.tsx` | — |
| F6 | v0.56.0 | `a687368ca3bc` | `scripts/v0.56.0-F6.test.tsx` | rp:uid-U:product_f6000000-0000-4000-8000-000000000004 |
| F7 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F7.test.tsx` | rp:uid-U:product_x (invalid JSON, before the fold; the fold then moved its text to rp:uid-U:unreadable_product_x); QuotaExceededError injected by a Storage.prototype.setItem spy |
| F8 | v0.56.0 | `a687368ca3bc` | `scripts/v0.56.0-F8.test.tsx` | — |
| F9 | v0.32.1 | `9dd80a77b3dd` | `scripts/v0.32.1-F9.test.tsx` | rp_product_f9000000-0000-4000-8000-000000000004: object planted at v0.14.2's import shape (extra top-level legacyExtra), stored through v0.32.1's saveProductImmediate; rp_product_bad = invalid JSON, plus its rp_products_index entry; rp_products_index entry {id:"ghost"} with no rp_product_ghost key |
| F10 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F10.test.tsx` | — |
| F11 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F11.test.tsx` | — |
| F11b | v0.53.13 | `92a365bc3a3f` | `scripts/v0.53.13-F11b.test.tsx` | — |
| F12 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F12.test.tsx` | — |
| F13 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F13.test.tsx` | account: spertstorymap_projects/fd000000-0000-4000-8000-000000000001.members["uid-U"] = "editor" (the landing-page invitation function's write; not Story Map code) |
| F13b | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F13.test.tsx` | — |
| F13c | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F13.test.tsx` | account: spertstorymap_projects/fdc00000-0000-4000-8000-000000000001.members["uid-U"] = "editor" (as F13) |
| F14 | none (planted) | `none` | `scripts/v0.61.0-F14.test.tsx` | rp:zz:foo; spert_future |
| F15 | v0.61.0 | `ed151fe528be` | `scripts/v0.61.0-F15.test.tsx` | — |

Why each plant:

- **F6** — v0.56.0 has no code path that writes an unlisted `rp:{uid}:product_*` on purpose (in the field: a lost debounced index write, or an older tab). The product object is v0.56.0's own `createNewProduct` output; only the key write is direct. The rest of F6 (removing the listed products, index and settings) is v0.56.0's own `signOutCleanup`.
- **F7** — the invalid JSON in `rp:uid-U:product_x` (a corrupted value) and the full store (a `Storage.prototype.setItem` spy throwing `QuotaExceededError` from the fold's first write of the second product on). Everything else is v0.61.0's own `foldLocalStore` run over F5's v0.56.0-captured store.
- **F9** — v0.32.1's import strips unknown top-level fields (`validateProduct`, since v0.14.3), so the `legacyExtra` product is planted at v0.14.2's import shape (`fbfc247:src/lib/importExport.js` kept every field) and stored through v0.32.1's own `saveProductImmediate`, which keeps it. The corrupt `rp_product_bad` (listed) and the index entry `ghost` with no product are planted too.
- **F13, F13c** — `members["uid-U"] = "editor"` on V's account document: that write is the landing page's invitation Cloud Function, not Story Map code.
- **F14** — both keys are planted by definition (no release writes them).

## Per-fixture detail

**F1** (v0.61.0). Signed out, local mode (spert-storage-mode never written: the app writes it only on a switch). Two products made by createNewProduct and the local driver's createProduct (saveProductImmediate); settings through the local driver's writePreferences (per-field entries, flushed). rp_workspace_id written by getWorkspaceId inside createNewProduct. spert-theme by useDarkMode (toggled twice: dark), spert_firstRun_seen by FirstRunBanner's Got it, spert_map_hint_dismissed by MapCanvas's Dismiss. Clock fixed at 2026-11-20T10:00Z; crypto.randomUUID made deterministic (prefix f1000000).

Keys: `rp:local:preferences`, `rp:local:product_f1000000-0000-4000-8000-000000000001`, `rp:local:product_f1000000-0000-4000-8000-000000000003`, `rp:local:products_index`, `rp_workspace_id`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`

**F2** (v0.61.0). Phase 1 signed out (as F1: product Browser Alpha, rp:local:preferences). Phase 2: cacheTosAcceptance (the Terms gate caches before the popup), then the release's own StorageProvider mounted with useAuth mocked to uid-U: its effect bound the preferences namespace to uid-U and ran the (empty) fold; switchMode('local') wrote spert-storage-mode; product Signed-in Beta created through the provider's local driver (lands in rp:local since v0.56.1); U's settings through that driver's writePreferences -> rp:uid-U:preferences. Firebase not configured in the export, so no auth SDK keys exist (the real browser also holds Firebase Auth's own IndexedDB; not part of this fixture). Clock fixed; uuids prefix f2000000.

Keys: `rp:local:preferences`, `rp:local:product_f2000000-0000-4000-8000-000000000001`, `rp:local:product_f2000000-0000-4000-8000-000000000003`, `rp:local:products_index`, `rp:uid-U:preferences`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F3** (v0.61.0). Signed out: two products and rp:local:preferences (as F1). Sign-in: cacheTosAcceptance, then the release's writeTosAcceptance('uid-U', 'google.com') against the stand-in (users/uid-U in account; acceptedAt is the stand-in's '<serverTimestamp>' marker). StorageProvider mounted for uid-U; the release's migrateLocalToCloud('uid-U', both ticked) against src/__tests__/fixtures/mergeFieldsFirestore.ts (that release's own masked-write stand-in) uploaded both under new ids with {op:'cloud-migration', uid, source: <local id>}, wrote spertstorymap_settings/uid-U (order and colour copied); switchMode('cloud') wrote spert-storage-mode. The clear was NOT offered/taken, so the rp:local copies remain (R67 lineage (b) recognises them). No rp:uid-U:preferences: the person never wrote settings signed in. Not captured: spertstorymap_profiles/spertsuite_profiles docs AuthProvider writes at sign-in.

Keys: `rp:local:preferences`, `rp:local:product_f3000000-0000-4000-8000-000000000001`, `rp:local:product_f3000000-0000-4000-8000-000000000003`, `rp:local:products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`; account: `spertstorymap_projects/f3000000-0000-4000-8000-000000000004`, `spertstorymap_projects/f3000000-0000-4000-8000-000000000006`, `spertstorymap_settings/uid-U`, `users/uid-U`

**F4** (v0.61.0). No products. cacheTosAcceptance (Terms ticked), then the release's writeTosAcceptance('uid-U') with setDoc on users/* refused permission-denied (a wrapper over the stand-in's setDoc, whose refuseWhen does not cover merge writes): it logs and swallows, so the acceptance stays cached and no users doc exists (account is empty). StorageProvider for uid-U; testCloudConnection (a settings read) then switchMode('cloud') wrote spert-storage-mode. "First load pending" is not a storage state: the test's fake should hold the account list unresolved. uuids prefix f4000000 (only rp_workspace_id is absent: no product was created, so getWorkspaceId never ran).

Keys: `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F5** (v0.56.0). UI keys signed out; then cacheTosAcceptance and the release's own StorageProvider mounted with useAuth mocked to uid-U: v0.56.0 binds ONE namespace (products, index, preferences) to the uid. switchMode('local'); two products through the provider's local driver -> rp:uid-U:product_*, rp:uid-U:products_index; settings through its writePreferences -> rp:uid-U:preferences (order, colour, archive, attribution, caution). No rp:local:* at all: this person never used the app signed out. Never folded (v0.56.0 has no fold). Clock 2026-11-10; uuids prefix f5000000.

Keys: `rp:uid-U:preferences`, `rp:uid-U:product_f5000000-0000-4000-8000-000000000001`, `rp:uid-U:product_f5000000-0000-4000-8000-000000000003`, `rp:uid-U:products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F6** (v0.56.0). As F5 (signed in as uid-U, Local, two listed products and settings under rp:uid-U), then ONE PLANTED key: rp:uid-U:product_<orphan> holding a product made by the release's createNewProduct but written directly so the index does not list it (v0.56.0 has no code path that writes an unlisted product key on purpose; in the field it arises from a lost debounced index write or an older tab). Then the release's own signOutCleanup (the Sign out button, active namespace uid-U, switchMode absent so it wrote spert-storage-mode 'local' directly): it removed the two LISTED products (clearAllLocalProducts walks the index), the index and rp:uid-U:preferences, and cleared spert_tos_accepted_version; the unlisted orphan survived. That surviving orphan is S-d. Firebase not configured, so no firebaseSignOut. uuids prefix f6000000.

Keys: `rp:uid-U:product_f6000000-0000-4000-8000-000000000004`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`

**F7** (v0.61.0). Seeded with F5.json (v0.56.0 a687368's own output: rp:uid-U:* signed-in Local store, two listed products, settings). Planted rp:uid-U:product_x = invalid JSON. Then v0.61.0's own foldLocalStore('uid-U') (jsdom has no navigator.locks, so the fold's 30 s fallback lock was taken and released). A setItem spy made the store "full" from the fold's first write of the second listed product (f5000000-0000-4000-8000-000000000003) onwards. Outcome {"moved":1,"copies":0,"unreadable":1,"stopped":true}: the unreadable key was set aside to rp:uid-U:unreadable_product_x (it was unlisted, so the index kept its two entries); the first listed product moved to rp:local and its rp:uid-U entry dropped; the second stays in rp:uid-U (S-e). rp:uid-U:preferences untouched (no copies). The fallback lock key was removed (removeItem is not affected by the spy). Clock 2026-11-22.

Keys: `rp:local:product_f5000000-0000-4000-8000-000000000001`, `rp:local:products_index`, `rp:uid-U:preferences`, `rp:uid-U:product_f5000000-0000-4000-8000-000000000003`, `rp:uid-U:products_index`, `rp:uid-U:unreadable_product_x`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F8** (v0.56.0). Two people, one browser, v0.56.0. V signed in (cacheTosAcceptance, StorageProvider bound to uid-V, Local): two products and V's settings under rp:uid-V:*. V's session then ended WITHOUT signOutCleanup (another tab signed out, or the token could not refresh), so nothing was removed. U signed in the next day: two products and U's settings under rp:uid-U:*. spert_tos_accepted_version is the last cache (U's). Attribution: V "Test Student V"/T-0003, U "Test Student U"/T-0002. uuids prefix f8000000.

Keys: `rp:uid-U:preferences`, `rp:uid-U:product_f8000000-0000-4000-8000-000000000004`, `rp:uid-U:product_f8000000-0000-4000-8000-000000000005`, `rp:uid-U:products_index`, `rp:uid-V:preferences`, `rp:uid-V:product_f8000000-0000-4000-8000-000000000001`, `rp:uid-V:product_f8000000-0000-4000-8000-000000000003`, `rp:uid-V:products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F9** (v0.32.1). v0.32.1 (last release before namespaces; not a git tag, commit 9dd80a7 "chore(release): v0.32.1"). UI keys; cacheTosAcceptance (TOS_VERSION at that release is '04-05-2026', a stale value for today); StorageProvider mounted with useAuth mocked to uid-U (v0.32.1 binds no namespace); switchMode('local'). Two products via the local driver -> rp_product_* / rp_products_index. Settings via the driver's savePreferences, whole objects spread over the stored one, as AppSettingsModal/ProductList did -> rp_app_preferences {exportName, exportId, projectOrder, suppressLocalStorageWarning}. Not present: _rp:migration-v1-done (v0.33.0 writes it). Product ids f9000000-…; legacy _changeLog entries have no seq (pre-v0.33.0 shape). Clock 2026-04-10.

Keys: `rp_app_preferences`, `rp_product_bad`, `rp_product_f9000000-0000-4000-8000-000000000001`, `rp_product_f9000000-0000-4000-8000-000000000003`, `rp_product_f9000000-0000-4000-8000-000000000004`, `rp_products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F10** (v0.61.0). UI keys on an otherwise empty store. Page loaded at /?invite=synthetic-invite-token-0001; the release's own StorageProvider + useInvitationLanding (useAuth mocked signed out, Firebase mocked available): Effect 1 wrote sessionStorage spert_invite_token, stripped the URL, and, the rp:local index being empty, called switchMode('cloud') (spert-storage-mode = cloud) while signed out; state pre_auth. Still signed out, effective mode local: one product created through the provider's local driver -> rp:local. uuids prefix fa000000.

Keys: `rp:local:product_fa000000-0000-4000-8000-000000000001`, `rp:local:products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`; sessionStorage: `spert_invite_token`

**F11** (v0.61.0). Signed out, one product (as F1, no settings). The release's useSignInWithTosGate: signIn('google') opened the Terms dialog, onTosAccepted cached the acceptance (cacheTosAcceptance runs BEFORE the popup) and the popup rejected with auth/popup-blocked; nothing clears the cached acceptance. No session. spert-storage-mode is ABSENT (effective mode local): the app writes that key only on a mode switch or a sign-out, and this person never did either; add 'local' in the test if the variant with the key is wanted. uuids prefix fb000000.

Keys: `rp:local:product_fb000000-0000-4000-8000-000000000001`, `rp:local:products_index`, `rp_workspace_id`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F11b** (v0.53.13). v0.53.13 is the last release whose TOS_VERSION is '10-05-2026' (introduced v0.53.9 9bb57a1, replaced at v0.53.14 5e613c4 by '10-26-2026'). UI keys; that release's cacheTosAcceptance; StorageProvider mounted with useAuth mocked to uid-U (v0.53.13 binds products, index and settings to the uid); switchMode('local'); one product and whole-object settings (exportName/exportId/projectOrder) via the provider's local driver -> rp:uid-U:*. The "live session" itself is Firebase Auth's own IndexedDB, not in this fixture: the test's fake auth must restore uid-U. Against today's TOS_VERSION '10-26-2026' the cached value is stale. uuids prefix fbb00000; clock 2026-10-20.

Keys: `rp:uid-U:preferences`, `rp:uid-U:product_fbb00000-0000-4000-8000-000000000001`, `rp:uid-U:products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`

**F12** (v0.61.0). Browser product fc000000-0000-4000-8000-000000000001 (rp:local, with a theme, backbone, rib and release added through the release's productTransforms) and account product fc000000-0000-4000-8000-000000000011 (created by the release's createFirestoreDriver('uid-U').createProduct against src/__tests__/fixtures/mergeFieldsFirestore.ts; _originRef is the uid, as cloud mode passes it). Connect AI records spert_ai_session:<id> for both via writeSessionRecord (synthetic session ids; the sessions themselves are landing-page Firestore docs, not modelled). sessionStorage sizing-filter:/legend-open:/collapsed-releases: for both via writeSessionValue (the values useSessionState stores). Signed in Cloud at capture: spert-storage-mode cloud, acceptance cached, users/uid-U in account. Not written: spert_ai_consent and spert_ai_last_seq:<sessionId> (a real pairing writes both; add them if a test needs them). uuids prefix fc000000.

Keys: `rp:local:product_fc000000-0000-4000-8000-000000000001`, `rp:local:products_index`, `rp_workspace_id`, `spert-storage-mode`, `spert-theme`, `spert_ai_session:fc000000-0000-4000-8000-000000000001`, `spert_ai_session:fc000000-0000-4000-8000-000000000011`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`; sessionStorage: `collapsed-releases:fc000000-0000-4000-8000-000000000001`, `collapsed-releases:fc000000-0000-4000-8000-000000000011`, `legend-open:fc000000-0000-4000-8000-000000000001`, `legend-open:fc000000-0000-4000-8000-000000000011`, `sizing-filter:fc000000-0000-4000-8000-000000000001`, `sizing-filter:fc000000-0000-4000-8000-000000000011`; account: `spertstorymap_projects/fc000000-0000-4000-8000-000000000011`, `users/uid-U`

**F13** (v0.61.0). Owner uid-V, members {uid-V: owner, uid-U: editor}. Account side: the product made by the release's createFirestoreDriver(owner).createProduct against src/__tests__/fixtures/mergeFieldsFirestore.ts. U (signed in, Cloud) set export attribution through the cloud driver's writePreferences (spertstorymap_settings/uid-U), loaded the product with the cloud driver (_owner/_members re-attached) and ran the release's exportProduct with storageRef = uid (cloud fingerprinting); the downloaded bytes were taken from the Blob (the stand-in's getDoc was wrapped to add snap.id, which the SDK has and the stand-in lacks). Then StorageProvider mounted for uid-U, switchMode('local'), and the Products-page import path: parseImportFile -> detectConflicts/buildDefaultDecisions (none) -> applyImport(local driver) -> createProduct(throwOnError), which KEEPS the file's id: rp:local:product_<account id>. validateProduct stripped _owner/_members/_storageRef/_exportedBy/_exportedById and the import appended {op:'import', entity:'product', source:'file'}. Signed in as U, Local mode at capture (spert-storage-mode local, acceptance cached). Clock: made 2026-11-18, exported 2026-11-19, imported 2026-11-20T10:00Z. uuids prefix fd000000.

Keys: `rp:local:product_fd000000-0000-4000-8000-000000000001`, `rp:local:products_index`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`; account: `spertstorymap_projects/fd000000-0000-4000-8000-000000000001`, `spertstorymap_settings/uid-U`

**F13b** (v0.61.0). F13's owned twin: owner uid-U, members {uid-U: owner}; account product fdb00000-0000-4000-8000-000000000001. Account side: the product made by the release's createFirestoreDriver(owner).createProduct against src/__tests__/fixtures/mergeFieldsFirestore.ts. U (signed in, Cloud) set export attribution through the cloud driver's writePreferences (spertstorymap_settings/uid-U), loaded the product with the cloud driver (_owner/_members re-attached) and ran the release's exportProduct with storageRef = uid (cloud fingerprinting); the downloaded bytes were taken from the Blob (the stand-in's getDoc was wrapped to add snap.id, which the SDK has and the stand-in lacks). Then StorageProvider mounted for uid-U, switchMode('local'), and the Products-page import path: parseImportFile -> detectConflicts/buildDefaultDecisions (none) -> applyImport(local driver) -> createProduct(throwOnError), which KEEPS the file's id: rp:local:product_<account id>. validateProduct stripped _owner/_members/_storageRef/_exportedBy/_exportedById and the import appended {op:'import', entity:'product', source:'file'}. uuids prefix fdb00000.

Keys: `rp:local:product_fdb00000-0000-4000-8000-000000000001`, `rp:local:products_index`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`; account: `spertstorymap_projects/fdb00000-0000-4000-8000-000000000001`, `spertstorymap_settings/uid-U`

**F13c** (v0.61.0). F13 (shared by V), then at 2026-11-20T11:30Z the description edited through the local driver's saveProduct (debounced, flushed): updatedAt 2026-11-20T11:30:00.000Z is later than the import entry's t 1795168800 (2026-11-20T10:00:00.000Z); a description edit appends no changelog entry. Account side: the product made by the release's createFirestoreDriver(owner).createProduct against src/__tests__/fixtures/mergeFieldsFirestore.ts. U (signed in, Cloud) set export attribution through the cloud driver's writePreferences (spertstorymap_settings/uid-U), loaded the product with the cloud driver (_owner/_members re-attached) and ran the release's exportProduct with storageRef = uid (cloud fingerprinting); the downloaded bytes were taken from the Blob (the stand-in's getDoc was wrapped to add snap.id, which the SDK has and the stand-in lacks). Then StorageProvider mounted for uid-U, switchMode('local'), and the Products-page import path: parseImportFile -> detectConflicts/buildDefaultDecisions (none) -> applyImport(local driver) -> createProduct(throwOnError), which KEEPS the file's id: rp:local:product_<account id>. validateProduct stripped _owner/_members/_storageRef/_exportedBy/_exportedById and the import appended {op:'import', entity:'product', source:'file'}. uuids prefix fdc00000.

Keys: `rp:local:product_fdc00000-0000-4000-8000-000000000001`, `rp:local:products_index`, `spert-storage-mode`, `spert-theme`, `spert_firstRun_seen`, `spert_map_hint_dismissed`, `spert_tos_accepted_version`; account: `spertstorymap_projects/fdc00000-0000-4000-8000-000000000001`, `spertstorymap_settings/uid-U`

**F14** (none (planted)). Both keys PLANTED: no release of Story Map writes either (sm-key-history.md: no key pattern matches). Combine with any other fixture; the test asserts both survive byte-for-byte and are never shown. Run in the v0.61.0 export only for the helper; no release code is involved.

Keys: `rp:zz:foo`, `spert_future`

**F15** (v0.61.0). 7 products, each a theme, a backbone and 200 ribs (900-character descriptions; 2000-character notes, the notes cap NOTES_MAX), built with the release's productTransforms and stored by its saveProductImmediate (which trims each _changeLog to 500 entries at write). Total localStorage use 4509580 characters (keys + values; jsdom's default quota is 5,000,000), so the store is near full: the next product-sized write fails. Text is deterministic synthetic prose. Signed out; no other keys except rp_workspace_id. uuids prefix ff000000.

Keys: `rp:local:product_ff000000-0000-4000-8000-000000000001`, `rp:local:product_ff000000-0000-4000-8000-000000000407`, `rp:local:product_ff000000-0000-4000-8000-000000000812`, `rp:local:product_ff000000-0000-4000-8000-000000001217`, `rp:local:product_ff000000-0000-4000-8000-000000001622`, `rp:local:product_ff000000-0000-4000-8000-000000002027`, `rp:local:product_ff000000-0000-4000-8000-000000002432`, `rp:local:products_index`, `rp_workspace_id`

## Stand-in gaps met while capturing (for whoever builds `rulesFirestore`)

- `fixtures/mergeFieldsFirestore.ts` (v0.61.0)'s `refuseWhen` does not apply to `setDoc(…, { merge: true })` (it returns through `mergeWrite` first), so F4 refuses `users/*` with a wrapper around `setDoc`.
- Its `getDoc` snapshot has no `id`; the SDK's does, and `firestoreDriver.loadProduct` reads `snap.id`. F13 wraps `getDoc` to add it. Without that the export carried no `id` and import refused the file ("Product id must be a non-empty string").
- It has no `serverTimestamp`; the capture mocks return the marker string `<serverTimestamp>` (visible in `users/uid-U.acceptedAt`).

Not modelled anywhere: Firebase Auth's own IndexedDB (`firebaseLocalStorageDb`) — a "live session" (F11b, F2, F3…) must come from the test's fake auth; the `spertstorymap_profiles` / `spertsuite_profiles` docs AuthProvider writes at sign-in; Connect AI consent and cursors (F12 notes).

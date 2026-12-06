// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 C-16 / C2-05 (Orch's decision, GO Step 2): a signed-in import keeps cloud mode's semantics. An `add` whose id
 * is a product the importer cannot access is REFUSED, with no copy fallback: nothing is written at a new id, the other
 * person's product is untouched, and the file's integrity markers are never rewritten by a fallback. The real
 * `applyImport` and the real Firestore driver, over the rules-faithful fake.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import { createFirestoreDriver } from '../../lib/firestoreDriver';
import { applyImport, parseImportFile } from '../../lib/import-utils';
import { resetFirebase } from '../fakes/accountFirebase';
import { productBody } from './harness';

const U = 'uid-U';
const V = 'uid-V';

beforeEach(() => {
  localStorage.clear();
  resetFirebase(h);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe("C-16: a signed-in import of a product the importer cannot access", () => {
  it('is refused: nothing written at any new id, the owner’s product untouched, no copy fallback', async () => {
    const vDoc = { ...productBody("V's product", { _originRef: 'ws-v' }), owner: V, members: { [V]: 'owner' } };
    h.fs.seed('spertstorymap_projects/shared-id', vDoc);
    h.fs.setAuth(U);
    const file = JSON.stringify({ id: 'shared-id', ...productBody("V's product (exported)", { _originRef: 'ws-v' }) });
    const parsed = parseImportFile(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const driver = createFirestoreDriver(U);
    const outcome = await applyImport(driver, parsed as never, []);

    expect(outcome.added).toBe(0);
    expect(outcome.copied).toBe(0);
    expect(outcome.errors.map(e => e.productName)).toEqual(["V's product (exported)"]);
    // One refused write, at the file's own id; nothing at any other id.
    const writes = h.fs.writeLog.filter(w => w.path.startsWith('spertstorymap_projects/'));
    expect(writes.map(w => [w.path, w.outcome])).toEqual([['spertstorymap_projects/shared-id', 'denied']]);
    expect(h.fs.docs.get('spertstorymap_projects/shared-id')).toEqual(vDoc);
  });
});

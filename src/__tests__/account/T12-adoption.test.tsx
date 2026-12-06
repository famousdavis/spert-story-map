// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 T12, I1/I2/I3 and adoption (ACCOUNT-CONTRACT §3.4, §14), BOTH phases on the stored states each release's own
 * code left (`fixtures/acct26`, README there): the boot phase in `main.tsx`'s place before the first render, then the
 * per-account phase at each settle signed in.
 *  - The boot phase runs once; S-a (v0.32.1's un-namespaced store) is migrated first, then booted.
 *  - Nothing unidentified is deleted (F14), and the v0.61.0 mode key is KEPT (R6).
 *  - Signed out shows exactly this browser's `rp:local` products; never a held store, never an unreadable entry.
 *  - Held work reaches only its own account (F5–F8, F11b); another person's held store is never offered (F8).
 *  - Recognised copies get a `kept` record for their own account only (F3 rung (b), F13/F13b rung (a)); an edited
 *    one is "may already" (F13c, R2), timed to the second (L-11).
 *  - The fold never runs; L-05 (a pending record of ANY account hides the item); L-13 (unreadable not counted);
 *    L-06/F11b (an older acceptance still gives the hint and local-signed-in); L-07/L2-03 (a marker write that fails
 *    over two signed-in loads: D10 still opens at most once); C-11 (two interleaved boots) is in `boot.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, within } from '@testing-library/react';
import type { AccountHoisted } from '../fakes/accountFirebase';

const h = vi.hoisted(() => { vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-key'); return {} as AccountHoisted; });
vi.mock('firebase/app', async () => (await import('../fakes/accountFirebase')).appModule);
vi.mock('firebase/auth', async () => (await import('../fakes/accountFirebase')).authModule(h));
vi.mock('firebase/functions', async () => (await import('../fakes/accountFirebase')).functionsModule(h));
vi.mock('firebase/firestore', async () => (await import('../fakes/accountFirebase')).firestoreModule(h));

import {
  BOOT_KEY, HINT_KEY, MODE_KEY, OLD_MODE_KEY, TOS_PENDING_KEY, chipName, freshBrowser, loadPage, makeUser, pressSignOut,
  seedAcceptanceRecord, seedPostV033, sessionHeldBy, signInInteractive, snapshotStorage, tileNames, uploadDialog,
} from './harness';
import { fixture, type FixtureName } from '../fixtures/acct26/load';

const U = makeUser('uid-U');
const V = makeUser('uid-V');
const FIRST_VISIT = "SPERT® Story Map now shows your account's products whenever you're signed in.";

beforeEach(() => freshBrowser(h));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A fixture's browser storage and account documents, plus the legacy marker every v0.33.0+ page load wrote. */
function seedFixture(name: FixtureName): void {
  const f = fixture(name);
  for (const [k, v] of Object.entries(f.localStorage)) {
    // Two fixtures in one browser: their index entries add up.
    const prev = k.endsWith(':products_index') ? localStorage.getItem(k) : null;
    localStorage.setItem(k, prev ? JSON.stringify([...JSON.parse(prev), ...JSON.parse(v)]) : v);
  }
  for (const [k, v] of Object.entries(f.sessionStorage ?? {})) sessionStorage.setItem(k, v);
  for (const [path, data] of Object.entries(f.account ?? {})) h.fs.seed(path, data);
  if (f.release !== 'v0.32.1') seedPostV033();
}

const records = (uid: string) => Object.keys(localStorage).filter(k => k.startsWith(`spert_acct:upload:${uid}:`)).sort();
const recordState = (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}').state as string | undefined;
const keysUnder = (prefix: string) => Object.keys(localStorage).filter(k => k.startsWith(prefix)).sort();
const candidatesLine = () => document.querySelector('[data-account-notice="candidates"]')?.textContent ?? null;

/** Opens the upload dialog from the Account dialog's Review…, and returns its row texts. */
async function reviewRows(): Promise<string[]> {
  if (!uploadDialog()) {
    await act(async () => { fireEvent.click(document.querySelector('[data-sf="chip"]') as HTMLElement); });
    const review = within(document.querySelector('[data-sf="account"]') as HTMLElement).queryByRole('button', { name: 'Review…' });
    if (!review) return [];
    await act(async () => { fireEvent.click(review); });
  }
  return Array.from(uploadDialog()?.querySelectorAll('li') ?? []).map(li => li.textContent ?? '');
}

describe('T12: the boot phase', () => {
  it('F1 (v0.61.0 signed out): runs once, records local, no hint; nothing deleted; signed out shows exactly rp:local', async () => {
    seedFixture('F1');
    seedFixture('F14');
    const before = snapshotStorage();
    await loadPage(h);
    expect(localStorage.getItem(BOOT_KEY)).toBe('1');
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local');
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
    expect(tileNames()).toEqual(['Browser Alpha']); // Browser Beta is archived in F1
    for (const [k, v] of Object.entries(before)) expect([k, snapshotStorage()[k]]).toEqual([k, v]);
    // A second load does not run it again: a consumed record is never written back.
    localStorage.removeItem(OLD_MODE_KEY);
    await loadPage(h);
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull();
  });

  it('F9 (v0.32.1, S-a): the legacy store is migrated first, then booted; unreadable entries are neither shown nor counted (L-13)', async () => {
    seedFixture('F9');
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    expect(localStorage.getItem('rp:local:products_index')).not.toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBe('local-signed-in'); // its stale acceptance '04-05-2026' still counts
    expect(localStorage.getItem(MODE_KEY)).toBe('local');
    expect(tileNames().sort()).toEqual(['Legacy Import Delta', 'Old Alpha', 'Old Beta']);
    await signInInteractive(h, U);
    expect(candidatesLine()).toContain("This browser has 3 products that aren't in your account.");
  });

  it('F11b (v0.53.13, an older acceptance): the hint and local-signed-in (L-06); the held product reaches U by D10', async () => {
    seedFixture('F11b');
    await seedAcceptanceRecord(h, U.uid);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull(); // consumed at this first signed-in settle
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(uploadDialog()?.textContent).toContain(FIRST_VISIT);
    expect(uploadDialog()?.textContent).toContain('U Alpha (v0.53.13)');
  });

  it('F11 (S-i: Terms ticked, popup failed, no session): the hint costs one wait, then §9.3 removes it and the acceptance', async () => {
    seedFixture('F11');
    await loadPage(h);
    expect(chipName()).toBe('Sign in');
    expect(localStorage.getItem(HINT_KEY)).toBeNull();
    expect(localStorage.getItem('spert_tos_accepted_version')).toBeNull();
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
    expect(tileNames()).toEqual(['Browser Alpha']);
  });

  it('F4 (cloud, the acceptance record never written): the first settle verifies once and writes it, unawaited', async () => {
    seedFixture('F4');
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(h.fs.docs.get(`users/${U.uid}`)?.tosVersion).toBe('10-26-2026');
    expect(localStorage.getItem(TOS_PENDING_KEY)).toBeNull();
    expect(localStorage.getItem(MODE_KEY)).toBe('cloud'); // R6
  });

  it('L-07 / L2-03: the marker write fails at the first load; over two signed-in loads D10 still opens at most once', async () => {
    seedFixture('F2');
    await seedAcceptanceRecord(h, U.uid);
    sessionHeldBy(h, U);
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === BOOT_KEY) throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, k, v);
    });
    await loadPage(h);
    spy.mockRestore();
    expect(localStorage.getItem(BOOT_KEY)).toBeNull();
    expect(localStorage.getItem(OLD_MODE_KEY)).toBeNull(); // nothing recorded when the marker could not be written
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    let opened = uploadDialog()?.textContent?.includes(FIRST_VISIT) ? 1 : 0;
    await loadPage(h);
    opened += uploadDialog()?.textContent?.includes(FIRST_VISIT) ? 1 : 0;
    await loadPage(h);
    opened += uploadDialog()?.textContent?.includes(FIRST_VISIT) ? 1 : 0;
    expect(opened).toBe(1);
    expect(localStorage.getItem(MODE_KEY)).toBe('local'); // R6
  });
});

describe('T12: held work reaches only its own account (I3)', () => {
  it('F7 (a stopped fold): signed out shows only rp:local; U is offered rp:local and the held one; the fold never runs', async () => {
    seedFixture('F7');
    await seedAcceptanceRecord(h, U.uid);
    localStorage.removeItem('spert_tos_accepted_version'); // signed out at this load
    await loadPage(h);
    expect(tileNames()).toEqual(['U Alpha']);
    await signInInteractive(h, U);
    const rows = await reviewRows();
    expect(rows.some(r => r.includes('U Alpha'))).toBe(true);
    expect(rows.some(r => r.includes('U Beta') && r.includes('Saved here while you were signed in'))).toBe(true);
    await pressSignOut(h);
    expect(keysUnder('rp:uid-U:product_')).toEqual(['rp:uid-U:product_f5000000-0000-4000-8000-000000000003']);
    expect(localStorage.getItem('rp:uid-U:unreadable_product_x')).not.toBeNull();
    expect(localStorage.getItem('_rp:local-fold-in-progress')).toBeNull();
    expect(tileNames()).toEqual(['U Alpha']);
  });

  it("F8 (two people, one browser): U is offered U's held products only; V's are never offered to U, and stay", async () => {
    seedFixture('F8');
    await seedAcceptanceRecord(h, U.uid);
    localStorage.removeItem('spert_tos_accepted_version');
    const vKeys = Object.fromEntries(keysUnder('rp:uid-V:').map(k => [k, localStorage.getItem(k)]));
    await loadPage(h);
    expect(tileNames()).toEqual([]);
    await signInInteractive(h, U);
    const rows = (await reviewRows()).join(' | ');
    expect(rows).toContain('U Alpha');
    expect(rows).toContain('U Beta');
    expect(rows).not.toContain('V Alpha');
    expect(rows).not.toContain('V Beta');
    expect(records(V.uid)).toEqual([]);
    expect(Object.fromEntries(keysUnder('rp:uid-V:').map(k => [k, localStorage.getItem(k)]))).toEqual(vKeys);
  });

  it("L-05: an item with V's pending upload record is not offered to U", async () => {
    seedFixture('F1');
    await seedAcceptanceRecord(h, U.uid);
    localStorage.setItem('spert_acct:upload:uid-V:local:f1000000-0000-4000-8000-000000000001',
      JSON.stringify({ accountId: 'acct-v-1', at: 1, fp: 'x', state: 'pending', name: 'Browser Alpha' }));
    await loadPage(h);
    await signInInteractive(h, U);
    const rows = (await reviewRows()).join(' | ');
    expect(rows).not.toContain('Browser Alpha');
    expect(rows).toContain('Browser Beta');
  });
});

describe('T12: recognising what is already in the account (rungs (a)–(c), R2, L-11)', () => {
  it('F3 (cloud, copies kept after the v0.61.0 upload): kept records for U only, not offered; V gets neither record nor match', async () => {
    seedFixture('F3');
    await seedAcceptanceRecord(h, V.uid);
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    expect(records(U.uid).map(recordState)).toEqual(['kept', 'kept']);
    expect(candidatesLine()).toBeNull();
    expect(localStorage.getItem(MODE_KEY)).toBe('cloud'); // R6
    await pressSignOut(h);
    // V is an editor of both rows U's upload made, so V's list holds them: they are still U's uploads, not V's.
    for (const path of Object.keys(fixture('F3').account ?? {}).filter(p => p.startsWith('spertstorymap_projects/'))) {
      const d = h.fs.docs.get(path) as Record<string, unknown>;
      h.fs.seed(path, { ...d, members: { ...(d.members as object), [V.uid]: 'editor' } });
    }
    // One copy only, so its origin pair is not shared by another browser item and the origin rung (c) could decide:
    // it must not, for rows V does not own.
    localStorage.removeItem('rp:local:product_f3000000-0000-4000-8000-000000000003');
    localStorage.setItem('rp:local:products_index', JSON.stringify(
      JSON.parse(localStorage.getItem('rp:local:products_index') ?? '[]').filter((e: { id: string }) => e.id.endsWith('01'))));
    await signInInteractive(h, V);
    expect(records(V.uid)).toEqual([]);
    expect(candidatesLine()).toContain("This browser has 1 product that isn't in your account.");
  });

  it("a row V owns that carries U's upload entry (planted) is not V's upload: nothing recognised for V", async () => {
    seedFixture('F3');
    const [path, data] = Object.entries(fixture('F3').account ?? {}).find(([p]) => p.startsWith('spertstorymap_projects/')) ?? ['', {}];
    h.fs.docs.delete(path);
    h.fs.seed('spertstorymap_projects/v-owned', { ...data, owner: V.uid, members: { [V.uid]: 'owner' } });
    await seedAcceptanceRecord(h, V.uid);
    localStorage.removeItem('spert_tos_accepted_version');
    await loadPage(h);
    await signInInteractive(h, V);
    expect(records(V.uid)).toEqual([]);
  });

  it('F13 (shared with U, imported back, same id) and F13b (owned twin): recognised by rung (a), kept for U', async () => {
    seedFixture('F13');
    seedFixture('F13b');
    sessionHeldBy(h, U);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    expect(records(U.uid).map(recordState)).toEqual(['kept', 'kept']);
    expect(candidatesLine()).toBeNull();
  });

  it('F13c (edited after the import): "May already be in your account", listed, uncounted, no record (R2)', async () => {
    seedFixture('F13c');
    sessionHeldBy(h, U);
    await seedAcceptanceRecord(h, U.uid);
    await loadPage(h);
    expect(records(U.uid)).toEqual([]);
    expect(candidatesLine()).toBeNull(); // nothing counted
    const rows = await reviewRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('May already be in your account');
  });

  it('L-11: a save in the same second as the upload entry is still unchanged; one second later is "may"', async () => {
    const t = 1795251900; // F3's cloud-migration entries' t
    for (const [ms, expected] of [[t * 1000 + 999, 'kept'], [t * 1000 + 1000, undefined]] as const) {
      freshBrowser(h);
      seedFixture('F3');
      const key = 'rp:local:product_f3000000-0000-4000-8000-000000000001';
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), updatedAt: new Date(ms).toISOString() }));
      sessionHeldBy(h, U);
      await loadPage(h);
      expect(recordState('spert_acct:upload:uid-U:local:f3000000-0000-4000-8000-000000000001')).toBe(expected);
    }
  });
});

describe('T12: Connect AI and session state (F12)', () => {
  it("a sign-out by choice removes the account product's session state; the browser product's stays", async () => {
    seedFixture('F12');
    sessionHeldBy(h, U);
    await loadPage(h);
    expect(chipName()).toBe('Signed in as Rem. Open account.');
    await pressSignOut(h);
    const acct = 'fc000000-0000-4000-8000-000000000011';
    const browser = 'fc000000-0000-4000-8000-000000000001';
    for (const p of ['sizing-filter:', 'legend-open:', 'collapsed-releases:']) {
      expect(sessionStorage.getItem(p + acct)).toBeNull();
      expect(sessionStorage.getItem(p + browser)).not.toBeNull();
    }
    expect(localStorage.getItem(`spert_ai_session:${acct}`)).toBeNull();
  });
});

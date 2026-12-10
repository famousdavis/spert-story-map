// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The control for `accountFirebase.ts`'s `terminate` (v0.62.1): a read still in flight when the instance ends rejects
 * with 'aborted' `abortAfterMs` later, as the SDK does (Rev-ACCT-AHP2-C -07/-12, measured on Node's transport;
 * contract §8 step 2). The T6 and T8 cases built on it can fail the way production would only while this holds: a fake
 * that held the read for ever would let a late result never arrive, and those cases pass for the wrong reason.
 */
import { describe, it, expect } from 'vitest';
import { firestoreModule, holdReads, resetFirebase, type AccountHoisted } from './accountFirebase';

function fresh(): { h: AccountHoisted; fs: ReturnType<typeof firestoreModule> } {
  const h = {} as AccountHoisted;
  const fs = firestoreModule(h);
  resetFirebase(h);
  h.fs.setAuth('u1'); // the rules let u1 read users/u1: a read that answers resolves
  return { h, fs };
}

describe('accountFirebase: a read in flight at terminate()', () => {
  it("rejects 'aborted', a few ms after terminate()", async () => {
    const { h, fs } = fresh();
    const db = fs.initializeFirestore() as never;
    holdReads(h, p => p === 'users/u1');
    const read = (fs.getDoc as (r: unknown) => Promise<unknown>)(fs.doc(db, 'users', 'u1'));
    const t0 = Date.now();
    await fs.terminate(db);
    const err = await read.then(() => null, (e: unknown) => e);
    expect((err as { code?: string } | null)?.code).toBe('aborted');
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('control: released before terminate(), the read resolves', async () => {
    const { h, fs } = fresh();
    const db = fs.initializeFirestore() as never;
    const release = holdReads(h, p => p === 'users/u1');
    const read = (fs.getDoc as (r: unknown) => Promise<unknown>)(fs.doc(db, 'users', 'u1'));
    release();
    await expect(read).resolves.toBeDefined();
    await fs.terminate(db);
  });

  it('a read not held by a gate is unaffected (it has already answered)', async () => {
    const { fs } = fresh();
    const db = fs.initializeFirestore() as never;
    const read = (fs.getDoc as (r: unknown) => Promise<unknown>)(fs.doc(db, 'users', 'u1'));
    await fs.terminate(db);
    await expect(read).resolves.toBeDefined();
  });
});

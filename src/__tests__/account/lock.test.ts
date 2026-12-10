// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/** ACCT26 (v0.62.0, K3): the per-account lock, on Web Locks and on the timestamp-key fallback. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withAccountLock, accountLockName, FALLBACK_LOCK_TIMEOUT_MS } from '../../account/lock';
import { lockFallbackKey } from '../../account/keys';

const U = 'uA';
const KEY = lockFallbackKey(U);

/** Two calls, the second started while the first runs; returns the order the bodies started and ended. */
async function overlapping(): Promise<string[]> {
  const log: string[] = [];
  let release = () => {};
  const gate = new Promise<void>(r => { release = r; });
  const first = withAccountLock(U, async () => {
    log.push('start 1');
    await gate;
    log.push('end 1');
    return 1;
  });
  const second = withAccountLock(U, () => {
    log.push('start 2');
    return 2;
  });
  await new Promise(r => setTimeout(r, 0));
  log.push('released');
  release();
  expect(await Promise.all([first, second])).toEqual([1, 2]);
  return log;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('withAccountLock on Web Locks', () => {
  const names: string[] = [];
  beforeEach(() => {
    names.length = 0;
    const chains = new Map<string, Promise<unknown>>();
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        // Exclusive per name: each callback starts only after the one before it has settled.
        request: (name: string, cb: () => unknown) => {
          names.push(name);
          const run = (chains.get(name) ?? Promise.resolve()).then(() => cb());
          chains.set(name, run.catch(() => {}));
          return run;
        },
      },
    });
  });

  it("requests 'spert-storymap:account:{uid}'", async () => {
    expect(await withAccountLock(U, () => 'x')).toBe('x');
    expect(names).toEqual(['spert-storymap:account:uA']);
    expect(accountLockName('u2')).toBe('spert-storymap:account:u2');
  });

  it('serialises: a second call waits for the first to finish', async () => {
    expect(await overlapping()).toEqual(['start 1', 'released', 'end 1', 'start 2']);
  });

  it('a rejection reaches the caller, and the lock is free afterwards', async () => {
    await expect(withAccountLock(U, () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await withAccountLock(U, () => 'next')).toBe('next');
  });

  it('never touches the fallback key', async () => {
    await withAccountLock(U, () => {
      expect(localStorage.getItem(KEY)).toBeNull();
    });
  });
});

describe('withAccountLock without Web Locks (the 30 s fallback key)', () => {
  it('jsdom has no Web Locks, so the fallback runs (control)', () => {
    expect((navigator as Navigator & { locks?: unknown }).locks).toBeUndefined();
  });

  it('holds the key while running and removes it after', async () => {
    let during: string | null = null;
    await withAccountLock(U, () => { during = localStorage.getItem(KEY); });
    expect(JSON.parse(during ?? 'null')).toEqual({ ts: expect.any(Number) });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('serialises two calls in one tab', async () => {
    vi.useFakeTimers();
    const run = overlapping();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await run).toEqual(['start 1', 'released', 'end 1', 'start 2']);
  });

  it("waits for another holder's unexpired key, then runs when it is released", async () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, JSON.stringify({ ts: Date.now() }));
    let ran = false;
    const p = withAccountLock(U, () => { ran = true; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ran).toBe(false);
    localStorage.removeItem(KEY); // the other tab finishes
    await vi.advanceTimersByTimeAsync(500);
    await p;
    expect(ran).toBe(true);
  });

  it('takes a key left by a holder that never released it once it is 30 s old', async () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, JSON.stringify({ ts: Date.now() }));
    let ran = false;
    const p = withAccountLock(U, () => { ran = true; });
    await vi.advanceTimersByTimeAsync(FALLBACK_LOCK_TIMEOUT_MS - 1_000);
    expect(ran).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    await p;
    expect(ran).toBe(true);
  });

  it('takes an already expired key at once', async () => {
    localStorage.setItem(KEY, JSON.stringify({ ts: Date.now() - FALLBACK_LOCK_TIMEOUT_MS - 1 }));
    expect(await withAccountLock(U, () => 'now')).toBe('now');
  });

  it("another account's key does not block", async () => {
    localStorage.setItem(lockFallbackKey('uB'), JSON.stringify({ ts: Date.now() }));
    expect(await withAccountLock(U, () => 'free')).toBe('free');
  });

  it('does not remove a key another holder took meanwhile', async () => {
    const theirs = JSON.stringify({ ts: 1 });
    await withAccountLock(U, () => { localStorage.setItem(KEY, theirs); });
    expect(localStorage.getItem(KEY)).toBe(theirs);
  });

  it('a rejection reaches the caller and releases the key', async () => {
    await expect(withAccountLock(U, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

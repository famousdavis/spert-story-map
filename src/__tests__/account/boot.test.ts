// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * ACCT26 (v0.62.0, BUILD-SPEC §2): the boot phase. Once per browser, marker first, each record only if absent,
 * nothing deleted but an expired fold lock, and never a throw.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runBootPhase } from '../../account/boot';
import {
  BOOT_KEY, HINT_KEY, LEGACY_FOLD_LOCK_KEY, LEGACY_MODE_KEY, OLD_MODE_KEY, TOS_PENDING_KEY, ACCEPTANCE_KEY,
} from '../../account/keys';
import { TOS_VERSION } from '../../lib/tosConstants';

const get = (k: string) => localStorage.getItem(k);
const set = (k: string, v: string) => localStorage.setItem(k, v);

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** The four records the boot phase writes, as they stand. */
const records = () => ({ boot: get(BOOT_KEY), oldMode: get(OLD_MODE_KEY), hint: get(HINT_KEY), tosPending: get(TOS_PENDING_KEY) });

describe('runBootPhase: what it records', () => {
  it('a fresh browser with nothing stored: local, no hint, no Terms check', () => {
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'local', hint: null, tosPending: null });
  });

  it('mode local + any non-empty acceptance (an old version): local-signed-in with the hint, no Terms check', () => {
    set(LEGACY_MODE_KEY, 'local');
    set(ACCEPTANCE_KEY, '10-05-2026');
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'local-signed-in', hint: '1', tosPending: null });
  });

  it('no mode key + an acceptance: local-signed-in with the hint', () => {
    set(ACCEPTANCE_KEY, 'anything');
    runBootPhase();
    expect(records()).toMatchObject({ oldMode: 'local-signed-in', hint: '1' });
  });

  it('an empty acceptance counts as none', () => {
    set(ACCEPTANCE_KEY, '');
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'local', hint: null, tosPending: null });
  });

  it('mode cloud with no acceptance: cloud, no hint', () => {
    set(LEGACY_MODE_KEY, 'cloud');
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'cloud', hint: null, tosPending: null });
  });

  it('mode cloud with an acceptance: cloud, with the hint', () => {
    set(LEGACY_MODE_KEY, 'cloud');
    set(ACCEPTANCE_KEY, '10-05-2026');
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'cloud', hint: '1', tosPending: null });
  });

  it("tosPending '*' only when the stored acceptance equals TOS_VERSION", () => {
    set(LEGACY_MODE_KEY, 'cloud');
    set(ACCEPTANCE_KEY, TOS_VERSION);
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'cloud', hint: '1', tosPending: '*' });
  });

  it('never deletes spert-storage-mode, nor the acceptance', () => {
    set(LEGACY_MODE_KEY, 'cloud');
    set(ACCEPTANCE_KEY, TOS_VERSION);
    runBootPhase();
    runBootPhase();
    expect(get(LEGACY_MODE_KEY)).toBe('cloud');
    expect(get(ACCEPTANCE_KEY)).toBe(TOS_VERSION);
  });
});

describe('runBootPhase: once, marker first', () => {
  it('runs once: a later run changes nothing, whatever the inputs say now', () => {
    runBootPhase();
    set(LEGACY_MODE_KEY, 'cloud');
    set(ACCEPTANCE_KEY, TOS_VERSION);
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'local', hint: null, tosPending: null });
  });

  it('writes the marker before any record', () => {
    set(ACCEPTANCE_KEY, TOS_VERSION);
    const order: string[] = [];
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      order.push(k);
      real.call(this, k, v);
    });
    runBootPhase();
    expect(order[0]).toBe(BOOT_KEY);
    expect(order).toEqual([BOOT_KEY, OLD_MODE_KEY, HINT_KEY, TOS_PENDING_KEY]);
  });

  it('a refused marker write: no throw, nothing recorded, logged; the next run retries', () => {
    set(ACCEPTANCE_KEY, '10-05-2026');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === BOOT_KEY) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    });
    expect(() => runBootPhase()).not.toThrow();
    expect(err).toHaveBeenCalledTimes(1);
    expect(records()).toEqual({ boot: null, oldMode: null, hint: null, tosPending: null });
    spy.mockRestore();
    runBootPhase();
    expect(records()).toEqual({ boot: '1', oldMode: 'local-signed-in', hint: '1', tosPending: null });
  });

  it('a retried run does not change an oldMode an earlier run wrote', () => {
    // An earlier run wrote its records and the marker was lost (or another tab got there first).
    set(OLD_MODE_KEY, 'local-signed-in');
    set(HINT_KEY, '1');
    set(LEGACY_MODE_KEY, 'cloud'); // inputs that would now compute 'cloud'
    runBootPhase();
    expect(get(OLD_MODE_KEY)).toBe('local-signed-in');
    expect(get(BOOT_KEY)).toBe('1');
  });

  it('a throw while reading: no throw out of the phase, logged', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage disabled'); });
    expect(() => runBootPhase()).not.toThrow();
    expect(err).toHaveBeenCalledTimes(1);
  });

  it('two interleaved runs (both read before either wrote the marker) give the same oldMode', () => {
    set(LEGACY_MODE_KEY, 'local');
    set(ACCEPTANCE_KEY, TOS_VERSION);
    // Tab B's reads of the marker come back absent, as they would had it read before tab A wrote it.
    runBootPhase(); // tab A
    const afterA = records();
    const real = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) {
      return k === BOOT_KEY ? null : real.call(this, k);
    });
    runBootPhase(); // tab B
    vi.restoreAllMocks();
    expect(records()).toEqual(afterA);
    expect(afterA).toEqual({ boot: '1', oldMode: 'local-signed-in', hint: '1', tosPending: '*' });
  });
});

describe('runBootPhase: the fold lock', () => {
  const NOW = 1_800_000_000_000;

  it('on a later run, removes a fold lock older than 30 s', () => {
    runBootPhase(NOW);
    set(LEGACY_FOLD_LOCK_KEY, JSON.stringify({ ts: NOW - 30_001 }));
    runBootPhase(NOW);
    expect(get(LEGACY_FOLD_LOCK_KEY)).toBeNull();
  });

  it('keeps a fresh fold lock, and one it cannot read', () => {
    runBootPhase(NOW);
    set(LEGACY_FOLD_LOCK_KEY, JSON.stringify({ ts: NOW - 5_000 }));
    runBootPhase(NOW);
    expect(get(LEGACY_FOLD_LOCK_KEY)).not.toBeNull();
    set(LEGACY_FOLD_LOCK_KEY, 'not json');
    runBootPhase(NOW);
    expect(get(LEGACY_FOLD_LOCK_KEY)).toBe('not json');
  });

  it('the first run deletes nothing, an expired fold lock included (BUILD-SPEC §2.4)', () => {
    set(LEGACY_FOLD_LOCK_KEY, JSON.stringify({ ts: NOW - 60_000 }));
    set(LEGACY_MODE_KEY, 'local');
    runBootPhase(NOW);
    expect(get(LEGACY_FOLD_LOCK_KEY)).not.toBeNull();
    expect(get(LEGACY_MODE_KEY)).toBe('local');
  });
});

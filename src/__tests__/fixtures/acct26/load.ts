// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The T12 fixtures (ACCT26): browser storage captured from each release's own code (see README.md here). `seed`
 * writes a fixture's localStorage and sessionStorage over what is there; `accountDocs` returns its stand-in Firestore
 * documents by path, for `rulesFirestore`'s `seed`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type FixtureName =
  | 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'F9' | 'F10' | 'F11' | 'F11b' | 'F12' | 'F13' | 'F13b'
  | 'F13c' | 'F14';

export interface Fixture {
  fixture: string;
  release: string;
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
  account?: Record<string, Record<string, unknown>>;
}

export function fixture(name: FixtureName): Fixture {
  return JSON.parse(readFileSync(resolve(__dirname, `${name}.json`), 'utf8')) as Fixture;
}

/** Writes the fixture's browser storage (adds to what is there; call `localStorage.clear()` first for a clean store). */
export function seed(name: FixtureName): Fixture {
  const f = fixture(name);
  for (const [k, v] of Object.entries(f.localStorage)) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(f.sessionStorage ?? {})) sessionStorage.setItem(k, v);
  return f;
}

/** The fixture's account documents (path → data), or none. */
export function accountDocs(name: FixtureName): [string, Record<string, unknown>][] {
  return Object.entries(fixture(name).account ?? {});
}

/** A snapshot of localStorage, for "nothing changed" assertions. */
export function snapshotLocalStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k !== null) out[k] = localStorage.getItem(k) ?? '';
  }
  return out;
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The ACCT26 contract tests' harness (T1–T15, v0.62.0): the REAL app, as `main.tsx` starts it (the legacy-key
 * migration, the boot phase, then `AuthProvider` > `StorageProvider` > `AccountProvider` > `App`), in a fresh module
 * graph per page load, so a reload is a second `loadPage` over the same storage. Only the Firebase SDK is replaced
 * (`fakes/accountFirebase.ts`: a scriptable auth, the rules-faithful Firestore, recorded callables). Nothing signs in
 * anywhere real; every value is synthetic.
 */
import { createElement as el, useLayoutEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import type { StorageDriver } from '../../types';
import { emitAuth, makeUser, resetFirebase, type AccountHoisted, type FakeUser } from '../fakes/accountFirebase';

export { emitAuth, makeUser, resetFirebase, type AccountHoisted, type FakeUser };

export const TOS_KEY = 'spert_tos_accepted_version';
export const HINT_KEY = 'spert_acct:hint';
export const BOOT_KEY = 'spert_acct:boot';
export const OLD_MODE_KEY = 'spert_acct:oldMode';
export const TOS_PENDING_KEY = 'spert_acct:tosPending';
export const MODE_KEY = 'spert-storage-mode';
export const INVITE_KEY = 'spert_invite_token';
export const PROJECTS = 'spertstorymap_projects';
export const SETTINGS = 'spertstorymap_settings';

/** The current Terms version, read from the app (each load is a fresh graph, the constant is the same). */
export async function tosVersion(): Promise<string> {
  return (await import('../../lib/tosConstants')).TOS_VERSION;
}

export interface Page {
  /** The router path as the frame last committed it (a layout effect, so it is current before passive cleanups). */
  path: () => string;
  /** The driver the page holds now. */
  driver: () => StorageDriver | null;
  /** Every driver the page was given, in order. */
  drivers: StorageDriver[];
}

/** A fresh browser: empty storage on both sides, Firebase reset, console quietened. Call in `beforeEach`. */
export function freshBrowser(h: AccountHoisted): void {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetFirebase(h);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

/**
 * Loads the app at `at` over whatever the browser holds, as a page load: a fresh module graph, `main.tsx`'s two steps
 * before the first render, then the providers and the app. Firebase reports `h.auth.current` on subscribe unless
 * `h.auth.deliverOnSubscribe` is false.
 */
export async function loadPage(h: AccountHoisted, at = '/'): Promise<Page> {
  cleanup();
  h.auth.listeners.clear();
  h.auth.runs = [];
  vi.resetModules();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }));
  const { runLegacyMigration } = await import('../../lib/migrateLegacyKeys');
  await runLegacyMigration();
  (await import('../../account/boot')).runBootPhase();
  const { AuthProvider } = await import('../../lib/AuthProvider');
  const { StorageProvider, useStorage } = await import('../../lib/StorageProvider');
  const { AccountProvider } = await import('../../contexts/AccountProvider');
  const App = (await import('../../App')).default;
  const { MemoryRouter, useLocation } = await import('react-router-dom');
  const page: Page & { _path: string; _driver: StorageDriver | null } = {
    _path: at, _driver: null, drivers: [],
    path: () => page._path,
    driver: () => page._driver,
  };
  function Probe(): ReactNode {
    const { pathname } = useLocation();
    const { driver } = useStorage();
    useLayoutEffect(() => {
      page._path = pathname;
    }, [pathname]);
    useLayoutEffect(() => {
      page._driver = driver;
      if (driver) page.drivers.push(driver);
    }, [driver]);
    return null;
  }
  render(
    el(MemoryRouter, { initialEntries: [at] },
      el(AuthProvider, null, el(StorageProvider, null, el(AccountProvider, null, el(Probe), el(App))))),
  );
  await settle(h);
  return page;
}

/** One macrotask, inside act. */
export const tick = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

function signature(h: AccountHoisted): string {
  let ls = '';
  for (let i = 0; i < localStorage.length; i++) ls += `${localStorage.key(i)}=${localStorage.getItem(localStorage.key(i) ?? '')?.length};`;
  return `${document.body.innerHTML}|${ls}|${h.auth.runs.length}|${h.fs.writeLog.length}`;
}

/**
 * Wait until every auth observer call, and what it started, has finished, and the page and the stores have stopped
 * changing for three turns in a row (at least `rounds` turns, at most 300).
 */
export async function settle(h: AccountHoisted, rounds = 4): Promise<void> {
  let last = '';
  let stable = 0;
  for (let i = 0; i < 300; i++) {
    await act(async () => {
      await new Promise(r => setTimeout(r, 0));
      // A run held on purpose (a gated read) must not hold the test: wait a little for it, then look again.
      await Promise.race([Promise.allSettled(h.auth.runs), new Promise(r => setTimeout(r, 2))]);
    });
    const now = signature(h);
    stable = now === last ? stable + 1 : 0;
    last = now;
    if (i >= rounds && stable >= 3) return;
  }
}

/** Poll (real timers) until `ready()` holds. */
export async function until(ready: () => boolean, what: string, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await act(async () => { await new Promise(r => setTimeout(r, 10)); });
  }
}

// ── Seeding ─────────────────────────────────────────────────────────────────────────────────────────────────────

const T0 = '2026-11-20T10:00:00.000Z';

/** A product as v0.62.0 stores it in this browser (schema 2), without its id. */
export function productBody(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name, description: '', createdAt: T0, updatedAt: T0, schemaVersion: 2, sizeMapping: [], releases: [], sprints: [],
    sprintCadenceWeeks: 2, themes: [], _originRef: 'ws-browser', _changeLog: [{ t: 1763632800, op: 'create', entity: 'product' }],
    ...extra,
  };
}

/** A product in this browser's store (`rp:local`) and its index entry. */
export function seedBrowserProduct(id: string, name: string, extra: Record<string, unknown> = {}, ns = 'local'): void {
  const p = { id, ...productBody(name, extra) } as { id: string; updatedAt?: unknown };
  localStorage.setItem(`rp:${ns}:product_${id}`, JSON.stringify(p));
  const key = `rp:${ns}:products_index`;
  const idx = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[];
  localStorage.setItem(key, JSON.stringify([...idx, { id, name, updatedAt: p.updatedAt }]));
}

/** A product in the fake account: `owner` owns it, `members` adds others. Bypasses the rules (the server holds it). */
export function seedAccountProduct(
  h: AccountHoisted, id: string, name: string, owner: string, members: Record<string, 'editor' | 'viewer'> = {},
  extra: Record<string, unknown> = {},
): void {
  h.fs.seed(`${PROJECTS}/${id}`, {
    ...productBody(name, { _originRef: 'ws-account', _changeLog: [] }),
    owner, members: { [owner]: 'owner', ...members }, ...extra,
  });
}

/** `users/{uid}` holding the current Terms version, as an earlier session left it. */
export async function seedAcceptanceRecord(h: AccountHoisted, uid: string, version?: string): Promise<void> {
  const v = version ?? (await tosVersion());
  h.fs.seed(`users/${uid}`, { tosVersion: v, privacyPolicyVersion: v, appId: 'spert-story-map', authProvider: 'google.com' });
}

/**
 * The legacy-key migration's done marker, which every page load of v0.33.0 and later writes before anything else
 * (`main.tsx`). Without it `runLegacyMigration` treats the store as pre-v0.33.0 and rewrites `rp:local:products_index`
 * from the (absent) legacy index. The T12 captures did not run `main.tsx`, so their stores lack it.
 */
export function seedPostV033(): void {
  localStorage.setItem('_rp:migration-v1-done', '1');
}

/** A browser that has already run v0.62.0's boot phase (the post-adoption state). */
export function seedAdopted(): void {
  seedPostV033();
  localStorage.setItem(BOOT_KEY, '1');
  localStorage.setItem('spert_firstRun_seen', '1');
}

/** A session that lives here: the hint and the stored acceptance (as a v0.62.0 sign-in leaves them). */
export async function seedSession(): Promise<void> {
  localStorage.setItem(HINT_KEY, '1');
  localStorage.setItem(TOS_KEY, await tosVersion());
}

// ── Reading the page ─────────────────────────────────────────────────────────────────────────────────────────────

export const chip = () => document.querySelector('[data-sf="chip"]') as HTMLButtonElement;
export const accountDialog = () => document.querySelector('[data-sf="account"]') as HTMLElement | null;
export const uploadDialog = () => document.querySelector('[data-sf="upload"]') as HTMLElement | null;
export const unreachableBody = () => document.querySelector('[data-account-body="unreachable"]') as HTMLElement | null;
export const h1 = () => screen.queryAllByRole('heading', { level: 1 })[0]?.textContent ?? '';

/** The tiles' product names, in order. */
export function tileNames(): string[] {
  return Array.from(document.querySelectorAll('[data-sf="tiles"] [aria-label^="Open Structure for "]'))
    .map(e => (e.getAttribute('aria-label') ?? '').replace(/^Open Structure for /, '').replace(/ \(Shared\)$/, ''));
}

/** Every key and value in both stores, prefixed `local:` / `session:`, sorted. */
export function snapshotStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [tag, store] of [['local', localStorage], ['session', sessionStorage]] as const) {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k !== null) out[`${tag}:${k}`] = store.getItem(k) ?? '';
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

// ── Acting ──────────────────────────────────────────────────────────────────────────────────────────────────────

export async function openAccountDialog(h: AccountHoisted): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(chip()); });
  await settle(h, 2);
  const d = accountDialog();
  expect(d).not.toBeNull();
  return d as HTMLElement;
}

/**
 * An interactive sign-in through the Account dialog: the chip, "Sign in with Google", the Terms dialog when no current
 * acceptance is stored, then the popup (which signs `user` in). Returns once the page has settled.
 */
export async function signInInteractive(h: AccountHoisted, user: FakeUser, provider: 'google' | 'microsoft' = 'google'): Promise<void> {
  h.auth.nextPopup = { user };
  const d = await openAccountDialog(h);
  const name = provider === 'google' ? 'Sign in with Google' : 'Sign in with Microsoft';
  await act(async () => { fireEvent.click(within(d).getByRole('button', { name })); });
  await acceptTermsIfAsked(h);
  await settle(h);
}

/** Ticks and accepts the Terms dialog if it is showing. */
export async function acceptTermsIfAsked(h: AccountHoisted): Promise<void> {
  await settle(h, 2);
  const terms = screen.queryByRole('dialog', { name: 'Enable Cloud Storage' });
  if (!terms) return;
  await act(async () => { fireEvent.click(within(terms).getByRole('checkbox')); });
  await act(async () => { fireEvent.click(within(terms).getByRole('button', { name: 'Enable Cloud Storage' })); });
}

/** A restore, a sign-in elsewhere or a change of person: Firebase reports `user`. */
export async function report(h: AccountHoisted, user: FakeUser | null): Promise<void> {
  await act(async () => { emitAuth(h, user); });
  await settle(h);
}

/** The Account dialog's Sign out; returns the I9 question if one opened. */
export async function pressSignOut(h: AccountHoisted): Promise<HTMLElement | null> {
  const d = accountDialog() ?? (await openAccountDialog(h));
  await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Sign out' })); });
  await settle(h);
  return screen.queryByRole('alertdialog');
}

/** Answers I9's question. */
export async function answerUnsent(h: AccountHoisted, answer: 'Stay signed in' | 'Keep them in this browser and sign out' | 'Sign out anyway'): Promise<void> {
  const q = screen.getByRole('alertdialog');
  await act(async () => { fireEvent.click(within(q).getByRole('button', { name: answer })); });
  await settle(h);
}

/** On a product's Settings tab: renames the product through its Name field (focus, type, blur: the field commits). */
export async function renameOpenProduct(h: AccountHoisted, name: string, wait = true): Promise<void> {
  const input = document.querySelector('input[name="projectName"]') as HTMLInputElement | null;
  expect(input).not.toBeNull();
  await act(async () => {
    fireEvent.focus(input as HTMLInputElement);
    fireEvent.change(input as HTMLInputElement, { target: { value: name } });
    fireEvent.blur(input as HTMLInputElement);
  });
  if (wait) await settle(h);
}

/** Firebase holds `user` when the next page loads (a live session restored), and the rules see them. */
export function sessionHeldBy(h: AccountHoisted, user: FakeUser | null): void {
  h.auth.current = user;
  h.fs.setAuth(user ? user.uid : null);
}

/** The accessible name of the chip. */
export const chipName = () => chip()?.getAttribute('aria-label') ?? '';

export { makeUser as user };

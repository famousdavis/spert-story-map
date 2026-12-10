// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * How the account (outside the router's components) goes to the collection screen (ACCT26 §6.2 step 3, §8 step 6).
 * The frame (`AppShell`, inside the router) registers the navigator; until it does, nothing moves. One slot.
 */
export interface AccountNavigator {
  /** The current path. */
  path: () => string;
  /** Go to `/`, replacing the current entry. */
  home: () => void;
}

let navigator: AccountNavigator | null = null;
let homeWaiters: (() => void)[] = [];

export function setAccountNavigator(n: AccountNavigator | null): void {
  navigator = n;
}

/** Go to the Products page (every sign-out kind, and a change of person: §6.2, C-M2). */
export function goHome(): void {
  navigator?.home();
}

/** True while the page shows a product (`/product/…`). */
export function onProductPage(): boolean {
  return navigator?.path().startsWith('/product/') ?? false;
}

/** The frame reports each path it shows; reaching `/` releases every `goHomeAndWait`. */
export function notifyPath(path: string): void {
  if (path !== '/') return;
  const waiting = homeWaiters;
  homeWaiters = [];
  waiting.forEach(done => done());
}

/**
 * Go to the Products page and resolve once the frame shows it (or after `timeoutMs`, so nothing hangs). §6.2 needs the
 * page OFF the browser product before the account's driver arrives: a navigation is a low-priority update, and the
 * product page would otherwise read the browser product's id from the account first.
 */
export function goHomeAndWait(timeoutMs = 2000): Promise<void> {
  const nav = navigator;
  if (!nav || nav.path() === '/') return Promise.resolve();
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    homeWaiters.push(done);
    nav.home();
  });
}

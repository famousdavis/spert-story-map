// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useRef, useState } from 'react';
import type { StorageDriver } from '../types';
import { leaveRefusal } from '../lib/leaveProductText';

/** The tile being left, and its neighbours in the shown order, for focus after it goes. */
export type LeaveTarget = { id: string; name: string; next?: string; prev?: string };

interface UseTileLeaveArgs {
  driver: StorageDriver | null;
  /** The tiles shown, in order. */
  shown: readonly { id: string; name: string }[];
  /** The page's in-place refresh; the list as loaded, or null. */
  refresh: () => Promise<readonly { id: string }[] | null>;
  /** Called once the list no longer holds the product (its colour and archive entry go, as after a Delete). */
  onGone: (id: string) => void;
  /** The "You left “‹name›”." notice. */
  onLeft: (name: string) => void;
  /** Focus, once the list has re-rendered: the tile's Leave if it is still there, else its neighbours. */
  requestFocus: (target: LeaveTarget) => void;
}

/**
 * Leave from a Products tile (v0.60.4, A-01): the in-product Leave's write, dialog and words
 * (`LeaveProductSection`), reached from the tile. The write is `driver.leaveProduct`, unchanged, and
 * its hold on the product's saves stays inside the driver.
 *
 * - Success: refresh in place; the person's colour and archive entry go once the list no longer
 *   holds it; the page's "You left" notice; focus moves as after a Delete.
 * - Refusal: `leaveRefusal`'s words in the page's error notice (role="alert"), never swallowed;
 *   nothing is refreshed; focus goes back to the tile's Leave.
 * - A second confirm while one is out is ignored (a ref, not state, so two quick presses cannot
 *   both pass), and the tile's Leave is off until it settles.
 */
export function useTileLeave({ driver, shown, refresh, onGone, onLeft, requestFocus }: UseTileLeaveArgs) {
  const [target, setTarget] = useState<LeaveTarget | null>(null);
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const busyRef = useRef(false);

  const open = (id: string) => {
    const index = shown.findIndex(p => p.id === id);
    const p = shown[index];
    if (!p || busyRef.current) return;
    setTarget({ id, name: p.name, next: shown[index + 1]?.id, prev: shown[index - 1]?.id });
  };

  const confirm = async () => {
    const t = target;
    if (!t || !driver || busyRef.current) return;
    busyRef.current = true;
    setTarget(null);
    setRefusal(null);
    setLeavingId(t.id);
    try {
      await driver.leaveProduct(t.id);
    } catch (e) {
      console.error('Failed to leave product:', e instanceof Error ? e.message : 'Unknown error');
      setRefusal(leaveRefusal(t.name, e));
      requestFocus(t);
      return;
    } finally {
      busyRef.current = false;
      setLeavingId(null);
    }
    const list = await refresh();
    if (list && !list.some(p => p.id === t.id)) onGone(t.id);
    onLeft(t.name);
    requestFocus(t);
  };

  return {
    target,
    leavingId,
    refusal,
    open,
    confirm,
    cancel: () => setTarget(null),
    dismissRefusal: () => setRefusal(null),
  };
}

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState } from 'react';
import ConfirmDialog from '../ui/ConfirmDialog';
import type { StorageDriver } from '../../types';
import {
  LEAVE_BUSY, LEAVE_BUTTON, LEAVE_TITLE, SHARED_WITH_YOU, leaveConfirmBody, leaveRefusal,
} from '../../lib/leaveProductText';

interface LeaveProductSectionProps {
  productId: string;
  productName: string;
  driver: StorageDriver | null;
  /** Called once the Leave has landed. The caller leaves the product's view. */
  onLeft: (name: string) => void;
}

/**
 * Leave product (v0.60.3, A-01): what the Sharing section shows a member who is not the owner.
 * Scheduler's `handleLeave`: the write (the driver holds the product's pending saves while it is
 * out), then leave the view. Nothing is deleted from the cloud: the rules refuse a non-owner's
 * delete, and the product drops off the list because the list asks for the person's memberships.
 * A refusal is shown here, and the person stays on the page with nothing changed.
 */
export default function LeaveProductSection({ productId, productName, driver, onLeft }: LeaveProductSectionProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const leave = async () => {
    if (!driver || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await driver.leaveProduct(productId);
    } catch (e) {
      console.error('Failed to leave product:', e instanceof Error ? e.message : 'Unknown error');
      setRefusal(leaveRefusal(productName, e));
      setBusy(false);
      return;
    }
    onLeft(productName);
  };

  return (
    <>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{SHARED_WITH_YOU}</p>
      <button
        type="button"
        onClick={() => setConfirmOpen(true)}
        disabled={busy}
        className="text-sm text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 disabled:opacity-50"
      >
        {busy ? LEAVE_BUSY : LEAVE_BUTTON}
      </button>
      {refusal && (
        <p role="alert" className="text-xs text-red-500 dark:text-red-400 mt-2">{refusal}</p>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void leave()}
        title={LEAVE_TITLE}
        message={leaveConfirmBody(productName)}
        confirmLabel={LEAVE_BUTTON}
        cancelLabel="Cancel"
        danger
      />
    </>
  );
}

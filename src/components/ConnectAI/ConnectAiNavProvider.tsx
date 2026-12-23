// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ConnectAiActionsContext, ConnectAiStatusContext, type ConnectAiActions, type ConnectAiStatus,
} from './connectAiNav';

/** Holds what the navigation row's Connect AI button shows and does (see `connectAiNav.ts`). Mounted by `AppShell`. */
export default function ConnectAiNavProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ConnectAiStatus | null>(null);
  const pressRef = useRef<(() => void) | null>(null);
  const actions = useMemo<ConnectAiActions>(() => ({
    setStatus,
    setPress: press => { pressRef.current = press; },
    press: () => pressRef.current?.(),
  }), []);
  return (
    <ConnectAiActionsContext value={actions}>
      <ConnectAiStatusContext value={status}>{children}</ConnectAiStatusContext>
    </ConnectAiActionsContext>
  );
}

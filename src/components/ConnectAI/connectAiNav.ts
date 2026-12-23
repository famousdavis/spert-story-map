// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useContext, useLayoutEffect } from 'react';

// How the navigation row's Connect AI button and the open product's session meet. The button is drawn by the frame on
// every page (`ConnectAiButton` in `AppNav`); the session, the consent window and the panel stay with the product
// (`ProductLayout`), which publishes its state here only while it shows a product. The provider is in `AppShell`.

/** What the button shows for the open product's session. `live`: one is on. `active`: the AI is at work in it. */
export interface ConnectAiStatus {
  live: boolean;
  active: boolean;
}

/** Stable for the provider's life, so a product that publishes does not redraw with the button. */
export interface ConnectAiActions {
  setStatus: (status: ConnectAiStatus | null) => void;
  /** What a press does. Held in a ref: an edit to the product changes it without redrawing the frame. */
  setPress: (press: (() => void) | null) => void;
  press: () => void;
}

const noop = () => {};

/** Null: no product is open, so Connect AI is unavailable. */
export const ConnectAiStatusContext = createContext<ConnectAiStatus | null>(null);
/** The default does nothing, so a component drawn without the frame still renders. */
export const ConnectAiActionsContext = createContext<ConnectAiActions>({ setStatus: noop, setPress: noop, press: noop });

/**
 * The product's side: publish the session's state and the press while `shown`, and withdraw both on leaving. Layout
 * effects, so the button never paints a state the page no longer has.
 */
export function usePublishConnectAi(shown: boolean, live: boolean, active: boolean, onPress: () => void): void {
  const { setStatus, setPress } = useContext(ConnectAiActionsContext);
  useLayoutEffect(() => { setPress(onPress); }, [onPress, setPress]);
  useLayoutEffect(() => { setStatus(shown ? { live, active } : null); }, [shown, live, active, setStatus]);
  useLayoutEffect(() => () => { setStatus(null); setPress(null); }, [setStatus, setPress]);
}

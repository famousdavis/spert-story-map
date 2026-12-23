// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * Connect AI in the frame's navigation row (v0.63.0): what the button shows and does, through the real `AppShell`,
 * `AppNav` and `ProductLayout`. Its place in the row is `appNav.frame.test.tsx`'s; the session itself, `aiSession*`'s.
 *
 * - No product open (Products, About, the changelog, an unknown address, a product that loads, is not found, cannot be
 *   reached or waits for the account): unavailable. `aria-disabled`, never `disabled`, so Tab reaches it and its `title`
 *   can say why; a press does nothing.
 * - It is one element in every state, so keyboard focus is never lost. Its name is its visible word.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

const S = vi.hoisted(() => ({
  product: null as null | { id: string; name: string },
  loading: false,
  unreachable: false,
  mode: 'local' as 'local' | 'cloud',
  firebase: true,
  session: { sessionActive: false, aiConnected: false, sessionId: null as string | null, boundProductId: null as string | null, codeUse: null },
}));
vi.mock('../hooks/useProduct', () => ({
  useProduct: () => ({ product: S.product, loading: S.loading, unreachable: S.unreachable, retryLoad: () => {}, lastSaved: null, updateProduct: () => {}, undo: () => {}, redo: () => {} }),
}));
vi.mock('../hooks/useAiConnectivity', () => ({
  useAiConnectivity: () => ({ sessionState: S.session, startSession: () => Promise.resolve(false), stopSession: () => {}, changePermissions: () => {}, dismissNotice: () => {} }),
}));
vi.mock('../lib/firebase', async orig => ({ ...(await orig<object>()), get isFirebaseAvailable() { return S.firebase; } }));
const drv = vi.hoisted(() => ({ onSaveError: () => () => {}, loadPreferences: () => Promise.resolve({}) }));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => ({ driver: drv, mode: S.mode, storageReady: true }) }));
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => ({ user: null, status: 'signedOut', firebaseAvailable: false }) }));

import AppShell from '../components/layout/AppShell';
import ProductLayout from '../components/layout/ProductLayout';
import { req } from './testHelpers';

const LIVE = { sessionActive: true, aiConnected: true, sessionId: 's1', boundProductId: 'p1', codeUse: null };
const NONE = { sessionActive: false, aiConnected: false, sessionId: null, boundProductId: null, codeUse: null };
const REASON = 'Open a product to connect an AI assistant';

beforeEach(() => {
  localStorage.clear();
  Object.assign(S, { product: { id: 'p1', name: 'P' }, loading: false, unreachable: false, mode: 'local', firebase: true, session: NONE });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const tree = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Link to="/product/p1/structure">open P</Link>} />
        <Route path="/product/:productId" element={<ProductLayout />}><Route path="*" element={<p>view</p>} /></Route>
        <Route path="*" element={<p>a page</p>} />
      </Route>
    </Routes>
  </MemoryRouter>
);
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function open(path: string) {
  const r = render(tree(path));
  await settle();
  return { redraw: async () => { r.rerender(tree(path)); await settle(); } };
}
const zone = () => req(document.querySelector<HTMLElement>('[data-sf="nav-app"]'), 'right zone');
const item = () => req(zone().querySelector<HTMLButtonElement>('button'), 'Connect AI');
const dot = () => item().querySelector('span');
function expectUnavailable() {
  const b = item();
  expect([b.textContent, b.getAttribute('aria-disabled'), b.disabled, b.title]).toEqual(['Connect AI', 'true', false, REASON]);
  b.focus();
  expect(document.activeElement).toBe(b);
  fireEvent.click(b);
  expect(screen.queryByRole('dialog')).toBeNull();
}

describe('with a product open', () => {
  it('no session: "Connect AI", available, and a press opens the consent window', async () => {
    await open('/product/p1/structure');
    const b = item();
    expect([b.textContent, b.title, b.hasAttribute('aria-disabled')]).toEqual(['Connect AI', 'Connect an AI assistant', false]);
    expect(dot()).toBeNull();
    fireEvent.click(b);
    expect(screen.getByRole('dialog', { name: 'Connect an AI assistant' })).toBeTruthy();
  });

  it.each([
    ['at work', true, 'bg-[var(--sf-accent)]', true],
    ['quiet', false, 'bg-[var(--sf-text-muted)]', false],
  ])('a session, the AI %s: "AI" after its dot, 6 px with a 6 px margin', async (_, aiConnected, colour, pulses) => {
    S.session = { ...LIVE, aiConnected };
    await open('/product/p1/structure');
    const b = item();
    expect([b.textContent, b.title, b.hasAttribute('aria-disabled')]).toEqual(['AI', 'AI session active', false]);
    const cls = req(dot(), 'the dot').className.split(/\s+/);
    expect(cls).toEqual(expect.arrayContaining(['mr-1.5', 'h-1.5', 'w-1.5', 'rounded-full', colour]));
    expect(cls.includes('animate-pulse')).toBe(pulses);
    expect(dot()?.getAttribute('aria-hidden')).toBe('true');
  });

  it('looks like Settings, and is never current, named otherwise or marked as a popup', async () => {
    for (const session of [NONE, LIVE]) {
      S.session = session;
      await open('/product/p1/structure');
      expect(item().className).toBe('sf-tab');
      expect(item().className).toBe(req(item().nextElementSibling, 'Settings').className);
      for (const a of ['aria-current', 'aria-label', 'aria-haspopup']) expect(item().hasAttribute(a), a).toBe(false);
      cleanup();
    }
  });
});

describe('with no product open it is unavailable', () => {
  it.each(['/', '/about', '/changelog', '/no-such-page'])('on %s', async path => {
    S.session = LIVE;   // no session of a product may show here
    await open(path);
    expectUnavailable();
  });

  it.each<[string, Partial<typeof S>]>([
    ['loads', { product: null, loading: true }],
    ['loads again over an earlier one', { loading: true }],
    ['is not found', { product: null, mode: 'cloud' }],
    ['cannot be reached, signed in', { unreachable: true, mode: 'cloud' }],
  ])('while the product %s', async (_, state) => {
    Object.assign(S, state, { session: LIVE });
    await open('/product/p1/structure');
    expectUnavailable();
  });
});

describe('a press while it is unavailable', () => {
  it.each([['no session', NONE], ['a live session', LIVE]])('is not kept for later: %s, and nothing opens when the product arrives', async (_, session) => {
    Object.assign(S, { loading: true, session });
    const { redraw } = await open('/product/p1/structure');
    expectUnavailable();
    S.loading = false;
    await redraw();
    expect(item().hasAttribute('aria-disabled')).toBe(false);   // must find: the product did arrive
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('from one state to another', () => {
  it('is the same element, and keeps keyboard focus, as a product opens and a session starts and ends', async () => {
    const { redraw } = await open('/');
    const b = item();
    b.focus();
    fireEvent.click(screen.getByRole('link', { name: 'open P' }));
    await settle();
    expect(b.hasAttribute('aria-disabled')).toBe(false);
    for (const [session, text] of [[LIVE, 'AI'], [NONE, 'Connect AI']] as const) {
      S.session = session;
      await redraw();
      expect(item()).toBe(b);
      expect(b.textContent).toBe(text);
      expect(document.activeElement).toBe(b);
    }
  });

  it('leaving a product with a live session: unavailable at once', async () => {
    S.session = LIVE;
    await open('/product/p1/structure');
    expect(item().textContent).toBe('AI');
    fireEvent.click(screen.getByRole('link', { name: 'Products' }));
    await settle();
    expectUnavailable();
  });
});

it('without Firebase settings there is none, anywhere', async () => {
  S.firebase = false;
  for (const path of ['/', '/product/p1/structure']) {
    await open(path);
    expect(screen.queryByRole('button', { name: 'Connect AI' })).toBeNull();
    expect(item().textContent).toBe('Settings');
    cleanup();
  }
});

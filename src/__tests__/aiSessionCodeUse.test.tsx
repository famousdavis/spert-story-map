// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

// v0.63.0: `codeUse`, how the app knows that an AI assistant used the session's code. The REAL useAiConnectivity hook
// over fixtures/aiSessionFake. A pairing leaves a new `tokenHash` on the session doc; every tool call moves
// `aiLastSeenAt` and leaves the hash alone, so the hash alone may move the time.
import { vi, it, expect, beforeEach, afterEach, describe } from 'vitest';
vi.mock('firebase/firestore', async () => (await import('./fixtures/aiSessionFake')).firestoreMock);
vi.mock('firebase/functions', async () => (await import('./fixtures/aiSessionFake')).functionsMock);
vi.mock('../lib/firebase', () => ({
  getDb: (() => { const d = { __db: true }; return () => d; })(), auth: null, functionsInstance: { __fns: true }, isFirebaseAvailable: true,
}));
import { renderHook, act, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { server, ts, installFakeLocks } from './fixtures/aiSessionFake';
import { useAiConnectivity } from '../hooks/useAiConnectivity';
import type { Product } from '../types';

const product = (id: string) => ({ id, name: `Product ${id}`, themes: [], releases: [], sprints: [], sizeMapping: [] }) as unknown as Product;
const update = () => {};
function useTab() {
  const [p, open] = useState(() => product('A'));
  return { ai: useAiConnectivity(p, update, 0), open: (id: string) => open(product(id)) };
}
const openTab = () => renderHook(() => useTab());
type Tab = ReturnType<typeof openTab>;
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
async function press(t: Tab) {
  await act(async () => { await t.result.current.ai.startSession(false); });
  await flush();
}
const state = (t: Tab) => t.result.current.ai.sessionState;
const sid = (t: Tab) => state(t).sessionId as string;
const pair = (id: string, hash: string) => act(() => { server.pair(id, hash); });
/** What a tool call leaves on the doc: `aiLastSeenAt` and `lastActiveAt`, the hash untouched. */
const toolCall = (id: string) => act(() => {
  Object.assign(server.sessions.get(id) as object, { aiLastSeenAt: ts(new Date()), lastActiveAt: ts(new Date()) });
  server.emit(id);
});

const T0 = new Date(2026, 11, 22, 12, 41, 0);
const later = (ms: number) => new Date(T0.getTime() + ms);

let locks: ReturnType<typeof installFakeLocks>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(T0);
  localStorage.clear(); server.reset();
  locks = installFakeLocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); locks.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('a session just created', () => {
  it('has no code use, until a pairing: then the time this page saw it', async () => {
    const t = openTab();
    await press(t);
    expect(state(t).codeUse).toBeNull();
    vi.setSystemTime(later(60_000));
    pair(sid(t), 'h1');
    expect(state(t).codeUse).toEqual({ at: later(60_000) });
  });

  it('a tool call does not move the time', async () => {
    const t = openTab();
    await press(t);
    pair(sid(t), 'h1');
    vi.setSystemTime(later(300_000));
    toolCall(sid(t));
    expect(state(t).aiConnected).toBe(true);                    // must find: the call did reach the state
    expect(state(t).codeUse).toEqual({ at: T0 });
  });

  it('a tool call alone is not a use of the code', async () => {
    const t = openTab();
    await press(t);
    toolCall(sid(t));
    expect(state(t)).toMatchObject({ aiConnected: true, codeUse: null });
  });

  it('every pairing counts: another one gives its own time', async () => {
    const t = openTab();
    await press(t);
    pair(sid(t), 'h1');
    vi.setSystemTime(later(600_000));
    pair(sid(t), 'h2');
    expect(state(t).codeUse).toEqual({ at: later(600_000) });
  });

  it('closing the panel (dismissNotice) leaves it', async () => {
    const t = openTab();
    await press(t);
    pair(sid(t), 'h1');
    act(() => t.result.current.ai.dismissNotice());
    expect(state(t).codeUse).toEqual({ at: T0 });
  });
});

describe('a session resumed (a reload, or back in the product)', () => {
  async function reloadAfter(hash: string | null) {
    const t1 = openTab();
    await press(t1);
    const id = sid(t1);
    if (hash) pair(id, hash);
    t1.unmount();
    vi.setSystemTime(later(3_600_000));
    const t2 = openTab();
    await press(t2);
    expect(sid(t2)).toBe(id);                                   // it did resume
    return t2;
  }

  it('used before: no time is claimed, also after a tool call; the next pairing has one', async () => {
    const t = await reloadAfter('h1');
    expect(state(t).codeUse).toEqual({ at: null });
    toolCall(sid(t));
    expect(state(t).codeUse).toEqual({ at: null });
    vi.setSystemTime(later(7_200_000));
    pair(sid(t), 'h2');
    expect(state(t).codeUse).toEqual({ at: later(7_200_000) });
  });

  it('never used: still none', async () => {
    expect(state(await reloadAfter(null)).codeUse).toBeNull();
  });

  it('gone between the check and the resume: the new session starts with none', async () => {
    const t1 = openTab();
    await press(t1);
    const id = sid(t1);
    pair(id, 'h1');
    t1.unmount();
    server.failUpdate = 'not-found';
    const t2 = openTab();
    await press(t2);
    expect(sid(t2)).not.toBe(id);
    expect(state(t2).codeUse).toBeNull();
    pair(sid(t2), 'h1');                                        // the old hash is not this session's baseline
    expect(state(t2).codeUse).not.toBeNull();
  });
});

describe('a listener that fails and is attached again', () => {
  it('keeps the time: the same hash is no new pairing', async () => {
    const t = openTab();
    await press(t);
    pair(sid(t), 'h1');
    act(() => server.failSessionListeners(sid(t)));
    expect(state(t).sessionActive).toBe(false);                 // must find: the error did arrive
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await flush();
    expect(state(t).sessionActive).toBe(true);                  // and the retry
    expect(state(t).codeUse).toEqual({ at: T0 });
  });

  it('a pairing while it was off is seen when it is back', async () => {
    const t = openTab();
    await press(t);
    act(() => server.failSessionListeners(sid(t)));
    pair(sid(t), 'h1');
    expect(state(t).codeUse).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await flush();
    expect(state(t).codeUse).toEqual({ at: later(5_000) });
  });
});

describe('it goes with its session', () => {
  async function used() {
    const t = openTab();
    await press(t);
    pair(sid(t), 'h1');
    expect(state(t).codeUse).toEqual({ at: T0 });
    return t;
  }
  it.each<[string, (t: Tab) => Promise<void>]>([
    ['Disconnect', async t => { await act(async () => { await t.result.current.ai.stopSession(); }); }],
    ['the session ended elsewhere', async t => { act(() => server.teardown(sid(t))); }],
    ['another product opened', async t => { act(() => t.result.current.open('B')); }],
  ])('%s', async (_, end) => {
    const t = await used();
    await end(t);
    expect(state(t)).toMatchObject({ sessionId: null, codeUse: null });
  });
});

it('Disconnect ends the session the panel shows, also when the page no longer follows it', async () => {
  const t = openTab();
  await press(t);
  const id = sid(t);
  server.sessionListenersFail = true;
  act(() => server.failSessionListeners(id));
  for (let i = 0; i < 2; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await flush();
  }
  expect(state(t)).toMatchObject({ sessionActive: false, sessionId: id, boundProductId: 'A' });
  expect(locks.names()).toEqual([]);                            // must find: the page has let the session go
  expect(localStorage.getItem('spert_ai_session:A')).toContain(id);
  await act(async () => { await t.result.current.ai.stopSession(); });
  await flush();
  expect(server.teardownCalls).toEqual([id]);
  expect(server.sessions.has(id)).toBe(false);
  expect(localStorage.getItem('spert_ai_session:A')).toBeNull();
  expect(state(t)).toMatchObject({ sessionId: null, boundProductId: null });
});

it('the hash is never in the state, in storage or in the console', async () => {
  const spies = (['log', 'info', 'warn', 'debug'] as const).map(m => vi.spyOn(console, m).mockImplementation(() => {}));
  const t = openTab();
  await press(t);
  pair(sid(t), 'hash-to-look-for');
  act(() => server.failSessionListeners(sid(t)));
  const stored = JSON.stringify({ ...localStorage });
  expect(stored).toContain(sid(t));                             // must find: the search does see what is stored
  const logged = JSON.stringify([...spies, vi.mocked(console.error)].flatMap(s => s.mock.calls));
  expect(logged).toContain('Session listener error');           // and what is logged
  for (const text of [stored, logged, JSON.stringify(state(t))]) expect(text).not.toContain('hash-to-look-for');
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * Connect AI and the end of an account session: a start that is answered after the end stores no consent and no
 * record, goes live nowhere and leaves no listener, lock or upload; a session whose create is answered then is ended. A Read Mode
 * change answered after the end stores nothing. On a page whose account session has ended there is no upload, no sign
 * of life, no start and no Read Mode change. In a session that lasts, all of it works as before.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('firebase/firestore', async () => (await import('./fixtures/aiSessionStartRecorder')).recordingFirestoreMock);
vi.mock('firebase/functions', async () => (await import('./fixtures/aiSessionFake')).functionsMock);
vi.mock('../lib/firebase', () => ({
  getDb: (() => { const d = { __db: true }; return () => d; })(), functionsInstance: { __fns: true }, isFirebaseAvailable: true,
}));
import { act } from '@testing-library/react';
import { server } from './fixtures/aiSessionFake';
import { calls } from './fixtures/aiSessionStartRecorder';
import {
  consent, flush, locks, mk, openTab, record, setRecord, setUpEachTest, sid, snapshotDeletes, start, startBehind, type Tab,
} from './fixtures/aiSessionStartHarness';
import { endAiSessionForSignOut } from '../lib/aiSessionTeardown';
import { endUnrecordedSession } from '../hooks/aiSessionSwitch';
import { endSession, sessionGeneration } from '../account/sessionEnd';
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from '../lib/aiConstants';

setUpEachTest();
const store = () => ({ A: mk('A', 'Alpha'), B: mk('B', 'Bravo') });
const agreed = (read: boolean) => localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, read, write: true }));
/** The sign-out's own order: the account session ends, then every recorded Connect AI session. */
async function signOut(t: Tab) {
  await act(async () => { endSession(); await endAiSessionForSignOut(); });
  t.unmount();
}
const later = () => act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
const nothingLeft = () => {
  expect(consent()).toBeNull();
  expect(record('A')).toBeNull();
  expect(server.sessions.size).toBe(0);
  expect(server.listeners.filter(l => l.active)).toEqual([]);
  expect(server.snapshotWrites).toEqual([]);
  expect(locks.names()).toEqual([]);
};

describe('a start answered after the account session ended', () => {
  it('at its first read: nothing is stored and nothing is made', async () => {
    server.seed('old', { openProductId: 'A', consentRead: true });
    setRecord('A', 'old', 'Alpha');
    agreed(true);
    const t = openTab(store(), 'A');
    expect(await startBehind(t, true, g => { server.readGate = g; }, () => signOut(t))).toBe(false);
    await later();
    nothingLeft();
  });

  it('at its create: the session it made is ended, and never recorded', async () => {
    const t = openTab(store(), 'A');
    expect(await startBehind(t, true, g => { server.createGate = g; }, () => signOut(t))).toBe(false);
    await later();
    expect(server.teardownCalls).toHaveLength(1);
    nothingLeft();
  });

  it('at its create: the session is noted before its end is tried, so a page closed meanwhile loses nothing', async () => {
    const t = openTab(store(), 'A');
    let notedAtTheCall: string | null = null;
    const end = server.teardown.bind(server);
    const spy = vi.spyOn(server, 'teardown').mockImplementation(id => {
      notedAtTheCall = localStorage.getItem('spert_ai_end_pending');
      end(id);
    });
    await startBehind(t, true, g => { server.createGate = g; }, () => signOut(t));
    await later();
    spy.mockRestore();
    expect(JSON.parse(notedAtTheCall ?? '[]')).toEqual(server.teardownCalls);
    expect(localStorage.getItem('spert_ai_end_pending')).toBeNull();
  });

  it('at its create, and the session cannot be ended: it is noted for a later try', async () => {
    const t = openTab(store(), 'A');
    server.failTeardown = true;
    expect(await startBehind(t, true, g => { server.createGate = g; }, () => signOut(t))).toBe(false);
    await later();
    expect(record('A')).toBeNull();
    expect(consent()).toBeNull();
    const [made] = [...server.sessions.keys()];
    expect(JSON.parse(localStorage.getItem('spert_ai_end_pending') ?? '[]')).toEqual([made]);
  });

  // A Firestore instance that is ended before a create's answer has come never gives one. The gate that stays shut
  // stands for that; the stand-in's own instance is never ended.
  it('at its create, with no answer at all: no consent and no record is left, only its place in the queue', async () => {
    const t = openTab(store(), 'A');
    server.createGate = new Promise<void>(() => {});
    await act(async () => { void t.result.current.ai.startSession(true); });
    await flush();
    await signOut(t);
    await later();
    expect(consent()).toBeNull();
    expect(record('A')).toBeNull();
    expect(server.teardownCalls).toEqual([]);
    expect(Object.keys(localStorage).map(k => k.replace(/:.*/, ''))).toEqual(['spert_ai_last_seq']);
  });

  for (const code of ['not-found', 'failed-precondition'] as const) {
    it(`at its resume, refused with ${code}: nothing is stored and nothing is made`, async () => {
      server.seed('old', { openProductId: 'A', consentRead: true });
      setRecord('A', 'old', 'Alpha');
      const t = openTab(store(), 'A');
      server.failUpdate = code;
      expect(await startBehind(t, false, g => { server.updateGate = g; }, () => signOut(t))).toBe(false);
      await later();
      nothingLeft();
    });
  }

  it('control: the same start in a session that lasts goes live', async () => {
    const t = openTab(store(), 'A');
    expect(await startBehind(t, true, g => { server.createGate = g; }, () => {})).toBe(true);
    expect(record('A')?.sessionId).toBe(sid(t));
    expect(consent()?.read).toBe(true);
  });
});

describe('a Read Mode change answered after the account session ended', () => {
  for (const to of [true, false]) {
    for (const how of ['made', 'refused'] as const) {
      it(`turned ${to ? 'on' : 'off'}, ${how}: the stored choice is left alone, and no error is shown`, async () => {
        const t = openTab(store(), 'A');
        await start(t, !to);
        const live = sid(t) as string;
        let free!: () => void;
        server.updateGate = new Promise<void>(r => { free = r; });
        if (how === 'refused') server.failUpdate = 'permission-denied';
        let p!: Promise<boolean>;
        await act(async () => { p = t.result.current.ai.changePermissions(to); });
        await signOut(t);
        if (how === 'made') server.seed(live, { openProductId: 'A' }); // it was on the server before the end
        agreed(!to);
        let answer: boolean | null = null;
        await act(async () => { free(); answer = await p; });
        await flush();
        expect(answer).toBe(true);
        expect(consent()?.read).toBe(!to);
      });
    }
  }

  it('control: in a session that lasts, it is stored, and a refusal is reported', async () => {
    const t = openTab(store(), 'A');
    await start(t, false);
    await act(async () => { expect(await t.result.current.ai.changePermissions(true)).toBe(true); });
    expect(consent()?.read).toBe(true);
    server.failUpdate = 'permission-denied';
    await act(async () => { expect(await t.result.current.ai.changePermissions(false)).toBe(false); });
    expect(consent()?.read).toBe(true);
  });
});

it("Read Mode turned off and the product's page left before the answer: the copy's delete is still asked for", async () => {
  const t = openTab(store(), 'A');
  await start(t, true);
  const live = sid(t) as string;
  let free!: () => void;
  server.updateGate = new Promise<void>(r => { free = r; });
  const before = snapshotDeletes(live);
  let p!: Promise<boolean>;
  await act(async () => { p = t.result.current.ai.changePermissions(false); });
  t.unmount();
  await act(async () => { free(); await p; });
  expect(consent()?.read).toBe(false);
  expect(snapshotDeletes(live)).toBe(before + 1);
});

describe('Connect AI on a page whose account session has ended, the page still shown', () => {
  /** What the page sends from now on: `updateDoc`, `setDoc snapshot current`, ... */
  const sent = () => calls.log.filter(c => c.kind !== 'onSnapshot' && c.kind !== 'getDoc').map(c => [c.kind, ...c.segs.slice(2)].join(' '));
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  /** A page live with Read Mode on; then the end, or (the control) none. */
  async function live(ends: boolean) {
    const t = openTab(store(), 'A');
    await start(t, true);
    expect(sid(t)).not.toBeNull();
    calls.log = [];
    if (ends) act(() => { endSession(); });
    return t;
  }

  for (const ends of [true, false]) {
    const told = ends ? '' : 'control, in a session that lasts: ';
    it(`${told}the copy waiting out its 2 seconds is ${ends ? 'not ' : ''}uploaded`, async () => {
      await live(ends);
      await pass(3_000);
      expect(sent()).toEqual(ends ? [] : ['setDoc snapshot current']);
      expect(server.snapshotWrites).toHaveLength(ends ? 0 : 1);
    });

    it(`${told}the write every 30 seconds is ${ends ? 'not ' : ''}made`, async () => {
      await live(ends);
      await pass(3_000);
      calls.log = [];
      await pass(30_000);
      expect(sent()).toEqual(ends ? [] : ['updateDoc']);
    });

    it(`${told}coming back to the tab writes ${ends ? 'nothing' : 'once'}`, async () => {
      await live(ends);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(sent()).toEqual(ends ? [] : ['updateDoc']);
    });
  }

  it('a start is refused: nothing is stored and nothing is made', async () => {
    const t = openTab(store(), 'A');
    act(() => { endSession(); });
    expect(await start(t, true)).toBe(false);
    await later();
    nothingLeft();
    expect(sent()).toEqual([]);
  });

  it('a start on a recorded session reads nothing, and leaves its record alone', async () => {
    server.seed('old', { openProductId: 'A', consentRead: true });
    setRecord('A', 'old', 'Alpha');
    const t = openTab(store(), 'A');
    act(() => { endSession(); });
    expect(await start(t, true)).toBe(false);
    expect(calls.log).toEqual([]);
    expect(consent()).toBeNull();
    expect(record('A')?.sessionId).toBe('old');
  });

  it('a Read Mode change sends and stores nothing, and shows no error', async () => {
    const t = await live(true);
    let answer: boolean | null = null;
    await act(async () => { answer = await t.result.current.ai.changePermissions(false); });
    expect(answer).toBe(true);
    expect(sent()).toEqual([]);
    expect(consent()?.read).toBe(true);
  });

  it('the page keeps the session it was opened in, also when the next one is shown before the page goes', async () => {
    const t = await live(true);
    act(() => { t.result.current.showSession(sessionGeneration()); });
    await pass(33_000);
    expect(sent()).toEqual([]);
    expect(await start(t, true)).toBe(false);
  });

  it('a page opened after the end, while it still shows the session that ended, starts nothing', async () => {
    const ended = sessionGeneration();
    endSession();
    const t = openTab(store(), 'A', ended);
    expect(await start(t, true)).toBe(false);
    nothingLeft();
  });
});

describe('endUnrecordedSession', () => {
  it("takes the session's place in its queue out of the browser", async () => {
    localStorage.setItem('spert_ai_last_seq:made-late', '4');
    endUnrecordedSession('made-late');
    expect(localStorage.getItem('spert_ai_last_seq:made-late')).toBeNull();
    await later();
  });
});

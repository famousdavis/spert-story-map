// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

// v0.62.2: Story Map carries on only with a session it created in this browser:
// one whose doc still has the `createdAt` recorded at the create. Any other is
// ended, and a new session starts. The real hook and teardown over
// fixtures/aiSessionFake (docs keyed by id; `createdAt` set per test).
import { vi, it, expect, describe } from 'vitest';
vi.mock('firebase/firestore', async () => (await import('./fixtures/aiSessionStartRecorder')).recordingFirestoreMock);
vi.mock('firebase/functions', async () => (await import('./fixtures/aiSessionFake')).functionsMock);
vi.mock('../lib/firebase', () => ({
  getDb: (() => { const d = { __db: true }; return () => d; })(), auth: null, functionsInstance: { __fns: true }, isFirebaseAvailable: true,
}));
import { act } from '@testing-library/react';
import { server } from './fixtures/aiSessionFake';
import { calls } from './fixtures/aiSessionStartRecorder';
import {
  SEQ, mk, openTab, start, startBehind, sid, record, setRecord, sessionCreates, flush, sessionLeftInA, setUpEachTest,
  type Tab,
} from './fixtures/aiSessionStartHarness';
import { endRefusedSession } from '../hooks/aiSessionSwitch';
import { endAiSessionForSignOut } from '../lib/aiSessionTeardown';
import { endBrowserAiSessions } from '../account/authSteps';

setUpEachTest();
const STAMP = { seconds: 1_790_000_000, nanoseconds: 123_456_000 };
const OTHER = { seconds: 1_790_000_000, nanoseconds: 123_457_000 };
const storeA = () => ({ A: mk('A', 'Alpha') });
const parked = () => JSON.parse(localStorage.getItem('spert_ai_end_pending') ?? '[]') as string[];
/** Every write or listener on `s` except the snapshot delete that ending a session makes. */
const carriedOn = (s: string) => calls.log.filter(c =>
  c.segs[1] === s && ['setDoc', 'updateDoc', 'onSnapshot'].includes(c.kind)).map(c => c.kind);
const pass = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await flush(); };
/** `sA` recorded for A and live on the server, with the given recorded value. */
function seedA(recorded: unknown) {
  server.seed('sA', { openProductId: 'A', createdAt: STAMP, consentRead: true });
  setRecord('A', 'sA', 'Alpha', recorded);
  localStorage.setItem(SEQ + 'sA', '3');
}
function expectFreshInsteadOf(t: Tab, old: string) {
  const fresh = sid(t);
  expect(fresh).toBeTruthy();
  expect(fresh).not.toBe(old);
  expect(sessionCreates().map(c => c.segs[1])).toEqual([fresh]);
  expect(record('A')?.sessionId).toBe(fresh);
  expect(localStorage.getItem(SEQ + old)).toBeNull();
  expect(carriedOn(old)).toEqual([]);
}

describe('the create records the session', () => {
  it('stores the createdAt the server returned, with the id', async () => {
    server.createdAt = STAMP;
    const t = openTab(storeA(), 'A');
    expect(await start(t, false)).toBe(true);
    expect(record('A')).toMatchObject({ sessionId: sid(t), createdAt: STAMP });
  });

  it('a failed read back stores none: the session works now, and the next start ends it and creates another', async () => {
    const store = storeA();
    const t = openTab(store, 'A');
    const ok = await startBehind(t, false, g => { server.createGate = g; }, () => {
      server.failRead.add(sessionCreates()[0]!.segs[1]!);
    });
    expect(ok).toBe(true);
    const first = sid(t)!;
    expect(record('A')?.sessionId).toBe(first);
    expect(record('A')?.createdAt).toBeUndefined();
    t.unmount();
    server.failRead.clear(); server.createGate = null; calls.log = [];
    const t2 = openTab(store, 'A');
    expect(await start(t2, false)).toBe(true);
    expectFreshInsteadOf(t2, first);
    expect(server.teardownCalls).toEqual([first]);
  });

  it('does not stamp a record that names another session by then', async () => {
    const t = openTab(storeA(), 'A');
    await startBehind(t, false, g => { server.readGate = g; }, async () => {
      await flush();
      expect(sessionCreates()).toHaveLength(1);
      setRecord('A', 'from-another-tab', 'Alpha', null);
    });
    expect(record('A')).toMatchObject({ sessionId: 'from-another-tab' });
    expect(record('A')?.createdAt).toBeUndefined();
  });
});

describe('the next start', () => {
  it('resumes a session whose createdAt is the recorded one', async () => {
    seedA(STAMP);
    const t = openTab(storeA(), 'A');
    expect(await start(t, false)).toBe(true);
    expect(sid(t)).toBe('sA');
    expect(sessionCreates()).toEqual([]);
    expect(server.teardownCalls).toEqual([]);
  });

  it.each([
    ['other nanoseconds', OTHER],
    ['other seconds', { ...STAMP, seconds: STAMP.seconds + 1 }],
    ['none recorded (every record before v0.62.2)', null],
    ['an unreadable value', { seconds: '1790000000', nanoseconds: 123_456_000 }],
  ])('%s: the session is ended, not carried on with, and a new one starts', async (_label, recorded) => {
    seedA(recorded);
    const t = openTab(storeA(), 'A');
    expect(await start(t, true)).toBe(true);
    await pass(2000); // the Read Mode snapshot goes out
    expectFreshInsteadOf(t, 'sA');
    expect(server.snapshotWrites.map(w => w.sessionId)).toEqual([sid(t)]);
    expect(server.teardownCalls).toEqual(['sA']);
    expect(parked()).toEqual([]);
  });
});

describe('while a session is live', () => {
  async function live() {
    const t = openTab(storeA(), 'A');
    await start(t, true);
    await pass(2000);
    const s = sid(t)!;
    calls.log = []; server.snapshotWrites = [];
    return { t, s };
  }

  it('a doc with another createdAt ends it: no heartbeat, no snapshot, no record', async () => {
    const { t, s } = await live();
    server.sessions.get(s)!.createdAt = OTHER;
    server.failTeardown = true; // the doc stays, so a write to it would be seen
    await act(async () => { server.emit(s); });
    await flush();
    expect(t.result.current.ai.sessionState).toMatchObject({ sessionActive: false, sessionId: null, consentRead: false });
    await act(async () => { t.result.current.open('A'); document.dispatchEvent(new Event('visibilitychange')); });
    await pass(60_000);
    expect(carriedOn(s)).toEqual([]);
    expect(server.snapshotWrites).toEqual([]);
    expect(record('A')).toBeNull();
    expect(localStorage.getItem(SEQ + s)).toBeNull();
    expect(server.teardownCalls).toEqual([s]);
    expect(parked()).toEqual([s]);
  });

  it('control: the same createdAt leaves it live', async () => {
    const { t, s } = await live();
    await act(async () => { server.emit(s); });
    await pass(30_000);
    expect(sid(t)).toBe(s);
    expect(carriedOn(s)).toEqual(['updateDoc']);
  });

  it('a resumed session is held to its recorded createdAt too', async () => {
    const store = storeA();
    const s = await sessionLeftInA(store, false);
    const t = openTab(store, 'A');
    await start(t, false);
    expect(sid(t)).toBe(s);
    server.sessions.get(s)!.createdAt = OTHER;
    await act(async () => { server.emit(s); });
    await flush();
    expect(sid(t)).toBeNull();
    expect(server.teardownCalls).toEqual([s]);
  });
});

describe('a session that is not resumed is still ended', () => {
  it('its id is listed for the retry before its record goes, and leaves the list once ended', async () => {
    seedA(OTHER);
    endRefusedSession('A', 'sA');
    expect([record('A'), parked()]).toEqual([null, ['sA']]); // the server has not answered yet
    await flush();
    expect(server.teardownCalls).toEqual(['sA']);
    expect(parked()).toEqual([]);
  });

  /** A start that refuses sA while the server cannot be reached to end it. */
  async function refusedAndNotEnded() {
    seedA(OTHER);
    server.failTeardown = true;
    const store = storeA();
    const t = openTab(store, 'A');
    expect(await start(t, false)).toBe(true);
    const fresh = sid(t)!;
    t.unmount();
    expect(parked()).toEqual(['sA']);
    expect(server.sessions.has('sA')).toBe(true);
    server.teardownCalls = [];
    return { store, fresh };
  }

  it('after a failed end, the next start still does not resume it', async () => {
    const { store, fresh } = await refusedAndNotEnded();
    localStorage.removeItem('spert_ai_session:A');
    calls.log = [];
    const t = openTab(store, 'A');
    expect(await start(t, false)).toBe(true);
    expect([sid(t) === 'sA', sid(t) === fresh]).toEqual([false, false]);
    expect(carriedOn('sA')).toEqual([]);
  });

  it('after a failed end, sign-out ends it, with the recorded session', async () => {
    const { fresh } = await refusedAndNotEnded();
    server.failTeardown = false;
    expect(await endAiSessionForSignOut()).toEqual({ attempted: true, serverOk: true });
    expect([...server.teardownCalls].sort()).toEqual(['sA', fresh].sort());
    expect([...server.sessions.keys()]).toEqual([]);
    expect(parked()).toEqual([]);
  });

  it('a sign-out that cannot end it keeps it listed, and leaves the banner\'s id alone', async () => {
    localStorage.setItem('spert_ai_teardown_pending', 'sEarlier');
    localStorage.setItem('spert_ai_end_pending', JSON.stringify(['sA']));
    server.failTeardown = true;
    expect(await endAiSessionForSignOut()).toEqual({ attempted: true, serverOk: false });
    expect(parked()).toEqual(['sA']);
    expect(localStorage.getItem('spert_ai_teardown_pending')).toBe('sEarlier');
  });

  it('after a failed end, signing in ends it', async () => {
    await refusedAndNotEnded();
    server.failTeardown = false;
    endBrowserAiSessions();
    await flush();
    expect(server.teardownCalls).toContain('sA');
    expect(parked()).toEqual([]);
  });
});

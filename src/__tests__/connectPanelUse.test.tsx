// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

// v0.63.0: the Connect AI panel's line that says the code was used, its four buttons, the setup link, and Disconnect,
// which asks first. The words are William's (2026-12-22).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ConnectPanel from '../components/ConnectAI/ConnectPanel';
import type { AiSessionState } from '../hooks/useAiConnectivity';
import { req } from './testHelpers';

const code = vi.hoisted(() => ({ next: (() => Promise.resolve({ code: 'WORD-0384216791' })) as () => Promise<{ code: string }> }));
vi.mock('../lib/firebase', () => ({ functionsInstance: { __fns: true } }));
vi.mock('../lib/callables', () => ({ callGeneratePairingCode: () => code.next() }));

const base: AiSessionState = {
  sessionActive: true, aiConnected: false, consentRead: true, sessionId: 's1', boundProductId: 'p1', notice: null, codeUse: null,
};
const onClose = vi.fn();
const onDisconnect = vi.fn(async () => {});
const panel = (state: Partial<AiSessionState> = {}, open = true) => (
  <ConnectPanel open={open} onClose={() => onClose()} sessionState={{ ...base, ...state }}
    onChangePermissions={async () => true} onDisconnect={onDisconnect} />
);
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = (name: string) => screen.queryByRole('dialog', { name });
const QUESTION = 'End this AI session?';
const PANEL = 'AI session active';

beforeEach(() => {
  code.next = () => Promise.resolve({ code: 'WORD-0384216791' });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); delete (navigator as unknown as Record<string, unknown>).clipboard; });

describe('the line that says the code was used', () => {
  it('sits in an always-present status element directly under the status line', async () => {
    const r = render(panel());
    await settle();
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('');
    expect(status.previousElementSibling?.textContent).toBe('Waiting for AI…');
    r.rerender(panel({ aiConnected: true, codeUse: { at: null } }));
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe('An AI assistant has used your code. If you didn\'t give it the code, press Disconnect.');
    expect(status.previousElementSibling?.textContent).toBe('AI connected');
  });

  it('its space, two lines and the gap above them, is kept with and without it, so nothing in the panel moves', async () => {
    const r = render(panel());
    await settle();
    const status = screen.getByRole('status');
    // 48 px in all: an 8 px gap inside it and two lines of 20 px. jsdom has no layout, so the classes are what is held.
    for (const codeUse of [null, { at: null }, { at: new Date() }, { at: new Date(Date.now() - 86_400_000) }]) {
      r.rerender(panel({ codeUse }));
      expect(status.className.split(/\s+/)).toEqual(['min-h-12', 'pt-2']);
      expect(status.children).toHaveLength(codeUse ? 1 : 0);
      if (codeUse) expect(status.firstElementChild?.className, 'no margin of its own').not.toMatch(/(^| )-?m[tby]?-/);
    }
  });

  it('with a time, names it; yesterday\'s names the day', async () => {
    const now = new Date();
    const r = render(panel({ codeUse: { at: now } }));
    await settle();
    expect(screen.getByRole('status').textContent).toMatch(/^An AI assistant used your code at \d{1,2}:\d\d[ \u202f][AP]M\. /);
    r.rerender(panel({ codeUse: { at: new Date(now.getTime() - 86_400_000) } }));
    expect(screen.getByRole('status').textContent).toMatch(/^An AI assistant used your code on [A-Z][a-z]{2} \d{1,2} at /);
  });
});

describe('the buttons', () => {
  it.each([['Copy code', 'WORD-0384216791'], ['Copy prompt for your AI', 'MY PAIRING CODE IS: WORD-0384216791']])('"%s" copies, says "Copied", and keeps its width', async (name, copied) => {
    render(panel());
    await settle();
    const b = button(name);
    const cls = b.className;
    expect(cls).toMatch(/(^| )w-\d+( |$)/);
    fireEvent.click(b);
    await waitFor(() => expect(b.textContent).toBe('Copied'));
    expect(vi.mocked(navigator.clipboard.writeText).mock.calls[0]?.[0]).toContain(copied);
    expect(b.className).toBe(cls);
  });

  it('all four at 14 px: the prompt solid blue, the others outlined, Disconnect in red', async () => {
    render(panel());
    await settle();
    const cls = (name: string) => button(name).className.split(/\s+/);
    for (const n of ['Copy code', 'Copy prompt for your AI', 'Disconnect', 'Done']) expect(cls(n), n).toEqual(expect.arrayContaining(['text-sm', 'border', 'rounded']));
    expect(cls('Copy prompt for your AI')).toEqual(expect.arrayContaining(['bg-blue-600', 'text-white']));
    for (const n of ['Copy code', 'Disconnect', 'Done']) expect(cls(n).filter(c => c.startsWith('bg-')), n).toEqual([]);
    expect(cls('Disconnect')).toEqual(expect.arrayContaining(['text-red-600', 'dark:text-red-400']));
    const row = req(button('Disconnect').parentElement, 'the bottom row');
    expect([...row.children].map(c => c.textContent)).toEqual(['Disconnect', 'Done']);
  });

  it('Done closes the panel and ends nothing', async () => {
    render(panel());
    await settle();
    fireEvent.click(button('Done'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDisconnect).not.toHaveBeenCalled();
  });
});

describe('the line above the pairing prompt', () => {
  it('says what the AI should do, and promises nothing for it', async () => {
    render(panel());
    await settle();
    const line = screen.getByText(/^Paste this into your AI chatbot\./);
    expect(line.textContent).toBe('Paste this into your AI chatbot. It should ask you what to build.');
  });
});

describe('the setup link', () => {
  const states: Array<[string, () => Promise<{ code: string }>, string]> = [
    ['with a code', () => Promise.resolve({ code: 'WORD-0384216791' }), 'Valid 15 min · refreshes automatically'],
    ['while the code loads', () => new Promise(() => {}), 'Generating code…'],
    ['when the code fails', () => Promise.reject(new Error('no code')), 'Valid 15 min · refreshes automatically'],
  ];
  it.each(states)('%s: directly under the code\'s small print, opening in a new tab', async (_, next, smallPrint) => {
    code.next = next;
    render(panel());
    await settle();
    const link = screen.getByRole('link', { name: 'Connect AI setup page (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://spertsuite.com/help/connect-ai');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    const line = req(link.closest('p'), 'its line');
    expect(line.textContent).toBe('First time with this AI? See the Connect AI setup page ↗ (opens in a new tab)');
    expect(line.previousElementSibling?.textContent).toBe(smallPrint);
    expect(within(link).getByText('↗').className).toBe('whitespace-nowrap');
  });
});

describe('Disconnect asks first', () => {
  async function ask() {
    const r = render(panel());
    await settle();
    button('Disconnect').focus();
    fireEvent.click(button('Disconnect'));
    return { r, question: req(dialog(QUESTION), 'the question') };
  }

  it('one press ends nothing: it asks, in William\'s words, and focus is on the question', async () => {
    const { question } = await ask();
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(question.textContent).toContain('The AI will no longer be able to change this product. To use an AI again, press Connect AI to start a new session.');
    const buttons = within(question).getAllByRole('button').filter(b => b.getAttribute('aria-label') !== 'Close');
    expect(buttons.map(b => b.textContent)).toEqual(['Cancel', 'Disconnect']);
    expect(buttons[1]?.className).toContain('bg-red-600');
    expect(document.activeElement).toBe(question);
  });

  it('Cancel goes back to the panel, session and focus kept', async () => {
    const { question } = await ask();
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(dialog(QUESTION)).toBeNull();
    expect(dialog(PANEL)).not.toBeNull();
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Disconnect'));
  });

  it('Disconnect in the question ends the session once and closes the panel', async () => {
    const { question } = await ask();
    fireEvent.click(within(question).getByRole('button', { name: 'Disconnect' }));
    await settle();
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape closes the question alone; the next one closes the panel', async () => {
    await ask();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dialog(QUESTION)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<AiSessionState>, boolean]>([
    ['the panel closed under it', {}, false],
    ['the session ended under it', { sessionActive: false, sessionId: null }, true],
  ])('%s: the question goes too, and does not come back with the next panel', async (_, state, open) => {
    const { r } = await ask();
    r.rerender(panel(state, open));
    expect(screen.queryAllByRole('dialog')).toEqual([]);
    r.rerender(panel({ sessionId: 's2' }));
    await settle();
    expect(dialog(PANEL)).not.toBeNull();
    expect(dialog(QUESTION)).toBeNull();
  });
});

// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * v0.63.1: the Terms line in the Connect AI consent dialog. The words are William's; the whole dialog is written out so
 * that a change to any of it shows here. The version strings and addresses are written out too, not imported.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ConsentModal from '../components/ConnectAI/ConsentModal';
import { AI_CONSENT_VERSION } from '../lib/aiConstants';
import { req } from './testHelpers';

afterEach(cleanup);

const open = () => render(<ConsentModal open onClose={vi.fn()} onConnect={vi.fn(() => Promise.resolve(true))} />);
const SENTENCE = 'By pressing Connect, you agree to the Terms of Service ↗ (opens in a new tab).';
const termsLink = () => screen.getByRole('link', { name: /^Terms of Service/ });
const termsLine = () => req(termsLink().closest('p'), 'the Terms line');

describe('the Connect AI consent dialog, whole', () => {
  it('says exactly these words, in this order', () => {
    open();
    const terms = termsLine();
    const body = req(terms.parentElement, 'the dialog body');
    expect(screen.getByRole('heading', { name: 'Connect an AI assistant' })).toBeTruthy();
    expect([...body.children].map(e => e.textContent)).toEqual([
      'Connecting lets your AI chatbot build a story map in this product. You stay in control: you choose what it can access, and you can disconnect at any time.',
      'Write Mode (required)The AI can create themes, backbones, and rib items in this product.'
        + 'Read Mode (optional)Let the AI read your current story map so it can suggest changes in context.',
      SENTENCE,
      'AI privacy noticeCancelConnect',
    ]);
  });
});

describe('the Connect AI consent dialog names the Terms of Service', () => {
  it('says "By pressing Connect, you agree to the Terms of Service.", directly above the bottom row', () => {
    open();
    expect(termsLine().textContent).toBe(SENTENCE);
    const row = req(termsLine().nextElementSibling, 'the bottom row');
    expect([...row.querySelectorAll('a, button')].map(e => e.textContent)).toEqual(['AI privacy notice', 'Cancel', 'Connect']);
    expect(row.nextElementSibling).toBeNull();
  });

  it('"Terms of Service" opens https://spertsuite.com/TOS.pdf in a new tab, and says so to a screen reader', () => {
    open();
    // jsdom's name drops the space before "(opens"; a browser keeps it. The sentence above pins the text itself.
    const link = screen.getByRole('link', { name: /^Terms of Service ?\(opens in a new tab\)$/ });
    expect(link.getAttribute('href')).toBe('https://spertsuite.com/TOS.pdf');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // No space of its own before the full stop: the hidden words are out of the line, so it would show.
    expect(link.nextSibling?.textContent).toBe('.');
    expect([...link.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent)).toEqual(['Terms of ']);
  });

  it('the consent version moved with it, from 1 to 2', () => {
    expect(AI_CONSENT_VERSION).toBe(2);
  });
});

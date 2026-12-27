// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/** v0.63.1: the hint in Settings, Export Attribution, Identifier. The words are William's (LEGAL26, "hint: team"). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

const driver = vi.hoisted(() => ({ loadPreferences: () => Promise.resolve({}), writePreferences: () => {} }));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => ({ driver }) }));

import AppSettingsModal from '../components/settings/AppSettingsModal';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the export Identifier hint', () => {
  it('reads "e.g., team name", and suggests no student ID or email', async () => {
    await act(async () => { render(<AppSettingsModal open onClose={() => {}} />); });
    expect(screen.getByRole('textbox', { name: 'Identifier' }).getAttribute('placeholder')).toBe('e.g., team name');
    for (const box of screen.getAllByRole('textbox')) {
      expect(box.getAttribute('placeholder')).not.toMatch(/student|email/i);
    }
  });
});

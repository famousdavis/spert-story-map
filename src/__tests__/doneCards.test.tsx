// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import StoryMapView from '../pages/StoryMapView';
import SizingView from '../pages/SizingView';
import type { ProgressEntry, ReleaseAllocation, RibItem } from '../types';
import { mountHosted } from './fixtures/productHost';
import { entry, makeProduct, makeRib } from './fixtures/progressIntegrity';

/**
 * A finished card is gray on the Map and Sizing boards, driven through the real pages,
 * because each page is what hands the layout its sprints.
 *
 * Map: per card. A split rib's finished release is gray while its other release is not.
 * Sizing: per rib, one card per rib, gray only at 100% overall.
 * Both: as of the latest sprint; done wins over a chosen card colour.
 *
 * Every "done" assertion sits beside a "not done" one on the same board, so a test
 * cannot pass by every card turning gray, or none.
 */

vi.mock('../lib/StorageProvider', () => ({ useStorage: () => ({ driver: null, mode: 'local', storageReady: true }) }));

afterEach(cleanup);

beforeAll(() => {
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

const on = (releaseId: string, percentage = 100): ReleaseAllocation => ({ releaseId, percentage });
const rib = (id: string, allocations: ReleaseAllocation[], history: ProgressEntry[], extra: Partial<RibItem> = {}): RibItem =>
  ({ ...makeRib(id, allocations, history), ...extra });

const DONE = 'bg-gray-200';
const DONE_DARK = 'dark:bg-gray-950';

/** The Map card for a rib in a release; '' is the unassigned lane. */
const mapCard = (ribId: string, releaseId: string) => {
  const el = document.querySelector(`[data-rib-id="${ribId}"][data-release-id="${releaseId}"]`);
  if (!el) throw new Error(`no Map card for ${ribId} in ${releaseId || 'Unassigned'}`);
  return el as HTMLElement;
};
const sizingCard = (ribId: string) => {
  const el = document.querySelector(`[data-rib-id="${ribId}"]`);
  if (!el) throw new Error(`no Sizing card for ${ribId}`);
  return el as HTMLElement;
};
const saysDone = (card: HTMLElement) => card.querySelector('.sr-only')?.textContent === 'Done';

describe('the Map', () => {
  it('grays a card at 100% in the latest sprint, with a check a screen reader hears, and leaves an 80% card white', () => {
    mountHosted(StoryMapView, makeProduct([
      rib('done', [on('R1')], [entry('S3', 'R1', 100)]),
      rib('open', [on('R1')], [entry('S3', 'R1', 80)]),
    ]));
    const done = mapCard('done', 'R1');
    expect(done.classList.contains(DONE)).toBe(true);
    expect(done.classList.contains(DONE_DARK)).toBe(true);
    expect(saysDone(done)).toBe(true);
    expect(done.querySelector('[title="Done: complete for this release"]')?.textContent).toContain('✓');

    const open = mapCard('open', 'R1');
    expect(open.classList.contains('bg-white')).toBe(true);
    expect(open.classList.contains(DONE)).toBe(false);
    expect(saysDone(open)).toBe(false);
  });

  it('decides per card: a split rib\'s finished release is gray and its other release is not', () => {
    mountHosted(StoryMapView, makeProduct([
      rib('r', [on('R1', 50), on('R2', 50)], [entry('S3', 'R1', 50), entry('S3', 'R2', 10)]),
    ]));
    expect(mapCard('r', 'R1').classList.contains(DONE)).toBe(true);
    expect(mapCard('r', 'R2').classList.contains(DONE)).toBe(false);
  });

  it('reads the latest sprint: 100% carried forward is done, 100% followed by a lower figure is not', () => {
    mountHosted(StoryMapView, makeProduct([
      rib('carried', [on('R1')], [entry('S1', 'R1', 100)]),
      rib('dropped', [on('R1')], [entry('S2', 'R1', 100), entry('S3', 'R1', 60)]),
    ]));
    expect(mapCard('carried', 'R1').classList.contains(DONE)).toBe(true);
    expect(mapCard('dropped', 'R1').classList.contains(DONE)).toBe(false);
  });

  it('lets done win over a card colour, and keeps the colour on a card that is not done', () => {
    mountHosted(StoryMapView, makeProduct([
      rib('done', [on('R1')], [entry('S3', 'R1', 100)], { cardColor: 'rose' }),
      rib('open', [on('R1')], [entry('S3', 'R1', 40)], { cardColor: 'rose' }),
    ]));
    expect(mapCard('done', 'R1').classList.contains(DONE)).toBe(true);
    expect(mapCard('done', 'R1').classList.contains('bg-rose-200')).toBe(false);
    expect(mapCard('open', 'R1').classList.contains('bg-rose-200')).toBe(true);
  });

  it('never grays an unassigned card, even one holding a 100% record from a release it left', () => {
    mountHosted(StoryMapView, makeProduct([
      rib('left', [], [entry('S3', 'R1', 100)]),
      rib('done', [on('R1')], [entry('S3', 'R1', 100)]),
    ]));
    expect(mapCard('left', '').classList.contains(DONE)).toBe(false);
    expect(mapCard('done', 'R1').classList.contains(DONE)).toBe(true);
  });

  it('turns gray when progress arrives from outside the page', () => {
    const hosted = mountHosted(StoryMapView, makeProduct([rib('r', [on('R1')], [entry('S3', 'R1', 90)])]));
    expect(mapCard('r', 'R1').classList.contains(DONE)).toBe(false);
    hosted.replace(prev => makeProduct([rib('r', [on('R1')], [entry('S3', 'R1', 100)])], prev.releaseCardOrder));
    expect(mapCard('r', 'R1').classList.contains(DONE)).toBe(true);
  });
});

describe('Sizing', () => {
  it('grays a finished rib and leaves an in-progress locked rib and an unstarted rib white', () => {
    mountHosted(SizingView, makeProduct([
      rib('done', [on('R1')], [entry('S3', 'R1', 100)]),
      rib('started', [on('R1')], [entry('S3', 'R1', 30)]),
      rib('fresh', [on('R1')], []),
    ]));
    const done = sizingCard('done');
    expect(done.classList.contains(DONE)).toBe(true);
    expect(done.classList.contains(DONE_DARK)).toBe(true);
    expect(done.textContent).toContain('✓');

    for (const id of ['started', 'fresh']) {
      const card = sizingCard(id);
      expect(card.classList.contains('bg-white')).toBe(true);
      expect(card.classList.contains(DONE)).toBe(false);
    }
    expect(sizingCard('started').textContent).toContain('30%');
  });

  it('decides per rib: a split rib with only one release finished is not gray', () => {
    mountHosted(SizingView, makeProduct([
      rib('half', [on('R1', 50), on('R2', 50)], [entry('S3', 'R1', 50)]),
      rib('whole', [on('R1', 50), on('R2', 50)], [entry('S3', 'R1', 50), entry('S3', 'R2', 50)]),
    ]));
    expect(sizingCard('half').classList.contains(DONE)).toBe(false);
    expect(sizingCard('whole').classList.contains(DONE)).toBe(true);
  });

  it('lets done win over a card colour, and keeps the colour on a card that is not done', () => {
    mountHosted(SizingView, makeProduct([
      rib('done', [on('R1')], [entry('S3', 'R1', 100)], { cardColor: 'sky' }),
      rib('open', [on('R1')], [entry('S3', 'R1', 40)], { cardColor: 'sky' }),
    ]));
    expect(sizingCard('done').classList.contains(DONE)).toBe(true);
    expect(sizingCard('done').classList.contains('bg-sky-200')).toBe(false);
    expect(sizingCard('open').classList.contains('bg-sky-200')).toBe(true);
  });
});

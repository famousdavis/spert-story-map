// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// @vitest-environment jsdom

/**
 * The Projects dashboard (v0.55.0) through the real page on the real local driver, or, where an
 * item needs roles, the driver's cloud shape: the header, the grid's class pairs, each tile line
 * and its branches, the open, the names, and who may Edit, Delete and Share.
 *
 * ⚠️ jsdom applies no CSS. These tests pin the CLASS PAIRS a look depends on (a group and the
 * classes that read it, a container and the queries that need it); whether they render is the
 * release's browser check.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const storage = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const auth = vi.hoisted(() => ({ value: { user: null } as { user: { uid: string } | null } }));
vi.mock('../lib/StorageProvider', () => ({ useStorage: () => storage.value }));
vi.mock('../lib/AuthProvider', () => ({ useAuth: () => auth.value }));

import { createLocalStorageDriver } from '../lib/storageDriver';
import { flushPendingSaves } from '../lib/storage';
import { resetLocalCaution } from '../lib/localCaution';
import { resetGestureGuard } from '../lib/gestureGuard';
import { req } from './testHelpers';
import {
  describedText, installPageEnv, makeProject, renderPage, seedLocal, tileLines, tiles,
} from './fixtures/projectsPage';
import type { Product, StorageDriver } from '../types';

const driver = createLocalStorageDriver();

const OWNER_ONLY = "Only the owner can delete it. To remove it from your list, ask the owner to stop sharing it with you.";
const VIEW_ONLY = 'View only — this product is shared with you as a viewer.';

beforeEach(() => {
  localStorage.clear();
  resetLocalCaution();
  auth.value = { user: null };
  storage.value = { driver, mode: 'local', storageReady: true };
  installPageEnv(vi);
});

afterEach(() => {
  cleanup();
  resetGestureGuard();
  flushPendingSaves();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

async function showProjects(products: Product[]) {
  seedLocal(products);
  renderPage();
  await screen.findByRole('list', { name: 'Products' });
  return tiles();
}

/** The cloud shape: the local driver's reads, as a signed-in member sees them. */
function cloudAs(uid: string, products: Product[]) {
  const cloud: StorageDriver = { ...driver, loadProductIndex: () => Promise.resolve(products) };
  storage.value = { driver: cloud, mode: 'cloud', storageReady: true };
  auth.value = { user: { uid } };
}

describe('the header and the page', () => {
  it('is a header over a main: the title in three runs, the tagline without the storage sentence', async () => {
    await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const header = req(document.querySelector('header'), 'header');
    // v0.57.0 (FRAME26): the title is the frame's brand title, not a heading; the page's h1 is in main.
    const title = req(header.querySelector('[data-sf="title"]'), 'title');
    expect(within(header).queryByRole('heading')).toBeNull();
    // v0.56.4 (HDR26): the space before "Story Map" is the title's own text, not the start of a span.
    expect([...title.querySelectorAll('span')].map(s => s.textContent)).toEqual(['SPERT', '®', 'Story Map']);
    expect(title.textContent).toBe('SPERT® Story Map');
    expect(req(header.querySelector('p'), 'tagline').textContent).toBe('Plan and track agile product releases');
    expect(document.body.textContent).not.toMatch(/Data is stored (locally|in your cloud)/);
    const main = req(document.querySelector('main'), 'main');
    expect(within(main).getByRole('heading', { level: 1, name: 'Products' })).toBeTruthy();
    expect(within(main).getByRole('list', { name: 'Products' })).toBeTruthy();
  });

  it('keeps the brand\'s link home, Settings, About and the theme button (in the frame since v0.57.0)', async () => {
    seedLocal([]);
    renderPage();
    await screen.findByRole('heading', { name: 'Welcome to SPERT® Story Map' });
    const header = req(document.querySelector('header'), 'header');
    expect(within(header).getByRole('link', { name: 'SPERT® Story Map' }).getAttribute('href')).toBe('/');
    expect(within(header).getByRole('button', { name: /^(Light mode|Dark mode|System default)$/ })).toBeTruthy();
    const nav = req(document.querySelector('nav'), 'nav');
    expect(within(nav).getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: 'About' })).toBeTruthy();
  });
});

describe('the grid: the class pairs a look depends on', () => {
  it('the grid is the frame\'s `.sf-tiles` (v0.57.0): its columns and gaps are the stylesheet\'s, with no container queries', async () => {
    await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const grid = screen.getByRole('list', { name: 'Products' });
    expect(classes(grid)).toEqual(['sf-tiles']);
    expect(grid.getAttribute('data-sf')).toBe('tiles');
    expect(classes(grid.parentElement)).not.toContain('@container');
  });

  it('the revealed row shows on tile hover, on focus inside the tile, and always without hover, and the tile root is the group it reads', async () => {
    const [tile] = await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const t = req(tile, 'tile');
    expect(classes(t)).toContain('group/tile');
    const row = req(within(t).getByRole('button', { name: 'Export Alpha' }).parentElement, 'revealed row');
    expect(classes(row)).toEqual(expect.arrayContaining([
      'opacity-0', 'group-hover/tile:opacity-100', 'group-focus-within/tile:opacity-100', '[@media(hover:none)]:opacity-100',
    ]));
  });

  it('the open button\'s ::after covers the tile (the root is relative), and the grip, Delete and the revealed row sit above it', async () => {
    const [tile] = await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const t = req(tile, 'tile');
    expect(classes(t)).toContain('relative');
    const open = within(t).getByRole('button', { name: 'Open Structure for Alpha' });
    expect(classes(open)).toEqual(expect.arrayContaining(['after:absolute', 'after:inset-0', "after:content-['']", 'focus-visible:outline-hidden']));
    expect(classes(open)).not.toContain('focus-visible:outline-none');
    const grip = req(t.querySelector('[draggable="true"]'), 'grip');
    const del = req(within(t).getByRole('button', { name: 'Delete Alpha' }).parentElement, 'delete holder');
    const row = req(within(t).getByRole('button', { name: 'Export Alpha' }).parentElement, 'revealed row');
    for (const el of [grip, del, row]) expect(classes(el)).toEqual(expect.arrayContaining(['relative', 'z-[1]']));
  });

  it('no copied class names a colour Story Map\'s theme lacks', async () => {
    await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const all = [...document.querySelectorAll('[class]')].flatMap(el => classes(el));
    expect(all.filter(c => /(^|:)(bg|border|text|from|to|accent)-(spert-|card$|border$)/.test(c))).toEqual([]);
  });

  it('only the grip is draggable: the tile root carries no drag and no click handler of its own', async () => {
    const [tile] = await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const t = req(tile, 'tile');
    expect([...t.querySelectorAll('[draggable="true"]')]).toHaveLength(1);
    expect(t.getAttribute('draggable')).toBeNull();
    expect(req(t.querySelector('[draggable="true"]'), 'grip').getAttribute('title')).toBe('Drag to reorder');
  });
});

describe('a tile\'s lines', () => {
  const linesOf = async (spec: Parameters<typeof makeProject>[0]) => {
    const [tile] = await showProjects([makeProject(spec)]);
    return tileLines(req(tile, 'tile'));
  };

  it('no items, no releases, no sprints', async () => {
    expect(await linesOf({ id: 'p', name: 'Empty' })).toEqual(['No items yet', 'No releases or sprints yet']);
  });

  it('one item: singular, its points, a whole percent; one release, no sprints', async () => {
    expect(await linesOf({ id: 'p', name: 'One', items: 1 })).toEqual(['1 item · 20 pts · 0% complete', '1 release · no sprints yet']);
  });

  it('several items; several releases and sprints', async () => {
    expect(await linesOf({ id: 'p', name: 'Many', items: 3, releases: 2, sprints: 3 }))
      .toEqual(['3 items · 60 pts · 0% complete', '2 releases · 3 sprints']);
  });

  it('no releases, one sprint', async () => {
    expect(await linesOf({ id: 'p', name: 'S', sprints: 1 })).toEqual(['No items yet', 'No releases yet · 1 sprint']);
  });

  it('the percent is a whole number', async () => {
    const p = makeProject({ id: 'p', name: 'Pct', items: 3, sprints: 1 });
    const rib0 = req(p.themes[0]?.backboneItems[0]?.ribItems[0], 'rib');
    rib0.progressHistory = [{ sprintId: 'p-S1', releaseId: 'p-R1', percentComplete: 50 }];
    const [tile] = await showProjects([p]);
    // 20 of 60 points at 50% = 10 of 60 = 16.67%.
    expect(tileLines(req(tile, 'tile'))[0]).toBe('3 items · 60 pts · 17% complete');
  });

  it('a warning line only when something needs attention: unsized, singular', async () => {
    expect(await linesOf({ id: 'p', name: 'U', items: 2, unsizedItems: 1 }))
      .toEqual(['2 items · 20 pts · 0% complete', '1 release · no sprints yet', '⚠ 1 item unsized']);
  });

  it('unsized, plural', async () => {
    expect((await linesOf({ id: 'p', name: 'U', items: 3, unsizedItems: 2 }))[2]).toBe('⚠ 2 items unsized');
  });

  it('progress not counting, alone, with Insights\' words and count', async () => {
    expect((await linesOf({ id: 'p', name: 'X', stranded: 2 }))).toEqual([
      '2 items · 40 pts · 0% complete', '2 releases · 1 sprint', '⚠ Progress not counting: 2',
    ]);
  });

  it('both, joined by a middle dot; the ⚠ hidden from assistive tech', async () => {
    const [tile] = await showProjects([makeProject({ id: 'p', name: 'B', items: 4, unsizedItems: 4, stranded: 2 })]);
    const t = req(tile, 'tile');
    expect(tileLines(t)[2]).toBe('⚠ 4 items unsized · Progress not counting: 2');
    const warn = [...t.querySelectorAll('p')][2]!;
    expect(warn.querySelector('[aria-hidden="true"]')?.textContent).toBe('⚠ ');
    expect(classes(warn)).toEqual(expect.arrayContaining(['text-[#b45309]', 'dark:text-[#fbbf24]']));
    expect(classes(warn)).not.toContain('text-[#666]');
  });

  it('no updated date, in any form', async () => {
    const lines = await linesOf({ id: 'p', name: 'D', items: 1 });
    expect(lines.join(' ')).not.toMatch(/Updated|\d{1,2}\/\d{1,2}\/\d{4}/);
  });

  it('the open button is described by the lines, through ids that hold no project id', async () => {
    const [tile] = await showProjects([makeProject({ id: 'id with "quote"', name: 'Q', items: 2, unsizedItems: 1 })]);
    const open = within(req(tile, 'tile')).getByRole('button', { name: 'Open Structure for Q' });
    expect(describedText(open)).toBe('2 items · 20 pts · 0% complete | 1 release · no sprints yet | ⚠ 1 item unsized');
    expect(open.getAttribute('aria-describedby')).not.toMatch(/quote/);
  });
});

describe('the open', () => {
  it('a click on the open button renders Structure with no timer advanced', async () => {
    await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Open Structure for Alpha' }), { detail: 1 });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText('Structure page')).not.toBeNull();
  });

  it('neither the tile nor its name has a double-click handler: a dblclick alone opens nothing', async () => {
    const [tile] = await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const t = req(tile, 'tile');
    fireEvent.dblClick(within(t).getByRole('button', { name: 'Open Structure for Alpha' }));
    fireEvent.dblClick(t);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('input')).toBe(document.querySelector('input[type="file"]'));
    expect(screen.queryByText('Structure page')).toBeNull();
  });

  it.each(['Delete', 'Export', 'Edit', 'Clone'])('a click on %s does not open the project (no click handler on the tile root)', async (label) => {
    vi.spyOn(driver, 'loadProduct').mockResolvedValue(null);
    const [tile] = await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    const list = screen.getByRole('list', { name: 'Products' });
    fireEvent.click(within(req(tile, 'tile')).getByRole('button', { name: `${label} Alpha` }), { detail: 1 });
    await act(async () => { await Promise.resolve(); });
    // The same list, never unmounted: with the project stubbed out, a navigation would come
    // straight back home (local mode does), so "the list is there" alone cannot tell.
    expect(list.isConnected).toBe(true);
    expect(screen.queryByText('Structure page')).toBeNull();
  });

  it('a double-click on the name opens no text field on the list', async () => {
    await showProjects([makeProject({ id: 'p1', name: 'Alpha' })]);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Open Structure for Alpha' }));
    expect(document.querySelector('input[name="projectName"]')).toBeNull();
  });
});

describe('names and titles (O14)', () => {
  it('each control names its product; each title names the action', async () => {
    cloudAs('me', [makeProject({ id: 'p1', name: 'Alpha', owner: 'me', members: { me: 'owner' } })]);
    renderPage();
    const tile = req((await screen.findAllByRole('listitem'))[0], 'tile');
    const named = [...tile.querySelectorAll('button')].map(b => [b.getAttribute('aria-label'), b.getAttribute('title')]);
    expect(named).toEqual([
      ['Open Structure for Alpha', 'Open Structure'],
      ['Delete Alpha', 'Delete product'],
      ['Share Alpha', 'Share product'],
      ['Export Alpha', 'Export product'],
      ['Edit Alpha', 'Edit product'],
      ['Clone Alpha', 'Clone product'],
      // v0.56.0: Archive and Tile color, on every tile for every role.
      ['Archive Alpha', 'Archive product'],
      ['Tile color for Alpha: No color', 'Tile color'],
    ]);
  });

  it('a shared project\'s open button says so, and shows the badge', async () => {
    cloudAs('me', [makeProject({ id: 'p1', name: 'Alpha', owner: 'them', members: { them: 'owner', me: 'editor' } })]);
    renderPage();
    const tile = req((await screen.findAllByRole('listitem'))[0], 'tile');
    expect(within(tile).getByRole('button', { name: 'Open Structure for Alpha (Shared)' })).toBeTruthy();
    expect(within(tile).getByText('Shared')).toBeTruthy();
  });
});

describe('who may Edit, Delete, Leave and Share (R6, R13, R21, O17; Leave v0.60.4)', () => {
  /** The tile's first row: grip, name, badges, and Delete's slot. */
  const nameRow = (tile: HTMLElement) => req(tile.querySelector('h3')?.parentElement, 'name row');
  /** The control in Delete's slot: the name row's last element. */
  const slotButtons = (tile: HTMLElement) => Array.from(req(nameRow(tile).lastElementChild, 'slot').querySelectorAll('button'));

  const tileFor = async (p: Product) => {
    cloudAs('me', [p]);
    renderPage();
    return req((await screen.findAllByRole('listitem'))[0], 'tile');
  };

  const controls = async (role: 'owner' | 'editor' | 'viewer' | 'none') => {
    const members: Record<string, 'owner' | 'editor' | 'viewer'> = { boss: 'owner' };
    if (role !== 'none') members.me = role;
    const tile = await tileFor(makeProject({ id: 'p1', name: 'Alpha', owner: role === 'owner' ? 'me' : 'boss', members }));
    const del = within(tile).queryByRole('button', { name: 'Delete Alpha' }) as HTMLButtonElement | null;
    const leave = within(tile).queryByRole('button', { name: 'Leave Alpha' }) as HTMLButtonElement | null;
    const edit = within(tile).getByRole('button', { name: 'Edit Alpha' }) as HTMLButtonElement;
    const share = within(tile).queryByRole('button', { name: 'Share Alpha' });
    return { tile, del, leave, edit, share };
  };

  /** A member tile: Leave alone in Delete's slot, offered, titled "Leave product"; no Delete anywhere on the tile. */
  const expectLeaveInSlot = (tile: HTMLElement, name: string) => {
    const leave = within(tile).getByRole('button', { name: `Leave ${name}` }) as HTMLButtonElement;
    expect(slotButtons(tile)).toEqual([leave]);
    expect(leave.disabled).toBe(false);
    expect(leave.getAttribute('title')).toBe('Leave product');
    expect(within(tile).queryByRole('button', { name: `Delete ${name}` })).toBeNull();
  };

  it('owner: Delete in its slot, Edit and Share, and no Leave', async () => {
    const { tile, del, leave, edit, share } = await controls('owner');
    expect([req(del, 'Delete').disabled, edit.disabled, share !== null, leave]).toEqual([false, false, true, null]);
    expect(slotButtons(tile)).toEqual([del]);
    expect(req(del, 'Delete').getAttribute('aria-describedby')).toBeNull();
  });

  it('editor: Leave in Delete\'s slot and no Delete; Edit offered; no Share', async () => {
    const { tile, edit, share } = await controls('editor');
    expectLeaveInSlot(tile, 'Alpha');
    expect([edit.disabled, share]).toEqual([false, null]);
  });

  it('viewer: Leave in Delete\'s slot and no Delete; Edit disabled with its reason; no Share', async () => {
    const { tile, edit, share } = await controls('viewer');
    expectLeaveInSlot(tile, 'Alpha');
    expect([edit.disabled, share]).toEqual([true, null]);
    expect(edit.getAttribute('title')).toBe(VIEW_ONLY);
    expect(describedText(edit)).toBe(VIEW_ONLY);
  });

  it('the role is the members map\'s, not the owner field\'s: no owner field, a viewer entry, a viewer\'s tile, with Leave', async () => {
    const p = makeProject({ id: 'p1', name: 'Alpha', members: { me: 'viewer' } });
    p._owner = null;
    const tile = await tileFor(p);
    // A held product (owner field null): isShared is false, so no "Shared" badge, but the person is a member and not the owner.
    expectLeaveInSlot(tile, 'Alpha');
    expect((within(tile).getByRole('button', { name: 'Edit Alpha' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(tile).queryByRole('button', { name: 'Share Alpha' })).toBeNull();
  });

  it('the role \'owner\' without the owner field: Leave, not a Delete the server refuses (5b)', async () => {
    const tile = await tileFor(makeProject({ id: 'p1', name: 'Alpha', owner: 'boss', members: { boss: 'owner', me: 'owner' } }));
    expectLeaveInSlot(tile, 'Alpha');
  });

  it('a role the members map does not give: fails closed, as a viewer, with the disabled Delete and no Leave', async () => {
    const { del, leave, edit, share } = await controls('none');
    expect([req(del, 'Delete').disabled, edit.disabled, share, leave]).toEqual([true, true, null, null]);
    expect(req(del, 'Delete').getAttribute('title')).toBe(OWNER_ONLY);
    expect(describedText(req(del, 'Delete'))).toBe(OWNER_ONLY);
  });

  it('local mode: the owner of every project, Delete in its slot, no Leave and no Share', async () => {
    const [tile] = await showProjects([makeProject({ id: 'p1', name: 'Alpha', owner: 'boss', members: { me: 'editor' } })]);
    const t = req(tile, 'tile');
    const del = within(t).getByRole('button', { name: 'Delete Alpha' }) as HTMLButtonElement;
    expect(del.disabled).toBe(false);
    expect(slotButtons(t)).toEqual([del]);
    expect(within(t).queryByRole('button', { name: 'Leave Alpha' })).toBeNull();
    expect((within(t).getByRole('button', { name: 'Edit Alpha' }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(t).queryByRole('button', { name: 'Share Alpha' })).toBeNull();
  });

  it('Leave\'s glyph: the suite\'s door and arrow, three elements, at Delete\'s size and stroke', async () => {
    const { leave } = await controls('editor');
    const svg = req(req(leave, 'Leave').querySelector('svg'), 'svg');
    expect([svg.getAttribute('viewBox'), svg.getAttribute('fill'), svg.getAttribute('stroke'), svg.getAttribute('stroke-width'),
      svg.getAttribute('stroke-linecap'), svg.getAttribute('stroke-linejoin'), svg.getAttribute('width'), svg.getAttribute('aria-hidden')])
      .toEqual(['0 0 24 24', 'none', 'currentColor', '2.25', 'round', 'round', '18', 'true']);
    expect(Array.from(svg.children).map(el => el.outerHTML)).toEqual([
      '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>',
      '<polyline points="16 17 21 12 16 7"></polyline>',
      '<line x1="21" y1="12" x2="9" y2="12"></line>',
    ]);
    // Grey at rest and red on hover or focus, as Delete: the same classes as Delete's button.
    cleanup();
    const owner = await controls('owner');
    expect(req(leave, 'Leave').getAttribute('class')).toBe(req(owner.del, 'Delete').getAttribute('class'));
  });

  it('Export and Clone stay offered to a viewer', async () => {
    cloudAs('me', [makeProject({ id: 'p1', name: 'Alpha', owner: 'boss', members: { boss: 'owner', me: 'viewer' } })]);
    renderPage();
    const tile = req((await screen.findAllByRole('listitem'))[0], 'tile');
    expect((within(tile).getByRole('button', { name: 'Export Alpha' }) as HTMLButtonElement).disabled).toBe(false);
    expect((within(tile).getByRole('button', { name: 'Clone Alpha' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

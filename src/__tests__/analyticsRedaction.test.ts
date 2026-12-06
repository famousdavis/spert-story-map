// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { redactEvent, redactPath, redactUrl } from '../lib/analyticsRedaction';

// Privacy Policy 1.5 §2.8: page addresses reach Vercel "with any query string or project identifier removed".
const ORIGIN = 'https://storymap.spertsuite.com';
const ID = 'k3Jx9QwErTyUiOpAsDfG'; // the shape of a Firestore document id
const UUID = '6f1c2b9e-3d4a-4e8b-9c7d-0a1b2c3d4e5f'; // the shape of a local product id
const TAIL = '?invite=abc123&ref=x#main';

describe('analytics redaction: addresses that carry a product id', () => {
  const tabs = ['structure', 'releases', 'storymap', 'sizing', 'progress', 'insights', 'settings'];

  it.each(tabs)('/product/:id/%s keeps the tab, replaces the id, drops query and fragment', (tab) => {
    expect(redactUrl(`${ORIGIN}/product/${ID}/${tab}${TAIL}`)).toBe(`${ORIGIN}/product/[id]/${tab}`);
    expect(redactUrl(`${ORIGIN}/product/${UUID}/${tab}${TAIL}`)).toBe(`${ORIGIN}/product/[id]/${tab}`);
  });

  it('/product/:id (redirects to structure) replaces the id', () => {
    expect(redactUrl(`${ORIGIN}/product/${ID}${TAIL}`)).toBe(`${ORIGIN}/product/[id]`);
    expect(redactUrl(`${ORIGIN}/product/${ID}/${TAIL}`)).toBe(`${ORIGIN}/product/[id]`);
  });

  it('an unknown tab, or anything deeper, is replaced too (fails safe)', () => {
    expect(redactUrl(`${ORIGIN}/product/${ID}/${UUID}${TAIL}`)).toBe(`${ORIGIN}/product/[id]/[id]`);
    expect(redactUrl(`${ORIGIN}/product/${ID}/structure/${UUID}${TAIL}`)).toBe(`${ORIGIN}/product/[id]/structure/[id]`);
  });

  it('matches routes case-insensitively, as React Router does, and still replaces the id', () => {
    expect(redactUrl(`${ORIGIN}/Product/${ID}/StoryMap${TAIL}`)).toBe(`${ORIGIN}/product/[id]/storymap`);
  });

  it('a tab name in the id position is still treated as an id', () => {
    expect(redactPath('/product/structure/structure')).toBe('/product/[id]/structure');
  });
});

describe('analytics redaction: addresses with no id', () => {
  it('leaves the root unchanged, and drops its query (an invitation link lands here) and fragment', () => {
    expect(redactUrl(`${ORIGIN}/`)).toBe(`${ORIGIN}/`);
    expect(redactUrl(`${ORIGIN}/${TAIL}`)).toBe(`${ORIGIN}/`);
    expect(redactUrl(`${ORIGIN}/?invite=${ID}`)).toBe(`${ORIGIN}/`);
  });

  it.each(['/about', '/changelog'])('leaves %s unchanged, and drops its query and fragment', (path) => {
    expect(redactUrl(`${ORIGIN}${path}`)).toBe(`${ORIGIN}${path}`);
    expect(redactUrl(`${ORIGIN}${path}${TAIL}`)).toBe(`${ORIGIN}${path}`);
  });

  it('an address the route table does not know loses every segment (a 404 cannot leak an id)', () => {
    expect(redactUrl(`${ORIGIN}/${ID}${TAIL}`)).toBe(`${ORIGIN}/[id]`);
    expect(redactUrl(`${ORIGIN}/products/${ID}/structure${TAIL}`)).toBe(`${ORIGIN}/[id]/[id]/[id]`);
    expect(redactUrl(`${ORIGIN}/about/${ID}`)).toBe(`${ORIGIN}/[id]/[id]`);
  });

  it('drops credentials, and works on a relative address', () => {
    expect(redactUrl(`https://user:pw@storymap.spertsuite.com/about${TAIL}`)).toBe(`${ORIGIN}/about`);
    expect(redactUrl(`/product/${ID}/sizing${TAIL}`)).toBe(`${ORIGIN}/product/[id]/sizing`);
  });

  it('keeps the origin it was given (a preview deployment stays a preview)', () => {
    expect(redactUrl(`http://localhost:5173/product/${ID}/insights${TAIL}`)).toBe('http://localhost:5173/product/[id]/insights');
  });
});

describe('analytics redaction: the beforeSend hook', () => {
  it('redacts every event type and never returns null, so page views still count', () => {
    for (const type of ['pageview', 'event'] as const) {
      const out = redactEvent({ type, url: `${ORIGIN}/product/${ID}/progress${TAIL}` });
      expect(out).toEqual({ type, url: `${ORIGIN}/product/[id]/progress` });
    }
  });

  it('every fixed word in App.tsx is kept, so the allowlist and the route table agree', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    const paths = [...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(5); // must-find: the regex is reading the table
    for (const path of paths) {
      if (path === '*' || path === '/') continue;
      if (path.startsWith('/product/')) {
        expect(path).toBe('/product/:productId'); // a new id-bearing route needs a case above
        continue;
      }
      if (path.startsWith('/')) expect(redactPath(path)).toBe(path);
      else expect(redactPath(`/product/${ID}/${path}`)).toBe(`/product/[id]/${path}`);
    }
  });
});

describe('analytics redaction: wiring', () => {
  it('main.tsx mounts the redacting wrapper, never a bare <Analytics />', () => {
    const main = readFileSync('src/main.tsx', 'utf8');
    expect(main).toContain('<SiteAnalytics />');
    expect(main).not.toMatch(/<Analytics\b/);
    expect(readFileSync('src/App.tsx', 'utf8')).not.toMatch(/<(Site)?Analytics\b/);
  });

  it('the wrapper passes redactEvent as beforeSend', () => {
    const wrapper = readFileSync('src/components/SiteAnalytics.tsx', 'utf8');
    expect(wrapper).toContain('<Analytics beforeSend={redactEvent} />');
  });

  it('@vercel/analytics is imported nowhere but the wrapper', () => {
    // Matches a quoted module specifier (import, dynamic import, require), not a mention in a comment.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) files.push(p);
      }
    };
    walk('src');
    expect(files.length).toBeGreaterThan(50); // must-find: the walk is reading the tree
    const importers = files
      .filter((p) => !p.endsWith('analyticsRedaction.test.ts'))
      .filter((p) => /['"]@vercel\/analytics(\/[^'"]*)?['"]/.test(readFileSync(p, 'utf8')));
    expect(importers).toEqual([join('src', 'components', 'SiteAnalytics.tsx')]);
  });
});

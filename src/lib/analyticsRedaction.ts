// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Privacy Policy 1.5 §2.8: page addresses reach Vercel Web Analytics "with any query string or project identifier
 * removed". Vercel sends the full address by default, so every event passes through `redactEvent` first
 * (mounted by `components/SiteAnalytics.tsx`, the only file that imports `@vercel/analytics`).
 *
 * The path is rebuilt from an allowlist of the route table in `App.tsx`: a segment is kept only where that table
 * has a fixed word, and every other segment becomes `[id]`. So an address the table does not know (a 404, a
 * mistyped link) loses every segment rather than leaking one. The query string and the fragment are always
 * dropped; this app routes by path, never by hash (the only fragment is the `#main` skip link).
 *
 * If a route is added to `App.tsx`, add its fixed words here, or its page views are counted as `[id]`.
 */

/** The fixed placeholder for every identifier, and for every segment the route table does not know. */
export const ID_PLACEHOLDER = '[id]';

/** One-segment routes with no identifier (`/about`, `/changelog`). `/` is handled separately. */
const TOP_LEVEL = new Set(['about', 'changelog']);

/** The segment that opens `/product/:productId/...`. */
const PRODUCT = 'product';

/** The tabs under `/product/:productId/`, as in `App.tsx`. */
const PRODUCT_TABS = new Set(['structure', 'releases', 'storymap', 'sizing', 'progress', 'insights', 'settings']);

/**
 * Rebuilds a pathname with every identifier replaced. React Router matches paths case-insensitively, so the fixed
 * words are compared in lower case and written out in lower case.
 */
export function redactPath(pathname: string): string {
  const segments = pathname.split('/').filter((s) => s !== '');
  if (segments.length === 0) return '/';
  const words = segments.map((s) => s.toLowerCase());

  let kept: string[];
  if (words.length === 1 && TOP_LEVEL.has(words[0]!)) {
    kept = [words[0]!];
  } else if (words[0] === PRODUCT) {
    // /product, /product/:productId, /product/:productId/:tab, and anything deeper.
    kept = words.map((word, i) => {
      if (i === 0) return PRODUCT;
      if (i === 2 && PRODUCT_TABS.has(word)) return word;
      return ID_PLACEHOLDER;
    });
  } else {
    kept = words.map(() => ID_PLACEHOLDER);
  }
  return '/' + kept.join('/');
}

/** Returns the address with no query string, no fragment, no credentials, and every identifier replaced. */
export function redactUrl(href: string): string {
  let url: URL;
  try {
    url = new URL(href, 'https://storymap.spertsuite.com');
  } catch {
    // Unparseable: send nothing of it, but keep the page view counted.
    return '/' + ID_PLACEHOLDER;
  }
  return url.origin + redactPath(url.pathname);
}

/**
 * The `beforeSend` hook. Applies to every event type (page views and custom events alike) and never returns null,
 * so page views are still counted.
 */
export function redactEvent<T extends { url: string }>(event: T): T {
  return { ...event, url: redactUrl(event.url) };
}

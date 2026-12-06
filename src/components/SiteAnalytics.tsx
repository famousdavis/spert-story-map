// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { Analytics } from '@vercel/analytics/react';
import { redactEvent } from '../lib/analyticsRedaction';

/**
 * Vercel Web Analytics, with every address redacted before it is sent (Privacy Policy 1.5 §2.8). Mounted once, in
 * `main.tsx`. This is the only file that may import `@vercel/analytics`: `analyticsRedaction.test.ts` holds that.
 */
export default function SiteAnalytics() {
  return <Analytics beforeSend={redactEvent} />;
}

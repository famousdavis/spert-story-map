// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { Fragment } from 'react';
import { LEGAL_URLS, type Segments as Segs } from '../../lib/spert-account';

/**
 * Renders the account module's segments (ACCOUNT-CONTRACT §13): text as text, every ® and ™ as the frame's inline
 * mark (`.sf-mark.sf-mark--inline`, stylesheet v5, D17: the bare `.sf-mark` is the brand title's only), and each
 * legal link opening in a new tab.
 */
export default function Segments({ value }: { value: Segs }) {
  return (
    <>
      {value.map((seg, i) => {
        if (typeof seg === 'string') return <Fragment key={i}>{seg}</Fragment>;
        if ('mark' in seg) {
          return (
            <span key={i} className="sf-mark sf-mark--inline">
              {seg.mark}
            </span>
          );
        }
        return (
          <a key={i} href={LEGAL_URLS[seg.link]} target="_blank" rel="noopener noreferrer">
            {seg.text}
          </a>
        );
      })}
    </>
  );
}

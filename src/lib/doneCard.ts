// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * How a finished card looks on the Map and Sizing boards. One statement for both, so
 * the two boards cannot drift apart.
 *
 * Done wins over a card colour the person chose: the colour stays stored and comes back
 * if progress drops below 100%. The surface is lighter than the `slate` card colour
 * (`bg-slate-300`), and the name dims and a check shows, so colour is never the only
 * sign. In dark mode a done card is darker than an open one (`gray-950` against
 * `gray-900`), so finished work recedes there too, instead of becoming the brightest
 * card on the board.
 */
export const DONE_CARD_SURFACE = 'border-gray-300 bg-gray-200 dark:border-gray-800 dark:bg-gray-950';

/** The name and the check on a finished card: 6.1:1 on `gray-200`, 7.7:1 on `gray-950`. */
export const DONE_CARD_TEXT = 'text-gray-600 dark:text-gray-400';

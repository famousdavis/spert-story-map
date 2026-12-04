// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The size chip colours, by size label. Shared by SizePicker and the three card
// components. It lives outside SizePicker.tsx because a component file that also
// exports a non-primitive constant breaks React fast refresh, which
// `react-refresh/only-export-components` reports (eslint-plugin-react-refresh 0.5.7
// catches the `export { … }` form; 0.5.2 did not).
export const SIZE_COLORS: Record<string, string> = {
  'XS': 'bg-emerald-100 text-emerald-800 border-emerald-300',
  'S': 'bg-teal-100 text-teal-800 border-teal-300',
  'M': 'bg-blue-100 text-blue-800 border-blue-300',
  'L': 'bg-amber-100 text-amber-800 border-amber-300',
  'XL': 'bg-orange-100 text-orange-800 border-orange-300',
  'XXL': 'bg-red-100 text-red-800 border-red-300',
  'XXXL': 'bg-rose-100 text-rose-800 border-rose-300',
};

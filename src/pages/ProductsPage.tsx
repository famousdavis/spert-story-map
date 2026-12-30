// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState } from 'react';
import { useAuth } from '../lib/AuthProvider';
import ProductList from './ProductList';

/**
 * The Products page starts afresh when an account session ends: its windows, messages and import preview belong to the
 * session they were opened in, and close with it. The session's number is the page's key. When a window was open,
 * focus was in it, so the fresh page puts focus on New Product.
 */
export default function ProductsPage() {
  const { session } = useAuth();
  const [windowOpen, setWindowOpen] = useState(false);
  return <ProductList key={session} onWindowOpen={setWindowOpen} focusNewProduct={windowOpen} />;
}

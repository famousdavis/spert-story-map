// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App'
import SiteAnalytics from './components/SiteAnalytics'
import { AuthProvider } from './lib/AuthProvider'
import { StorageProvider } from './lib/StorageProvider'
import { AccountProvider } from './contexts/AccountProvider'
import { runLegacyMigration } from './lib/migrateLegacyKeys'
import { initValidatorObserver } from './lib/validatorObserver'
import { runBootPhase } from './account/boot'

// Top-level await: migrate legacy localStorage keys (rp_* → rp:local:*)
// BEFORE React mounts. The first read inside StorageProvider's effect
// happens with the new key shape, so there's no race between migration
// and the first product load. tsconfig.app.json has module=ESNext +
// target=ES2020; Vite bundles with esbuild which supports TLA at the
// entry point.
await runLegacyMigration();

// ACCT26 (v0.62.0): the account contract's boot phase, once per browser and before the first render. It records what
// v0.61.0's keys say (old mode, the sign-in hint, a Terms check to verify once) and never throws.
runBootPhase();

// Brief 10 §3f: read the observer flag ONCE, here, before React mounts. The key is a
// bare literal and is never namespaced. Off by default; a
// no-op registration slot means the read seams cost nothing unless it is on.
initValidatorObserver();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SiteAnalytics />
    <BrowserRouter>
      <AuthProvider>
        <StorageProvider>
          <AccountProvider>
            <App />
          </AccountProvider>
        </StorageProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
